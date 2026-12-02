import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import QRCode from 'qrcode';
import {
  BACKUPS_DIR,
  DB_PATH,
  UPLOADS_DIR,
  db,
  generateKotNumber,
  generateOrderNumber,
  getSetting,
  initDatabase,
  setSetting,
} from './server/db.ts';
import {
  broadcastMenuUpdate,
  broadcastToStaff,
  broadcastToTable,
  initWebSocketServer,
} from './server/realtime.ts';
import {
  type AuthedRequest,
  authenticateToken,
  hashPassword,
  logAudit,
  maskSecret,
  requirePermission,
  requireRole,
  resolveSafePath,
  signToken,
  verifyPassword,
} from './server/security.ts';
import {
  buildTallyXmlForBill,
  generateOrSyncBill,
  syncPaymentToExternalBilling,
} from './server/services/billingIntegration.ts';
import {
  sendBillWhatsAppNotification,
  sendOrderWhatsAppNotification,
} from './server/services/whatsappService.ts';

dotenv.config();

initDatabase();

const app = express();
app.set('trust proxy', true);
const server = http.createServer(app);
initWebSocketServer(server);

app.use(express.json({ limit: '10mb' }));

// Helper to hydrate orders with items, KOTs, and bills
function hydrateOrders(whereClause = '1=1', params: unknown[] = []) {
  const orders = db
    .prepare(`
      SELECT o.*, t.table_number, u.full_name as waiter_name
      FROM orders o
      JOIN tables t ON t.id = o.table_id
      LEFT JOIN users u ON u.id = o.waiter_id
      WHERE ${whereClause}
      ORDER BY o.created_at DESC, o.id DESC
    `)
    .all(...params) as Array<Record<string, unknown>>;

  const getItems = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC');
  const getKots = db.prepare('SELECT * FROM kots WHERE order_id = ? ORDER BY id ASC');
  const getBills = db.prepare('SELECT * FROM bills WHERE order_id = ? ORDER BY id ASC');

  return orders.map((order) => ({
    ...order,
    items: getItems.all(order.id),
    kots: getKots.all(order.id),
    bills: getBills.all(order.id),
  }));
}

function recalculateOrderTotals(orderId: number) {
  const items = db
    .prepare('SELECT unit_price, quantity FROM order_items WHERE order_id = ?')
    .all(orderId) as Array<{ unit_price: number; quantity: number }>;
  const subtotal = Number(items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0).toFixed(2));
  const order = db.prepare('SELECT discount_amount, tax_amount FROM orders WHERE id = ?').get(orderId) as {
    discount_amount: number;
    tax_amount: number;
  };
  const total = Math.max(0, Number((subtotal - (order?.discount_amount || 0) + (order?.tax_amount || 0)).toFixed(2)));
  db.prepare(`
    UPDATE orders
    SET subtotal = ?, total_amount = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(subtotal, total, orderId);
}

// ============================================================================
// 1. AUTHENTICATION & FIRST-RUN ADMIN CLAIM
// ============================================================================

app.get('/api/auth/status', (_req, res) => {
  const adminCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND is_active = 1").get() as { c: number }).c;
  const envAdminPasscode = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  res.json({
    initialized: adminCount > 0 || envAdminPasscode,
    hasAdminUser: adminCount > 0,
    envAdminEnabled: envAdminPasscode,
  });
});

app.post('/api/auth/bootstrap-admin', (req, res) => {
  const adminCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }).c;
  const envAdminPasscode = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  if (adminCount > 0 || envAdminPasscode) {
    res.status(403).json({ error: 'Administrator account is already configured. Please sign in.' });
    return;
  }

  const { username, full_name, password, create_starter_staff, staff_password } = req.body as {
    username?: string;
    full_name?: string;
    password?: string;
    create_starter_staff?: boolean;
    staff_password?: string;
  };

  if (!username || !password || username.trim().length < 3 || password.length < 6) {
    res.status(400).json({ error: 'Username (min 3 chars) and password (min 6 chars) are required.' });
    return;
  }

  const cleanUser = username.trim().toLowerCase();
  const cleanName = (full_name || 'Hotel Administrator').trim();
  const hash = hashPassword(password);

  const tx = db.transaction(() => {
    const info = db
      .prepare('INSERT INTO users (username, full_name, password_hash, role, is_active) VALUES (?, ?, ?, ?, 1)')
      .run(cleanUser, cleanName, hash, 'admin');

    if (create_starter_staff && staff_password && staff_password.length >= 6) {
      const staffHash = hashPassword(staff_password);
      const insertStaff = db.prepare(
        'INSERT OR IGNORE INTO users (username, full_name, password_hash, role, is_active) VALUES (?, ?, ?, ?, 1)'
      );
      insertStaff.run('waiter1', 'Ramesh Sharma (Waiter)', staffHash, 'waiter');
      insertStaff.run('kitchen1', 'Chef Venkatesh (Kitchen)', staffHash, 'kitchen');
      insertStaff.run('billing1', 'Priya Nair (POS Billing)', staffHash, 'billing');
    }

    return info.lastInsertRowid as number;
  });

  const newId = tx();
  const roleRow = db.prepare('SELECT permissions_json FROM roles WHERE name = ?').get('admin') as { permissions_json: string };
  const authUser = {
    id: newId,
    username: cleanUser,
    full_name: cleanName,
    role: 'admin' as const,
    permissions: JSON.parse(roleRow.permissions_json) as string[],
  };
  const token = signToken(authUser);
  logAudit(authUser, 'BOOTSTRAP_ADMIN', 'user', newId, 'Initial administrator setup completed');
  res.status(201).json({ token, user: authUser });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }

  const cleanUsername = username.trim().toLowerCase();
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();

  // Support env-based admin passcode override if configured
  if (cleanUsername === 'admin' && envPasscode && password === envPasscode) {
    let adminUser = db.prepare("SELECT * FROM users WHERE username = 'admin'").get() as Record<string, unknown> | undefined;
    if (!adminUser) {
      const info = db
        .prepare('INSERT INTO users (username, full_name, password_hash, role, is_active) VALUES (?, ?, ?, ?, 1)')
        .run('admin', 'Administrator', hashPassword(envPasscode), 'admin');
      adminUser = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid) as Record<string, unknown>;
    }
    const roleRow = db.prepare('SELECT permissions_json FROM roles WHERE name = ?').get('admin') as { permissions_json: string };
    const authUser = {
      id: adminUser.id as number,
      username: 'admin',
      full_name: adminUser.full_name as string,
      role: 'admin' as const,
      permissions: JSON.parse(roleRow.permissions_json) as string[],
    };
    const token = signToken(authUser);
    logAudit(authUser, 'LOGIN', 'user', authUser.id, 'Authenticated via environment passcode');
    res.json({ token, user: authUser });
    return;
  }

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(cleanUsername) as
    | {
        id: number;
        username: string;
        full_name: string;
        password_hash: string;
        role: 'admin' | 'waiter' | 'kitchen' | 'billing';
        permissions_json: string;
        is_active: number;
      }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }

  if (user.is_active !== 1) {
    res.status(403).json({ error: 'This staff account has been disabled by an administrator.' });
    return;
  }

  const roleRow = db.prepare('SELECT permissions_json FROM roles WHERE name = ?').get(user.role) as { permissions_json: string } | undefined;
  const rolePerms = roleRow ? (JSON.parse(roleRow.permissions_json) as string[]) : [];
  let customPerms: string[] = [];
  try {
    const parsed = JSON.parse(user.permissions_json || '{}');
    if (Array.isArray(parsed)) customPerms = parsed;
    else if (Array.isArray(parsed.custom)) customPerms = parsed.custom;
  } catch {
    customPerms = [];
  }

  const authUser = {
    id: user.id,
    username: user.username,
    full_name: user.full_name,
    role: user.role,
    permissions: Array.from(new Set([...rolePerms, ...customPerms])),
  };

  const token = signToken(authUser);
  logAudit(authUser, 'LOGIN', 'user', user.id, `Role ${user.role} signed in`);
  res.json({ token, user: authUser });
});

app.get('/api/auth/me', authenticateToken, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// ============================================================================
// 2. PUBLIC CUSTOMER DIGITAL MENU & TABLE QR ENDPOINTS
// ============================================================================

app.get('/api/uploads/:filename', (req, res) => {
  const safe = resolveSafePath(UPLOADS_DIR, req.params.filename);
  if (!safe || !fs.existsSync(safe)) {
    res.status(404).end();
    return;
  }
  res.sendFile(safe);
});

app.get('/api/public/bootstrap', (_req, res) => {
  const categories = db
    .prepare('SELECT * FROM menu_categories WHERE is_active = 1 ORDER BY sort_order ASC, id ASC')
    .all();
  const dishes = db
    .prepare(`
      SELECT d.*, c.name as category_name
      FROM dishes d
      JOIN menu_categories c ON c.id = d.category_id
      WHERE d.is_veg = 1 AND c.is_active = 1
      ORDER BY d.is_special DESC, c.sort_order ASC, d.id ASC
    `)
    .all();
  const tables = db
    .prepare(`
      SELECT t.id, t.table_number, t.capacity, t.status, t.qr_token, u.full_name as waiter_name
      FROM tables t
      LEFT JOIN users u ON u.id = t.assigned_waiter_id
      ORDER BY t.id ASC
    `)
    .all();

  res.json({
    restaurantName: getSetting('restaurant_name', 'Indraprastha Hotel'),
    restaurantTagline: getSetting('restaurant_tagline', 'Pure Vegetarian Hotel'),
    qrOrderingEnabled: getSetting('qr_ordering_enabled', 'true') === 'true',
    categories,
    dishes,
    tables,
  });
});

app.get('/api/public/table/:identifier', (req, res) => {
  const raw = req.params.identifier.trim();
  const table = db
    .prepare(`
      SELECT t.id, t.table_number, t.capacity, t.status, t.qr_token, u.full_name as waiter_name
      FROM tables t
      LEFT JOIN users u ON u.id = t.assigned_waiter_id
      WHERE t.qr_token = ? OR LOWER(t.table_number) = LOWER(?) OR CAST(t.id AS TEXT) = ?
    `)
    .get(raw, raw, raw) as { id: number; table_number: string; capacity: number; status: string; qr_token: string; waiter_name: string | null } | undefined;

  if (!table) {
    res.status(404).json({ error: 'Table not found.' });
    return;
  }

  const orders = hydrateOrders("o.table_id = ? AND o.status != 'Cancelled' AND o.payment_status != 'Paid'", [table.id]);
  const serviceRequests = db
    .prepare("SELECT id, table_id, request_type, notes, status, created_at, completed_at FROM service_requests WHERE table_id = ? AND date(created_at) = date('now') ORDER BY id DESC LIMIT 15")
    .all(table.id);

  res.json({ table, orders, serviceRequests });
});

app.get('/api/public/table/:identifier/qr', async (req, res) => {
  const raw = req.params.identifier.trim();
  const table = db
    .prepare(`
      SELECT id, table_number, capacity, status, qr_token
      FROM tables
      WHERE qr_token = ? OR LOWER(table_number) = LOWER(?) OR CAST(id AS TEXT) = ?
    `)
    .get(raw, raw, raw) as { id: number; table_number: string; capacity: number; status: string; qr_token: string } | undefined;

  if (!table) {
    res.status(404).json({ error: 'Table not found.' });
    return;
  }

  const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  const isLocalHost = !forwardedHost || forwardedHost.startsWith('localhost') || forwardedHost.startsWith('127.0.0.1');
  const origin = !isLocalHost
    ? `${forwardedProto}://${forwardedHost}`
    : process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
    ? process.env.APP_URL.replace(/\/+$/, '')
    : `${forwardedProto}://${forwardedHost || 'localhost:3000'}`;

  const menuUrl = `${origin}/?table=${encodeURIComponent(table.qr_token)}`;
  const qrDataUrl = await QRCode.toDataURL(menuUrl, {
    width: 360,
    margin: 2,
    color: { dark: '#14532D', light: '#FFFFFF' },
  });

  res.json({ tableNumber: table.table_number, qrToken: table.qr_token, menuUrl, qrDataUrl });
});

app.get('/api/public/tables/qr-all', async (req, res) => {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  const isLocalHost = !forwardedHost || forwardedHost.startsWith('localhost') || forwardedHost.startsWith('127.0.0.1');
  const origin = !isLocalHost
    ? `${forwardedProto}://${forwardedHost}`
    : process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
    ? process.env.APP_URL.replace(/\/+$/, '')
    : `${forwardedProto}://${forwardedHost || 'localhost:3000'}`;

  const tables = db.prepare('SELECT id, table_number, capacity, status, qr_token FROM tables ORDER BY id ASC').all() as Array<{
    id: number;
    table_number: string;
    capacity: number;
    status: string;
    qr_token: string;
  }>;

  const list = await Promise.all(
    tables.map(async (t) => {
      const menuUrl = `${origin}/?table=${encodeURIComponent(t.qr_token)}`;
      const qrDataUrl = await QRCode.toDataURL(menuUrl, {
        width: 300,
        margin: 2,
        color: { dark: '#14532D', light: '#FFFFFF' },
      });
      return {
        id: t.id,
        tableNumber: t.table_number,
        capacity: t.capacity,
        status: t.status,
        qrToken: t.qr_token,
        menuUrl,
        qrDataUrl,
      };
    })
  );

  res.json({ tables: list });
});

app.post('/api/public/orders', async (req, res) => {
  if (getSetting('qr_ordering_enabled', 'true') !== 'true') {
    res.status(403).json({ error: 'QR table self-ordering is currently paused. Please call your waiter to place an order.' });
    return;
  }

  const { table_id, items, special_instructions, customer_phone } = req.body as {
    table_id?: number;
    items?: Array<{ dish_id: number; quantity: number; special_instructions?: string }>;
    special_instructions?: string;
    customer_phone?: string;
  };

  if (!table_id || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Valid table and at least one dish are required.' });
    return;
  }

  const table = db
    .prepare(`
      SELECT t.*, u.full_name as waiter_name
      FROM tables t
      LEFT JOIN users u ON u.id = t.assigned_waiter_id
      WHERE t.id = ?
    `)
    .get(table_id) as { id: number; table_number: string; assigned_waiter_id: number | null; waiter_name: string | null } | undefined;

  if (!table) {
    res.status(404).json({ error: 'Selected table does not exist.' });
    return;
  }

  const validatedItems: Array<{ dish_id: number; dish_name: string; unit_price: number; quantity: number; special_instructions: string }> = [];
  for (const item of items) {
    const qty = Math.floor(Number(item.quantity));
    if (!item.dish_id || qty <= 0 || qty > 50) {
      res.status(400).json({ error: 'Invalid dish quantity.' });
      return;
    }
    const dish = db.prepare('SELECT * FROM dishes WHERE id = ? AND is_veg = 1').get(item.dish_id) as
      | { id: number; name: string; original_price: number; discount_price: number | null; is_available: number }
      | undefined;
    if (!dish) {
      res.status(400).json({ error: `Dish ID ${item.dish_id} not found.` });
      return;
    }
    if (dish.is_available !== 1) {
      res.status(400).json({ error: `${dish.name} is currently unavailable.` });
      return;
    }
    const effectivePrice = dish.discount_price !== null && dish.discount_price > 0 ? dish.discount_price : dish.original_price;
    validatedItems.push({
      dish_id: dish.id,
      dish_name: dish.name,
      unit_price: effectivePrice,
      quantity: qty,
      special_instructions: String(item.special_instructions || '').slice(0, 200),
    });
  }

  const subtotal = Number(validatedItems.reduce((sum, i) => sum + i.unit_price * i.quantity, 0).toFixed(2));
  const orderNumber = generateOrderNumber();
  const kotNumber = generateKotNumber();

  const created = db.transaction(() => {
    const orderInfo = db
      .prepare(`
        INSERT INTO orders (order_number, table_id, waiter_id, source, status, special_instructions, customer_phone, subtotal, total_amount)
        VALUES (?, ?, ?, 'qr', 'New Order', ?, ?, ?, ?)
      `)
      .run(
        orderNumber,
        table.id,
        table.assigned_waiter_id,
        String(special_instructions || '').slice(0, 300),
        String(customer_phone || '').slice(0, 20),
        subtotal,
        subtotal
      );
    const orderId = orderInfo.lastInsertRowid as number;

    const kotInfo = db
      .prepare(`
        INSERT INTO kots (kot_number, order_id, table_id, waiter_name, status)
        VALUES (?, ?, ?, ?, 'New Order')
      `)
      .run(kotNumber, orderId, table.id, table.waiter_name || 'Table QR Self-Order');
    const kotId = kotInfo.lastInsertRowid as number;

    const insertItem = db.prepare(`
      INSERT INTO order_items (order_id, dish_id, dish_name, unit_price, quantity, special_instructions, kot_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of validatedItems) {
      insertItem.run(orderId, item.dish_id, item.dish_name, item.unit_price, item.quantity, item.special_instructions, kotId);
    }

    db.prepare("UPDATE tables SET status = 'occupied' WHERE id = ?").run(table.id);

    const summaryText = validatedItems.map((i) => `${i.quantity}x ${i.dish_name}`).join(', ');
    const alertInfo = db
      .prepare(`
        INSERT INTO notification_logs (event_type, target_role, table_number, entity_id, message)
        VALUES ('new_order', 'waiter,kitchen,admin', ?, ?, ?)
      `)
      .run(table.table_number, kotId, `New Order ${orderNumber} (${kotNumber}): ${summaryText}`);

    return { orderId, kotId, alertId: alertInfo.lastInsertRowid as number, summaryText };
  })();

  const [fullOrder] = hydrateOrders('o.id = ?', [created.orderId]);
  const kotRecord = db
    .prepare('SELECT k.*, t.table_number, o.order_number, o.special_instructions as order_notes FROM kots k JOIN tables t ON t.id = k.table_id JOIN orders o ON o.id = k.order_id WHERE k.id = ?')
    .get(created.kotId) as Record<string, unknown>;
  const kotItems = db.prepare('SELECT * FROM order_items WHERE kot_id = ?').all(created.kotId);

  // Real-time staff broadcasts (never to customers for sirens!)
  broadcastToStaff('order:created', { order: fullOrder });
  broadcastToStaff('kot:created', { kot: { ...kotRecord, items: kotItems } });
  broadcastToStaff(
    'alert:siren',
    {
      alertId: created.alertId,
      eventType: 'new_order',
      tableNumber: table.table_number,
      orderNumber,
      kotNumber,
      title: `New Order — ${table.table_number}`,
      message: created.summaryText,
      items: validatedItems.map((i) => ({ name: i.dish_name, quantity: i.quantity })),
      createdAt: new Date().toISOString(),
    },
    ['waiter', 'kitchen', 'admin']
  );
  broadcastToTable(table.id, 'order:updated', { order: fullOrder });

  // Non-blocking WhatsApp Business notification
  sendOrderWhatsAppNotification(created.orderId).catch(() => {});

  res.status(201).json({ order: fullOrder, kotNumber });
});

app.post('/api/public/service-requests', (req, res) => {
  const { table_id, request_type, notes } = req.body as {
    table_id?: number;
    request_type?: string;
    notes?: string;
  };

  if (!table_id || !request_type || !request_type.trim()) {
    res.status(400).json({ error: 'Table and request type are required.' });
    return;
  }

  const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(table_id) as { id: number; table_number: string } | undefined;
  if (!table) {
    res.status(404).json({ error: 'Table not found.' });
    return;
  }

  const cleanType = request_type.trim().slice(0, 80);
  const cleanNotes = String(notes || '').trim().slice(0, 250);

  const created = db.transaction(() => {
    const info = db
      .prepare("INSERT INTO service_requests (table_id, request_type, notes, status) VALUES (?, ?, ?, 'Pending')")
      .run(table.id, cleanType, cleanNotes);
    const reqId = info.lastInsertRowid as number;

    const alertInfo = db
      .prepare(`
        INSERT INTO notification_logs (event_type, target_role, table_number, entity_id, message)
        VALUES ('service_request', 'waiter,admin', ?, ?, ?)
      `)
      .run(table.table_number, reqId, `${cleanType}${cleanNotes ? ` — ${cleanNotes}` : ''}`);

    return { reqId, alertId: alertInfo.lastInsertRowid as number };
  })();

  const serviceRequest = db
    .prepare('SELECT sr.*, t.table_number FROM service_requests sr JOIN tables t ON t.id = sr.table_id WHERE sr.id = ?')
    .get(created.reqId);

  broadcastToStaff('service:created', { serviceRequest }, ['waiter', 'admin', 'billing']);
  broadcastToStaff(
    'alert:siren',
    {
      alertId: created.alertId,
      eventType: 'service_request',
      tableNumber: table.table_number,
      title: `Waiter Call — ${table.table_number}`,
      message: `${cleanType}${cleanNotes ? ` (${cleanNotes})` : ''}`,
      createdAt: new Date().toISOString(),
    },
    ['waiter', 'admin']
  );
  broadcastToTable(table.id, 'service:updated', { serviceRequest });

  res.status(201).json({ serviceRequest });
});

// ============================================================================
// 3. STAFF ALERTS & SIREN ACKNOWLEDGMENT
// ============================================================================

app.get('/api/alerts/active', authenticateToken, (req: AuthedRequest, res) => {
  const role = req.user!.role;
  const rows = db
    .prepare('SELECT * FROM notification_logs WHERE acknowledged = 0 ORDER BY id DESC LIMIT 25')
    .all() as Array<{
    id: number;
    event_type: string;
    target_role: string;
    table_number: string;
    entity_id: number;
    message: string;
    created_at: string;
  }>;

  const filtered = rows.filter((r) => role === 'admin' || r.target_role.split(',').includes(role));
  res.json({
    alerts: filtered,
    sirenConfig: {
      enabled: getSetting('siren_enabled', 'true') === 'true',
      soundStyle: getSetting('siren_sound_style', 'classic_siren'),
      repeatSeconds: Number(getSetting('siren_repeat_seconds', '12')) || 12,
    },
  });
});

app.post('/api/alerts/:id/acknowledge', authenticateToken, (req: AuthedRequest, res) => {
  const alertId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM notification_logs WHERE id = ?').get(alertId) as { id: number; entity_id: number; event_type: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Alert not found.' });
    return;
  }

  db.prepare('UPDATE notification_logs SET acknowledged = 1, acknowledged_by = ? WHERE id = ?').run(
    req.user!.full_name,
    alertId
  );

  if (existing.event_type === 'new_order' && existing.entity_id) {
    db.prepare(`
      UPDATE kots
      SET acknowledged_at = COALESCE(acknowledged_at, datetime('now')),
          acknowledged_by = COALESCE(acknowledged_by, ?)
      WHERE id = ?
    `).run(req.user!.full_name, existing.entity_id);
  }

  broadcastToStaff('alert:acknowledged', { alertId, acknowledgedBy: req.user!.full_name });
  res.json({ ok: true, alertId });
});

// ============================================================================
// 4. WAITER DASHBOARD ENDPOINTS
// ============================================================================

app.get('/api/waiter/dashboard', authenticateToken, requireRole(['waiter', 'admin']), (req: AuthedRequest, res) => {
  const tables = db
    .prepare(`
      SELECT t.*, u.full_name as waiter_name
      FROM tables t
      LEFT JOIN users u ON u.id = t.assigned_waiter_id
      ORDER BY t.id ASC
    `)
    .all();

  const orders = hydrateOrders("o.status NOT IN ('Completed', 'Cancelled') AND o.payment_status != 'Paid'");
  const serviceRequests = db
    .prepare(`
      SELECT sr.*, t.table_number
      FROM service_requests sr
      JOIN tables t ON t.id = sr.table_id
      WHERE sr.status != 'Completed' OR date(sr.created_at) = date('now')
      ORDER BY CASE WHEN sr.status = 'Pending' THEN 0 WHEN sr.status = 'Acknowledged' THEN 1 ELSE 2 END, sr.id DESC
      LIMIT 40
    `)
    .all();

  res.json({ tables, orders, serviceRequests, currentUserId: req.user!.id });
});

app.post('/api/waiter/orders/:orderId/add-items', authenticateToken, requireRole(['waiter', 'admin', 'billing']), (req: AuthedRequest, res) => {
  const orderId = Number(req.params.orderId);
  const { items, special_instructions } = req.body as {
    items?: Array<{ dish_id: number; quantity: number; special_instructions?: string }>;
    special_instructions?: string;
  };

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Select at least one dish to add.' });
    return;
  }

  const order = db.prepare('SELECT o.*, t.table_number FROM orders o JOIN tables t ON t.id = o.table_id WHERE o.id = ?').get(orderId) as
    | { id: number; order_number: string; table_id: number; table_number: string; status: string }
    | undefined;

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  const validatedItems: Array<{ dish_id: number; dish_name: string; unit_price: number; quantity: number; special_instructions: string }> = [];
  for (const item of items) {
    const qty = Math.floor(Number(item.quantity));
    if (!item.dish_id || qty <= 0) continue;
    const dish = db.prepare('SELECT * FROM dishes WHERE id = ? AND is_veg = 1').get(item.dish_id) as
      | { id: number; name: string; original_price: number; discount_price: number | null; is_available: number }
      | undefined;
    if (!dish || dish.is_available !== 1) {
      res.status(400).json({ error: `Dish ${item.dish_id} is unavailable.` });
      return;
    }
    const price = dish.discount_price && dish.discount_price > 0 ? dish.discount_price : dish.original_price;
    validatedItems.push({
      dish_id: dish.id,
      dish_name: dish.name,
      unit_price: price,
      quantity: qty,
      special_instructions: String(item.special_instructions || special_instructions || '').slice(0, 200),
    });
  }

  if (validatedItems.length === 0) {
    res.status(400).json({ error: 'No valid dishes provided.' });
    return;
  }

  const kotNumber = generateKotNumber();
  const created = db.transaction(() => {
    const kotInfo = db
      .prepare('INSERT INTO kots (kot_number, order_id, table_id, waiter_name, status) VALUES (?, ?, ?, ?, ?)')
      .run(kotNumber, order.id, order.table_id, req.user!.full_name, 'New Order');
    const kotId = kotInfo.lastInsertRowid as number;

    const insertItem = db.prepare(
      'INSERT INTO order_items (order_id, dish_id, dish_name, unit_price, quantity, special_instructions, kot_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const item of validatedItems) {
      insertItem.run(order.id, item.dish_id, item.dish_name, item.unit_price, item.quantity, item.special_instructions, kotId);
    }

    recalculateOrderTotals(order.id);
    if (order.status === 'Ready' || order.status === 'Served') {
      db.prepare("UPDATE orders SET status = 'New Order', updated_at = datetime('now') WHERE id = ?").run(order.id);
    }

    const summaryText = validatedItems.map((i) => `${i.quantity}x ${i.dish_name}`).join(', ');
    const alertInfo = db
      .prepare(`
        INSERT INTO notification_logs (event_type, target_role, table_number, entity_id, message)
        VALUES ('new_order', 'kitchen,admin', ?, ?, ?)
      `)
      .run(order.table_number, kotId, `Add-on ${kotNumber} (${order.order_number}): ${summaryText}`);

    return { kotId, alertId: alertInfo.lastInsertRowid as number, summaryText };
  })();

  const [updatedOrder] = hydrateOrders('o.id = ?', [order.id]);
  const kotRecord = db
    .prepare('SELECT k.*, t.table_number, o.order_number FROM kots k JOIN tables t ON t.id = k.table_id JOIN orders o ON o.id = k.order_id WHERE k.id = ?')
    .get(created.kotId) as Record<string, unknown>;
  const kotItems = db.prepare('SELECT * FROM order_items WHERE kot_id = ?').all(created.kotId);

  broadcastToStaff('order:updated', { order: updatedOrder });
  broadcastToStaff('kot:created', { kot: { ...kotRecord, items: kotItems } });
  broadcastToStaff(
    'alert:siren',
    {
      alertId: created.alertId,
      eventType: 'new_order',
      tableNumber: order.table_number,
      orderNumber: order.order_number,
      kotNumber,
      title: `Additional KOT — ${order.table_number}`,
      message: created.summaryText,
      items: validatedItems.map((i) => ({ name: i.dish_name, quantity: i.quantity })),
      createdAt: new Date().toISOString(),
    },
    ['kitchen', 'admin']
  );
  broadcastToTable(order.table_id, 'order:updated', { order: updatedOrder });

  res.status(201).json({ order: updatedOrder, kotNumber });
});

app.patch('/api/waiter/service-requests/:id', authenticateToken, requireRole(['waiter', 'admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { status } = req.body as { status?: string };
  if (!status || !['Acknowledged', 'Completed'].includes(status)) {
    res.status(400).json({ error: 'Invalid status.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM service_requests WHERE id = ?').get(id) as { id: number; table_id: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Service request not found.' });
    return;
  }

  db.prepare(`
    UPDATE service_requests
    SET status = ?,
        acknowledged_by = ?,
        completed_at = CASE WHEN ? = 'Completed' THEN datetime('now') ELSE completed_at END
    WHERE id = ?
  `).run(status, req.user!.full_name, status, id);

  // Auto-acknowledge associated siren notification
  db.prepare("UPDATE notification_logs SET acknowledged = 1, acknowledged_by = ? WHERE event_type = 'service_request' AND entity_id = ?").run(
    req.user!.full_name,
    id
  );

  const updated = db
    .prepare('SELECT sr.*, t.table_number FROM service_requests sr JOIN tables t ON t.id = sr.table_id WHERE sr.id = ?')
    .get(id);

  broadcastToStaff('service:updated', { serviceRequest: updated }, ['waiter', 'admin', 'billing']);
  broadcastToTable(existing.table_id, 'service:updated', { serviceRequest: updated });
  res.json({ serviceRequest: updated });
});

app.post('/api/waiter/tables/:tableId/request-bill', authenticateToken, requireRole(['waiter', 'admin']), (req: AuthedRequest, res) => {
  const tableId = Number(req.params.tableId);
  const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId) as { id: number; table_number: string } | undefined;
  if (!table) {
    res.status(404).json({ error: 'Table not found.' });
    return;
  }

  db.prepare("UPDATE tables SET status = 'billing' WHERE id = ?").run(tableId);
  db.prepare(`
    INSERT INTO notification_logs (event_type, target_role, table_number, entity_id, message)
    VALUES ('bill_requested', 'billing,admin', ?, ?, ?)
  `).run(table.table_number, table.id, `${req.user!.full_name} requested bill generation for ${table.table_number}`);

  broadcastToStaff('table:updated', { tableId, status: 'billing', tableNumber: table.table_number });
  res.json({ ok: true });
});

// ============================================================================
// 5. KITCHEN KOT DASHBOARD ENDPOINTS
// ============================================================================

app.get('/api/kitchen/kots', authenticateToken, requireRole(['kitchen', 'admin', 'waiter']), (_req, res) => {
  const kots = db
    .prepare(`
      SELECT k.*, t.table_number, o.order_number, o.special_instructions as order_notes
      FROM kots k
      JOIN tables t ON t.id = k.table_id
      JOIN orders o ON o.id = k.order_id
      WHERE k.status != 'Cancelled'
      ORDER BY
        CASE k.status
          WHEN 'New Order' THEN 0
          WHEN 'Accepted' THEN 1
          WHEN 'Preparing' THEN 2
          WHEN 'Ready' THEN 3
          ELSE 4
        END,
        k.id DESC
      LIMIT 80
    `)
    .all() as Array<Record<string, unknown>>;

  const getItems = db.prepare('SELECT * FROM order_items WHERE kot_id = ? ORDER BY id ASC');
  const hydrated = kots.map((k) => ({ ...k, items: getItems.all(k.id) }));
  res.json({ kots: hydrated });
});

app.patch('/api/kitchen/kots/:kotId/status', authenticateToken, requireRole(['kitchen', 'waiter', 'admin']), (req: AuthedRequest, res) => {
  const kotId = Number(req.params.kotId);
  const { status } = req.body as { status?: string };
  const validStatuses = ['New Order', 'Accepted', 'Preparing', 'Ready', 'Completed'];
  if (!status || !validStatuses.includes(status)) {
    res.status(400).json({ error: 'Invalid KOT status.' });
    return;
  }

  const kot = db.prepare('SELECT * FROM kots WHERE id = ?').get(kotId) as { id: number; order_id: number; table_id: number } | undefined;
  if (!kot) {
    res.status(404).json({ error: 'KOT not found.' });
    return;
  }

  db.transaction(() => {
    db.prepare(`
      UPDATE kots
      SET status = ?,
          acknowledged_at = COALESCE(acknowledged_at, datetime('now')),
          acknowledged_by = COALESCE(acknowledged_by, ?)
      WHERE id = ?
    `).run(status, req.user!.full_name, kotId);

    // Acknowledge any unacknowledged siren alert for this KOT
    db.prepare("UPDATE notification_logs SET acknowledged = 1, acknowledged_by = ? WHERE event_type = 'new_order' AND entity_id = ?").run(
      req.user!.full_name,
      kotId
    );

    const mappedOrderStatus = status === 'Completed' ? 'Served' : status;
    db.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ? AND status != 'Cancelled'").run(
      mappedOrderStatus,
      kot.order_id
    );
  })();

  const updatedKot = db
    .prepare('SELECT k.*, t.table_number, o.order_number, o.special_instructions as order_notes FROM kots k JOIN tables t ON t.id = k.table_id JOIN orders o ON o.id = k.order_id WHERE k.id = ?')
    .get(kotId) as Record<string, unknown>;
  const items = db.prepare('SELECT * FROM order_items WHERE kot_id = ?').all(kotId);
  const [updatedOrder] = hydrateOrders('o.id = ?', [kot.order_id]);

  broadcastToStaff('kot:updated', { kot: { ...updatedKot, items } });
  broadcastToStaff('order:updated', { order: updatedOrder });
  broadcastToTable(kot.table_id, 'order:updated', { order: updatedOrder });

  res.json({ kot: { ...updatedKot, items }, order: updatedOrder });
});

// ============================================================================
// 6. RESTAURANT POS & BILLING SOFTWARE INTEGRATION ENDPOINTS
// ============================================================================

app.get('/api/pos/overview', authenticateToken, requireRole(['billing', 'admin']), (_req, res) => {
  const tables = db
    .prepare(`
      SELECT t.*, u.full_name as waiter_name
      FROM tables t
      LEFT JOIN users u ON u.id = t.assigned_waiter_id
      ORDER BY t.id ASC
    `)
    .all();
  const activeOrders = hydrateOrders("o.status != 'Cancelled' AND (o.payment_status != 'Paid' OR date(o.created_at) = date('now'))");
  const bills = db
    .prepare(`
      SELECT b.*, o.order_number, o.payment_status, t.table_number,
             (SELECT method FROM payments p WHERE p.bill_id = b.id ORDER BY p.id DESC LIMIT 1) as last_payment_method
      FROM bills b
      JOIN orders o ON o.id = b.order_id
      JOIN tables t ON t.id = b.table_id
      ORDER BY b.id DESC
      LIMIT 60
    `)
    .all();

  res.json({
    tables,
    orders: activeOrders,
    bills,
    billingConfig: {
      providerName: getSetting('billing_provider_name', 'External Billing Software'),
      integrationMode: getSetting('billing_integration_mode', 'rest_api'),
      hasApiConfigured: Boolean(getSetting('billing_api_base_url', '') && getSetting('billing_api_key', '')),
      taxMode: getSetting('billing_tax_mode', 'delegate_to_external'),
    },
  });
});

app.post('/api/pos/orders', authenticateToken, requireRole(['billing', 'waiter', 'admin']), async (req: AuthedRequest, res) => {
  const { table_id, items, special_instructions, customer_phone } = req.body as {
    table_id?: number;
    items?: Array<{ dish_id: number; quantity: number; special_instructions?: string }>;
    special_instructions?: string;
    customer_phone?: string;
  };

  if (!table_id || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Table and at least one dish are required.' });
    return;
  }

  const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(table_id) as { id: number; table_number: string } | undefined;
  if (!table) {
    res.status(404).json({ error: 'Table not found.' });
    return;
  }

  const validatedItems: Array<{ dish_id: number; dish_name: string; unit_price: number; quantity: number; special_instructions: string }> = [];
  for (const item of items) {
    const qty = Math.floor(Number(item.quantity));
    if (!item.dish_id || qty <= 0) continue;
    const dish = db.prepare('SELECT * FROM dishes WHERE id = ? AND is_veg = 1').get(item.dish_id) as
      | { id: number; name: string; original_price: number; discount_price: number | null }
      | undefined;
    if (!dish) continue;
    const price = dish.discount_price && dish.discount_price > 0 ? dish.discount_price : dish.original_price;
    validatedItems.push({
      dish_id: dish.id,
      dish_name: dish.name,
      unit_price: price,
      quantity: qty,
      special_instructions: String(item.special_instructions || '').slice(0, 200),
    });
  }

  if (validatedItems.length === 0) {
    res.status(400).json({ error: 'No valid dishes found.' });
    return;
  }

  const subtotal = Number(validatedItems.reduce((s, i) => s + i.unit_price * i.quantity, 0).toFixed(2));
  const orderNumber = generateOrderNumber();
  const kotNumber = generateKotNumber();

  const created = db.transaction(() => {
    const orderInfo = db
      .prepare(`
        INSERT INTO orders (order_number, table_id, waiter_id, source, status, special_instructions, customer_phone, subtotal, total_amount)
        VALUES (?, ?, ?, 'pos', 'New Order', ?, ?, ?, ?)
      `)
      .run(
        orderNumber,
        table.id,
        req.user!.id,
        String(special_instructions || '').slice(0, 300),
        String(customer_phone || '').slice(0, 20),
        subtotal,
        subtotal
      );
    const orderId = orderInfo.lastInsertRowid as number;

    const kotInfo = db
      .prepare('INSERT INTO kots (kot_number, order_id, table_id, waiter_name, status) VALUES (?, ?, ?, ?, ?)')
      .run(kotNumber, orderId, table.id, req.user!.full_name, 'New Order');
    const kotId = kotInfo.lastInsertRowid as number;

    const insertItem = db.prepare(
      'INSERT INTO order_items (order_id, dish_id, dish_name, unit_price, quantity, special_instructions, kot_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const item of validatedItems) {
      insertItem.run(orderId, item.dish_id, item.dish_name, item.unit_price, item.quantity, item.special_instructions, kotId);
    }

    db.prepare("UPDATE tables SET status = 'occupied' WHERE id = ?").run(table.id);

    const summaryText = validatedItems.map((i) => `${i.quantity}x ${i.dish_name}`).join(', ');
    const alertInfo = db
      .prepare(`
        INSERT INTO notification_logs (event_type, target_role, table_number, entity_id, message)
        VALUES ('new_order', 'kitchen,admin', ?, ?, ?)
      `)
      .run(table.table_number, kotId, `POS Order ${orderNumber} (${kotNumber}): ${summaryText}`);

    return { orderId, kotId, alertId: alertInfo.lastInsertRowid as number, summaryText };
  })();

  const [fullOrder] = hydrateOrders('o.id = ?', [created.orderId]);
  const kotRecord = db
    .prepare('SELECT k.*, t.table_number, o.order_number FROM kots k JOIN tables t ON t.id = k.table_id JOIN orders o ON o.id = k.order_id WHERE k.id = ?')
    .get(created.kotId) as Record<string, unknown>;
  const kotItems = db.prepare('SELECT * FROM order_items WHERE kot_id = ?').all(created.kotId);

  broadcastToStaff('order:created', { order: fullOrder });
  broadcastToStaff('kot:created', { kot: { ...kotRecord, items: kotItems } });
  broadcastToStaff(
    'alert:siren',
    {
      alertId: created.alertId,
      eventType: 'new_order',
      tableNumber: table.table_number,
      orderNumber,
      kotNumber,
      title: `New POS KOT — ${table.table_number}`,
      message: created.summaryText,
      items: validatedItems.map((i) => ({ name: i.dish_name, quantity: i.quantity })),
      createdAt: new Date().toISOString(),
    },
    ['kitchen', 'admin']
  );

  logAudit(req.user!, 'CREATE_POS_ORDER', 'order', created.orderId, `${orderNumber} created for ${table.table_number}`);
  sendOrderWhatsAppNotification(created.orderId).catch(() => {});

  res.status(201).json({ order: fullOrder, kotNumber });
});

app.patch('/api/pos/orders/:orderId', authenticateToken, requireRole(['billing', 'admin']), (req: AuthedRequest, res) => {
  const orderId = Number(req.params.orderId);
  const { discount_amount, special_instructions, item_updates } = req.body as {
    discount_amount?: number;
    special_instructions?: string;
    item_updates?: Array<{ id: number; quantity: number }>;
  };

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as { id: number; subtotal: number; table_id: number } | undefined;
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  if (typeof discount_amount === 'number' && discount_amount > 0) {
    if (req.user!.role !== 'admin' && !req.user!.permissions.includes('pos:discount')) {
      res.status(403).json({ error: 'Not authorized to apply discounts.' });
      return;
    }
  }

  db.transaction(() => {
    if (Array.isArray(item_updates)) {
      for (const u of item_updates) {
        const qty = Math.floor(Number(u.quantity));
        if (qty <= 0) {
          db.prepare('DELETE FROM order_items WHERE id = ? AND order_id = ?').run(u.id, orderId);
        } else {
          db.prepare('UPDATE order_items SET quantity = ? WHERE id = ? AND order_id = ?').run(qty, u.id, orderId);
        }
      }
    }

    if (typeof discount_amount === 'number' && discount_amount >= 0) {
      db.prepare('UPDATE orders SET discount_amount = ? WHERE id = ?').run(Number(discount_amount.toFixed(2)), orderId);
    }

    if (typeof special_instructions === 'string') {
      db.prepare('UPDATE orders SET special_instructions = ? WHERE id = ?').run(special_instructions.slice(0, 300), orderId);
    }

    recalculateOrderTotals(orderId);
  })();

  const [updated] = hydrateOrders('o.id = ?', [orderId]);
  logAudit(req.user!, 'UPDATE_POS_ORDER', 'order', orderId, `Updated discount/items on order #${orderId}`);
  broadcastToStaff('order:updated', { order: updated });
  broadcastToTable(order.table_id, 'order:updated', { order: updated });
  res.json({ order: updated });
});

app.post('/api/pos/bills/merge', authenticateToken, requireRole(['billing', 'admin']), requirePermission('pos:split'), (req: AuthedRequest, res) => {
  const { order_ids } = req.body as { order_ids?: number[] };
  if (!Array.isArray(order_ids) || order_ids.length < 2) {
    res.status(400).json({ error: 'Select at least 2 active orders to merge.' });
    return;
  }

  const placeholders = order_ids.map(() => '?').join(',');
  const orders = db
    .prepare(`SELECT * FROM orders WHERE id IN (${placeholders}) AND status != 'Cancelled' AND payment_status = 'Unpaid'`)
    .all(...order_ids) as Array<{ id: number; table_id: number; discount_amount: number; order_number: string }>;

  if (orders.length < 2) {
    res.status(400).json({ error: 'At least 2 unpaid orders are required to merge.' });
    return;
  }

  const primaryOrder = orders[0];
  const secondaryIds = orders.slice(1).map((o) => o.id);

  db.transaction(() => {
    const secPlaceholders = secondaryIds.map(() => '?').join(',');
    db.prepare(`UPDATE order_items SET order_id = ? WHERE order_id IN (${secPlaceholders})`).run(primaryOrder.id, ...secondaryIds);
    db.prepare(`UPDATE kots SET order_id = ? WHERE order_id IN (${secPlaceholders})`).run(primaryOrder.id, ...secondaryIds);
    const totalDiscount = orders.reduce((s, o) => s + Number(o.discount_amount || 0), 0);
    db.prepare('UPDATE orders SET discount_amount = ? WHERE id = ?').run(totalDiscount, primaryOrder.id);
    db.prepare(`UPDATE orders SET status = 'Cancelled', cancel_reason = ? WHERE id IN (${secPlaceholders})`).run(
      `Merged into ${primaryOrder.order_number}`,
      ...secondaryIds
    );
    recalculateOrderTotals(primaryOrder.id);
  })();

  logAudit(req.user!, 'MERGE_ORDERS', 'order', primaryOrder.id, `Merged orders [${order_ids.join(',')}] into ${primaryOrder.order_number}`);
  const [merged] = hydrateOrders('o.id = ?', [primaryOrder.id]);
  broadcastToStaff('order:updated', { order: merged });
  res.json({ order: merged });
});

app.post('/api/pos/bills/generate', authenticateToken, requireRole(['billing', 'admin']), async (req: AuthedRequest, res) => {
  const { order_id, split_parts, customer_phone } = req.body as {
    order_id?: number;
    split_parts?: number;
    customer_phone?: string;
  };

  if (!order_id) {
    res.status(400).json({ error: 'order_id is required.' });
    return;
  }

  if (split_parts && split_parts > 1 && req.user!.role !== 'admin' && !req.user!.permissions.includes('pos:split')) {
    res.status(403).json({ error: 'Not authorized to split bills.' });
    return;
  }

  const order = db
    .prepare('SELECT o.*, t.table_number FROM orders o JOIN tables t ON t.id = o.table_id WHERE o.id = ?')
    .get(order_id) as
    | {
        id: number;
        order_number: string;
        table_id: number;
        table_number: string;
        subtotal: number;
        discount_amount: number;
        status: string;
        customer_phone: string;
      }
    | undefined;

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  if (customer_phone && customer_phone.trim()) {
    db.prepare('UPDATE orders SET customer_phone = ? WHERE id = ?').run(customer_phone.trim().slice(0, 20), order.id);
  }

  const items = db
    .prepare('SELECT dish_name, quantity, unit_price, special_instructions FROM order_items WHERE order_id = ?')
    .all(order.id) as Array<{ dish_name: string; quantity: number; unit_price: number; special_instructions: string }>;

  const parts = Math.min(Math.max(1, Math.floor(Number(split_parts || 1))), 6);
  const createdBills: Array<Record<string, unknown>> = [];

  for (let p = 1; p <= parts; p++) {
    const splitGroup = parts === 1 ? 'FULL' : `SPLIT-${p}OF${parts}`;
    const partSubtotal = Number((order.subtotal / parts).toFixed(2));
    const partDiscount = Number((order.discount_amount / parts).toFixed(2));
    const billingResult = await generateOrSyncBill({
      orderId: order.id,
      orderNumber: order.order_number,
      tableNumber: order.table_number,
      items: items.map((i) => ({
        dish_name: i.dish_name,
        quantity: i.quantity,
        unit_price: i.unit_price,
        line_total: Number(((i.unit_price * i.quantity) / parts).toFixed(2)),
        special_instructions: i.special_instructions,
      })),
      subtotal: partSubtotal,
      discountAmount: partDiscount,
      splitGroup,
    });

    const existingBill = db
      .prepare('SELECT * FROM bills WHERE order_id = ? AND split_group = ?')
      .get(order.id, splitGroup) as Record<string, unknown> | undefined;

    if (existingBill) {
      createdBills.push({ ...existingBill, syncMessage: billingResult.message });
    } else {
      const info = db
        .prepare(`
          INSERT INTO bills (
            bill_number, external_bill_id, order_id, table_id,
            subtotal, discount_amount, tax_amount, cgst, sgst, total_amount,
            billing_provider, sync_status, invoice_url, split_group, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          billingResult.bill_number,
          billingResult.external_bill_id,
          order.id,
          order.table_id,
          billingResult.subtotal,
          billingResult.discount_amount,
          billingResult.tax_amount,
          billingResult.cgst,
          billingResult.sgst,
          billingResult.total_amount,
          billingResult.billing_provider,
          billingResult.sync_status,
          billingResult.invoice_url,
          splitGroup,
          req.user!.id
        );
      const savedBill = db.prepare('SELECT * FROM bills WHERE id = ?').get(info.lastInsertRowid) as Record<string, unknown>;
      createdBills.push({ ...savedBill, syncMessage: billingResult.message });
    }
  }

  db.prepare("UPDATE tables SET status = 'billing' WHERE id = ?").run(order.table_id);
  const totalTax = createdBills.reduce((s, b) => s + Number(b.tax_amount || 0), 0);
  const totalAmt = createdBills.reduce((s, b) => s + Number(b.total_amount || 0), 0);
  db.prepare("UPDATE orders SET tax_amount = ?, total_amount = ?, updated_at = datetime('now') WHERE id = ?").run(
    Number(totalTax.toFixed(2)),
    Number(totalAmt.toFixed(2)),
    order.id
  );

  logAudit(req.user!, 'GENERATE_BILL', 'bill', createdBills[0]?.id as number, `Generated ${parts} bill(s) for ${order.order_number}`);
  broadcastToStaff('bill:generated', { orderId: order.id, bills: createdBills });

  res.status(201).json({ bills: createdBills });
});

app.post('/api/pos/payments', authenticateToken, requireRole(['billing', 'admin']), async (req: AuthedRequest, res) => {
  const { bill_id, amount, method, reference, status } = req.body as {
    bill_id?: number;
    amount?: number;
    method?: 'Cash' | 'UPI' | 'Card' | 'Other';
    reference?: string;
    status?: 'Paid' | 'Partially Paid' | 'Refunded';
  };

  if (!bill_id || typeof amount !== 'number' || amount <= 0 || !method) {
    res.status(400).json({ error: 'Valid bill_id, positive amount, and payment method are required.' });
    return;
  }

  const validMethods = ['Cash', 'UPI', 'Card', 'Other'];
  const validStatuses = ['Paid', 'Partially Paid', 'Refunded'];
  if (!validMethods.includes(method) || (status && !validStatuses.includes(status))) {
    res.status(400).json({ error: 'Invalid payment method or status.' });
    return;
  }

  const bill = db
    .prepare('SELECT b.*, o.total_amount as order_total FROM bills b JOIN orders o ON o.id = b.order_id WHERE b.id = ?')
    .get(bill_id) as { id: number; bill_number: string; external_bill_id: string | null; order_id: number; table_id: number; total_amount: number } | undefined;

  if (!bill) {
    res.status(404).json({ error: 'Bill not found.' });
    return;
  }

  const requestedStatus = status || (amount >= bill.total_amount ? 'Paid' : 'Partially Paid');

  db.transaction(() => {
    db.prepare(`
      INSERT INTO payments (bill_id, order_id, amount, method, reference, status, processed_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(bill.id, bill.order_id, Number(amount.toFixed(2)), method, String(reference || '').slice(0, 100), requestedStatus, req.user!.id);

    const paidSumRow = db
      .prepare("SELECT COALESCE(SUM(amount), 0) as paid FROM payments WHERE order_id = ? AND status != 'Refunded'")
      .get(bill.order_id) as { paid: number };

    const allBillsRow = db
      .prepare('SELECT COALESCE(SUM(total_amount), 0) as billed FROM bills WHERE order_id = ?')
      .get(bill.order_id) as { billed: number };

    let orderPayStatus: 'Unpaid' | 'Partially Paid' | 'Paid' | 'Refunded' = 'Partially Paid';
    if (requestedStatus === 'Refunded') {
      orderPayStatus = 'Refunded';
    } else if (paidSumRow.paid >= allBillsRow.billed && requestedStatus === 'Paid') {
      orderPayStatus = 'Paid';
    }

    db.prepare("UPDATE orders SET payment_status = ?, status = CASE WHEN ? = 'Paid' THEN 'Completed' ELSE status END, updated_at = datetime('now') WHERE id = ?").run(
      orderPayStatus,
      orderPayStatus,
      bill.order_id
    );
  })();

  const syncRes = await syncPaymentToExternalBilling({
    billNumber: bill.bill_number,
    externalBillId: bill.external_bill_id,
    paymentStatus: requestedStatus,
    paymentMethod: method,
    amount,
  });

  logAudit(req.user!, 'PROCESS_PAYMENT', 'payment', bill.id, `₹${amount.toFixed(2)} via ${method} (${requestedStatus})`);
  sendBillWhatsAppNotification(bill.id, method, requestedStatus).catch(() => {});

  const [updatedOrder] = hydrateOrders('o.id = ?', [bill.order_id]);
  broadcastToStaff('order:updated', { order: updatedOrder });
  broadcastToTable(bill.table_id, 'order:updated', { order: updatedOrder });

  res.status(201).json({ order: updatedOrder, externalSync: syncRes });
});

app.post('/api/pos/tables/:tableId/close', authenticateToken, requireRole(['billing', 'admin']), (req: AuthedRequest, res) => {
  const tableId = Number(req.params.tableId);
  const unpaidCount = (
    db
      .prepare("SELECT COUNT(*) as c FROM orders WHERE table_id = ? AND status != 'Cancelled' AND payment_status != 'Paid' AND payment_status != 'Refunded'")
      .get(tableId) as { c: number }
  ).c;

  if (unpaidCount > 0) {
    res.status(400).json({ error: 'Cannot close table while unpaid orders remain. Confirm payment first.' });
    return;
  }

  db.prepare("UPDATE tables SET status = 'vacant' WHERE id = ?").run(tableId);
  db.prepare("UPDATE service_requests SET status = 'Completed', completed_at = COALESCE(completed_at, datetime('now')) WHERE table_id = ? AND status != 'Completed'").run(
    tableId
  );

  logAudit(req.user!, 'CLOSE_TABLE', 'table', tableId, 'Table marked vacant after billing settlement');
  broadcastToStaff('table:updated', { tableId, status: 'vacant' });
  broadcastToTable(tableId, 'table:closed', { tableId });

  res.json({ ok: true });
});

app.get('/api/pos/bills/:billId/tally-xml', authenticateToken, requireRole(['billing', 'admin']), (req, res) => {
  const xml = buildTallyXmlForBill(Number(req.params.billId));
  if (!xml) {
    res.status(404).json({ error: 'Bill not found.' });
    return;
  }
  res.setHeader('Content-Type', 'application/xml');
  res.setHeader('Content-Disposition', `attachment; filename="indraprastha-bill-${req.params.billId}.xml"`);
  res.send(xml);
});

// ============================================================================
// 7. ADMIN PORTAL ENDPOINTS (PROTECTED)
// ============================================================================

app.get('/api/admin/overview', authenticateToken, requireRole(['admin']), (_req, res) => {
  const categories = db.prepare('SELECT * FROM menu_categories ORDER BY sort_order ASC, id ASC').all();
  const dishes = db
    .prepare('SELECT d.*, c.name as category_name FROM dishes d JOIN menu_categories c ON c.id = d.category_id ORDER BY d.id DESC')
    .all();
  const tables = db
    .prepare('SELECT t.*, u.full_name as waiter_name FROM tables t LEFT JOIN users u ON u.id = t.assigned_waiter_id ORDER BY t.id ASC')
    .all();
  const staff = db
    .prepare('SELECT id, username, full_name, role, permissions_json, is_active, created_at FROM users ORDER BY id ASC')
    .all();
  const orders = hydrateOrders('1=1');
  const kots = db
    .prepare('SELECT k.*, t.table_number, o.order_number FROM kots k JOIN tables t ON t.id = k.table_id JOIN orders o ON o.id = k.order_id ORDER BY k.id DESC LIMIT 100')
    .all();
  const serviceRequests = db
    .prepare('SELECT sr.*, t.table_number FROM service_requests sr JOIN tables t ON t.id = sr.table_id ORDER BY sr.id DESC LIMIT 50')
    .all();

  res.json({ categories, dishes, tables, staff, orders, kots, serviceRequests });
});

// Categories CRUD
app.post('/api/admin/categories', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const { name, sort_order } = req.body as { name?: string; sort_order?: number };
  if (!name || !name.trim()) {
    res.status(400).json({ error: 'Category name is required.' });
    return;
  }
  try {
    const info = db.prepare('INSERT INTO menu_categories (name, sort_order, is_active) VALUES (?, ?, 1)').run(name.trim(), Number(sort_order || 0));
    logAudit(req.user!, 'CREATE_CATEGORY', 'menu_category', info.lastInsertRowid as number, name.trim());
    broadcastMenuUpdate();
    res.status(201).json(db.prepare('SELECT * FROM menu_categories WHERE id = ?').get(info.lastInsertRowid));
  } catch {
    res.status(400).json({ error: 'Category already exists.' });
  }
});

app.put('/api/admin/categories/:id', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { name, sort_order, is_active } = req.body as { name?: string; sort_order?: number; is_active?: number };
  db.prepare('UPDATE menu_categories SET name = COALESCE(?, name), sort_order = COALESCE(?, sort_order), is_active = COALESCE(?, is_active) WHERE id = ?').run(
    name?.trim() || null,
    typeof sort_order === 'number' ? sort_order : null,
    typeof is_active === 'number' ? is_active : null,
    id
  );
  broadcastMenuUpdate();
  res.json(db.prepare('SELECT * FROM menu_categories WHERE id = ?').get(id));
});

app.delete('/api/admin/categories/:id', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const count = (db.prepare('SELECT COUNT(*) as c FROM dishes WHERE category_id = ?').get(id) as { c: number }).c;
  if (count > 0) {
    res.status(400).json({ error: 'Move or delete dishes in this category before deleting it.' });
    return;
  }
  db.prepare('DELETE FROM menu_categories WHERE id = ?').run(id);
  logAudit(req.user!, 'DELETE_CATEGORY', 'menu_category', id, 'Deleted category');
  broadcastMenuUpdate();
  res.json({ ok: true });
});

// Dishes CRUD & Safe Image Upload
app.post('/api/admin/upload-image', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const { filename, dataUrl } = req.body as { filename?: string; dataUrl?: string };
  if (!dataUrl || typeof dataUrl !== 'string') {
    res.status(400).json({ error: 'Image data is required.' });
    return;
  }

  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({ error: 'Only PNG, JPEG, or WebP images are supported.' });
    return;
  }

  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength > 5 * 1024 * 1024) {
    res.status(400).json({ error: 'Image size must be under 5MB.' });
    return;
  }

  const safeBase = (filename || 'dish').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'dish';
  const outName = `${safeBase}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
  const outPath = resolveSafePath(UPLOADS_DIR, outName);
  if (!outPath) {
    res.status(400).json({ error: 'Invalid upload path.' });
    return;
  }

  fs.writeFileSync(outPath, buffer);
  logAudit(req.user!, 'UPLOAD_IMAGE', 'upload', outName, `Uploaded ${buffer.byteLength} bytes`);
  res.status(201).json({ url: `/api/uploads/${outName}` });
});

app.post('/api/admin/dishes', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const { category_id, name, description, image_url, original_price, discount_price, prep_time_mins, is_available, is_special } = req.body as {
    category_id?: number;
    name?: string;
    description?: string;
    image_url?: string;
    original_price?: number;
    discount_price?: number | null;
    prep_time_mins?: number;
    is_available?: number;
    is_special?: number;
  };

  if (!category_id || !name || typeof original_price !== 'number' || original_price <= 0) {
    res.status(400).json({ error: 'Category, dish name, and valid original price are required.' });
    return;
  }

  const info = db
    .prepare(`
      INSERT INTO dishes (category_id, name, description, image_url, original_price, discount_price, prep_time_mins, is_available, is_veg, is_special)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `)
    .run(
      category_id,
      name.trim(),
      String(description || '').trim(),
      String(image_url || '').trim(),
      Number(original_price.toFixed(2)),
      discount_price && discount_price > 0 ? Number(discount_price.toFixed(2)) : null,
      Number(prep_time_mins || 15),
      is_available === 0 ? 0 : 1,
      is_special ? 1 : 0
    );

  logAudit(req.user!, 'CREATE_DISH', 'dish', info.lastInsertRowid as number, name.trim());
  broadcastMenuUpdate();
  res.status(201).json(db.prepare('SELECT d.*, c.name as category_name FROM dishes d JOIN menu_categories c ON c.id = d.category_id WHERE d.id = ?').get(info.lastInsertRowid));
});

app.put('/api/admin/dishes/:id', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { category_id, name, description, image_url, original_price, discount_price, prep_time_mins, is_available, is_special } = req.body as {
    category_id?: number;
    name?: string;
    description?: string;
    image_url?: string;
    original_price?: number;
    discount_price?: number | null;
    prep_time_mins?: number;
    is_available?: number;
    is_special?: number;
  };

  const existing = db.prepare('SELECT * FROM dishes WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Dish not found.' });
    return;
  }

  db.prepare(`
    UPDATE dishes
    SET category_id = COALESCE(?, category_id),
        name = COALESCE(?, name),
        description = COALESCE(?, description),
        image_url = COALESCE(?, image_url),
        original_price = COALESCE(?, original_price),
        discount_price = ?,
        prep_time_mins = COALESCE(?, prep_time_mins),
        is_available = COALESCE(?, is_available),
        is_special = COALESCE(?, is_special),
        is_veg = 1
    WHERE id = ?
  `).run(
    category_id ?? null,
    name?.trim() ?? null,
    description !== undefined ? description.trim() : null,
    image_url !== undefined ? image_url.trim() : null,
    typeof original_price === 'number' ? Number(original_price.toFixed(2)) : null,
    discount_price && discount_price > 0 ? Number(discount_price.toFixed(2)) : null,
    typeof prep_time_mins === 'number' ? prep_time_mins : null,
    typeof is_available === 'number' ? is_available : null,
    typeof is_special === 'number' ? is_special : null,
    id
  );

  logAudit(req.user!, 'UPDATE_DISH', 'dish', id, `Updated dish #${id}`);
  broadcastMenuUpdate();
  res.json(db.prepare('SELECT d.*, c.name as category_name FROM dishes d JOIN menu_categories c ON c.id = d.category_id WHERE d.id = ?').get(id));
});

app.delete('/api/admin/dishes/:id', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const usedInOrders = (db.prepare('SELECT COUNT(*) as c FROM order_items WHERE dish_id = ?').get(id) as { c: number }).c;
  if (usedInOrders > 0) {
    db.prepare('UPDATE dishes SET is_available = 0 WHERE id = ?').run(id);
    logAudit(req.user!, 'ARCHIVE_DISH', 'dish', id, 'Marked unavailable due to historical order references');
    broadcastMenuUpdate();
    res.json({ ok: true, archived: true });
    return;
  }
  db.prepare('DELETE FROM dishes WHERE id = ?').run(id);
  logAudit(req.user!, 'DELETE_DISH', 'dish', id, 'Deleted dish');
  broadcastMenuUpdate();
  res.json({ ok: true });
});

// Tables & QR Management
app.post('/api/admin/tables', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const { table_number, capacity, assigned_waiter_id } = req.body as {
    table_number?: string;
    capacity?: number;
    assigned_waiter_id?: number | null;
  };
  if (!table_number || !table_number.trim()) {
    res.status(400).json({ error: 'Table number is required.' });
    return;
  }
  const qrToken = `INDRA-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  try {
    const info = db
      .prepare('INSERT INTO tables (table_number, capacity, status, assigned_waiter_id, qr_token) VALUES (?, ?, ?, ?, ?)')
      .run(table_number.trim(), Number(capacity || 4), 'vacant', assigned_waiter_id || null, qrToken);
    logAudit(req.user!, 'CREATE_TABLE', 'table', info.lastInsertRowid as number, table_number.trim());
    broadcastToStaff('table:updated', { tableId: info.lastInsertRowid });
    res.status(201).json(db.prepare('SELECT t.*, u.full_name as waiter_name FROM tables t LEFT JOIN users u ON u.id = t.assigned_waiter_id WHERE t.id = ?').get(info.lastInsertRowid));
  } catch {
    res.status(400).json({ error: 'Table number already exists.' });
  }
});

app.put('/api/admin/tables/:id', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { table_number, capacity, assigned_waiter_id, status } = req.body as {
    table_number?: string;
    capacity?: number;
    assigned_waiter_id?: number | null;
    status?: 'vacant' | 'occupied' | 'billing';
  };
  db.prepare(`
    UPDATE tables
    SET table_number = COALESCE(?, table_number),
        capacity = COALESCE(?, capacity),
        assigned_waiter_id = ?,
        status = COALESCE(?, status)
    WHERE id = ?
  `).run(table_number?.trim() || null, typeof capacity === 'number' ? capacity : null, assigned_waiter_id ?? null, status || null, id);

  logAudit(req.user!, 'UPDATE_TABLE', 'table', id, `Updated table #${id}`);
  broadcastToStaff('table:updated', { tableId: id });
  res.json(db.prepare('SELECT t.*, u.full_name as waiter_name FROM tables t LEFT JOIN users u ON u.id = t.assigned_waiter_id WHERE t.id = ?').get(id));
});

app.get('/api/admin/tables/:id/qr', authenticateToken, requireRole(['admin', 'waiter']), async (req, res) => {
  const id = Number(req.params.id);
  const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(id) as { id: number; table_number: string; qr_token: string } | undefined;
  if (!table) {
    res.status(404).json({ error: 'Table not found.' });
    return;
  }

  const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  const isLocalHost = !forwardedHost || forwardedHost.startsWith('localhost') || forwardedHost.startsWith('127.0.0.1');
  const origin = !isLocalHost
    ? `${forwardedProto}://${forwardedHost}`
    : process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
    ? process.env.APP_URL.replace(/\/+$/, '')
    : `${forwardedProto}://${forwardedHost || 'localhost:3000'}`;
  const menuUrl = `${origin}/?table=${encodeURIComponent(table.qr_token)}`;
  const qrDataUrl = await QRCode.toDataURL(menuUrl, {
    width: 360,
    margin: 2,
    color: { dark: '#14532D', light: '#FFFFFF' },
  });

  res.json({ tableNumber: table.table_number, qrToken: table.qr_token, menuUrl, qrDataUrl });
});

app.post('/api/admin/tables/:id/regenerate-qr', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const table = db.prepare('SELECT id, table_number FROM tables WHERE id = ?').get(id) as
    | { id: number; table_number: string }
    | undefined;
  if (!table) {
    res.status(404).json({ error: 'Table not found.' });
    return;
  }
  const newToken = `INDRA-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  db.prepare('UPDATE tables SET qr_token = ? WHERE id = ?').run(newToken, id);
  logAudit(req.user!, 'REGENERATE_QR', 'table', id, `Rotated QR token for ${table.table_number}`);
  broadcastToStaff('table:updated', { tableId: id });
  res.json(db.prepare('SELECT t.*, u.full_name as waiter_name FROM tables t LEFT JOIN users u ON u.id = t.assigned_waiter_id WHERE t.id = ?').get(id));
});

app.delete('/api/admin/tables/:id', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const usedInOrders = (db.prepare('SELECT COUNT(*) as c FROM orders WHERE table_id = ?').get(id) as { c: number }).c;
  if (usedInOrders > 0) {
    res.status(400).json({ error: 'Cannot delete a table with order history. Set its status to vacant instead.' });
    return;
  }
  db.prepare('DELETE FROM service_requests WHERE table_id = ?').run(id);
  db.prepare('DELETE FROM tables WHERE id = ?').run(id);
  logAudit(req.user!, 'DELETE_TABLE', 'table', id, `Deleted table #${id}`);
  broadcastToStaff('table:updated', { tableId: id });
  res.json({ ok: true });
});

// Order Cancellation (Admin)
app.post('/api/admin/orders/:id/cancel', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { reason } = req.body as { reason?: string };
  if (!reason || !reason.trim()) {
    res.status(400).json({ error: 'Cancellation reason is required.' });
    return;
  }

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as { id: number; table_id: number; order_number: string } | undefined;
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  db.transaction(() => {
    db.prepare("UPDATE orders SET status = 'Cancelled', cancel_reason = ?, updated_at = datetime('now') WHERE id = ?").run(reason.trim(), id);
    db.prepare("UPDATE kots SET status = 'Cancelled' WHERE order_id = ?").run(id);
    const remainingOpen = (
      db.prepare("SELECT COUNT(*) as c FROM orders WHERE table_id = ? AND status != 'Cancelled' AND payment_status != 'Paid'").get(order.table_id) as { c: number }
    ).c;
    if (remainingOpen === 0) {
      db.prepare("UPDATE tables SET status = 'vacant' WHERE id = ?").run(order.table_id);
    }
  })();

  logAudit(req.user!, 'CANCEL_ORDER', 'order', id, `${order.order_number} cancelled: ${reason.trim()}`);
  const [updatedOrder] = hydrateOrders('o.id = ?', [id]);
  broadcastToStaff('order:updated', { order: updatedOrder });
  broadcastToTable(order.table_id, 'order:updated', { order: updatedOrder });
  res.json({ order: updatedOrder });
});

// Staff Management
app.post('/api/admin/staff', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const { username, full_name, password, role, permissions } = req.body as {
    username?: string;
    full_name?: string;
    password?: string;
    role?: 'admin' | 'waiter' | 'kitchen' | 'billing';
    permissions?: string[];
  };

  if (!username || !full_name || !password || !role || password.length < 6) {
    res.status(400).json({ error: 'Username, full name, role, and password (min 6 chars) are required.' });
    return;
  }

  try {
    const info = db
      .prepare('INSERT INTO users (username, full_name, password_hash, role, permissions_json, is_active) VALUES (?, ?, ?, ?, ?, 1)')
      .run(
        username.trim().toLowerCase(),
        full_name.trim(),
        hashPassword(password),
        role,
        JSON.stringify(Array.isArray(permissions) ? permissions : [])
      );
    logAudit(req.user!, 'CREATE_STAFF', 'user', info.lastInsertRowid as number, `${username.trim()} (${role})`);
    res.status(201).json(
      db.prepare('SELECT id, username, full_name, role, permissions_json, is_active, created_at FROM users WHERE id = ?').get(info.lastInsertRowid)
    );
  } catch {
    res.status(400).json({ error: 'Username already exists.' });
  }
});

app.put('/api/admin/staff/:id', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { full_name, role, is_active, password, permissions } = req.body as {
    full_name?: string;
    role?: 'admin' | 'waiter' | 'kitchen' | 'billing';
    is_active?: number;
    password?: string;
    permissions?: string[];
  };

  if (id === req.user!.id && is_active === 0) {
    res.status(400).json({ error: 'You cannot disable your own active admin account.' });
    return;
  }

  db.prepare(`
    UPDATE users
    SET full_name = COALESCE(?, full_name),
        role = COALESCE(?, role),
        is_active = COALESCE(?, is_active),
        permissions_json = COALESCE(?, permissions_json)
    WHERE id = ?
  `).run(
    full_name?.trim() || null,
    role || null,
    typeof is_active === 'number' ? is_active : null,
    Array.isArray(permissions) ? JSON.stringify(permissions) : null,
    id
  );

  if (password && password.length >= 6) {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), id);
  }

  logAudit(req.user!, 'UPDATE_STAFF', 'user', id, `Updated staff #${id}`);
  res.json(db.prepare('SELECT id, username, full_name, role, permissions_json, is_active, created_at FROM users WHERE id = ?').get(id));
});

app.delete('/api/admin/staff/:id', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (id === req.user!.id) {
    res.status(400).json({ error: 'You cannot remove your own active admin account.' });
    return;
  }
  const hasRefs =
    (db.prepare('SELECT COUNT(*) as c FROM orders WHERE waiter_id = ?').get(id) as { c: number }).c > 0 ||
    (db.prepare('SELECT COUNT(*) as c FROM payments WHERE processed_by = ?').get(id) as { c: number }).c > 0;
  if (hasRefs) {
    db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(id);
    logAudit(req.user!, 'DISABLE_STAFF', 'user', id, 'Deactivated staff account with historical records');
    res.json({ ok: true, deactivated: true });
    return;
  }
  db.prepare('UPDATE tables SET assigned_waiter_id = NULL WHERE assigned_waiter_id = ?').run(id);
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  logAudit(req.user!, 'DELETE_STAFF', 'user', id, `Deleted staff #${id}`);
  res.json({ ok: true });
});

// Integration & Notification Settings (Secrets never exposed in plaintext)
app.get('/api/admin/settings', authenticateToken, requireRole(['admin']), (_req, res) => {
  const billingApiKey = getSetting('billing_api_key', '');
  const waToken = getSetting('whatsapp_access_token', '');

  res.json({
    restaurant_name: getSetting('restaurant_name', 'Indraprastha Hotel'),
    restaurant_tagline: getSetting('restaurant_tagline', 'Pure Vegetarian Hotel · 100% Vegetarian Kitchen'),
    restaurant_gstin: getSetting('restaurant_gstin', ''),
    restaurant_address: getSetting('restaurant_address', 'Heritage Dining Hall, Pure Vegetarian Hospitality'),
    restaurant_upi_id: getSetting('restaurant_upi_id', ''),
    qr_ordering_enabled: getSetting('qr_ordering_enabled', 'true') === 'true',
    siren_enabled: getSetting('siren_enabled', 'true') === 'true',
    siren_sound_style: getSetting('siren_sound_style', 'classic_siren'),
    siren_repeat_seconds: Number(getSetting('siren_repeat_seconds', '12')) || 12,
    billing_provider_name: getSetting('billing_provider_name', 'External Billing Software'),
    billing_integration_mode: getSetting('billing_integration_mode', 'rest_api'),
    billing_api_base_url: getSetting('billing_api_base_url', ''),
    billing_api_key_masked: maskSecret(billingApiKey),
    has_billing_api_key: Boolean(billingApiKey),
    billing_outlet_id: getSetting('billing_outlet_id', ''),
    billing_tax_mode: getSetting('billing_tax_mode', 'delegate_to_external'),
    whatsapp_enabled: getSetting('whatsapp_enabled', 'false') === 'true',
    whatsapp_phone_number_id: getSetting('whatsapp_phone_number_id', ''),
    whatsapp_business_account_id: getSetting('whatsapp_business_account_id', ''),
    whatsapp_access_token_masked: maskSecret(waToken),
    has_whatsapp_token: Boolean(waToken),
    whatsapp_restaurant_number: getSetting('whatsapp_restaurant_number', ''),
    whatsapp_notify_orders: getSetting('whatsapp_notify_orders', 'true') === 'true',
    whatsapp_notify_bills: getSetting('whatsapp_notify_bills', 'true') === 'true',
  });
});

app.put('/api/admin/settings', authenticateToken, requireRole(['admin']), (req: AuthedRequest, res) => {
  const body = req.body as Record<string, unknown>;
  const plainKeys = [
    'restaurant_name',
    'restaurant_tagline',
    'restaurant_gstin',
    'restaurant_address',
    'restaurant_upi_id',
    'qr_ordering_enabled',
    'siren_enabled',
    'siren_sound_style',
    'siren_repeat_seconds',
    'billing_provider_name',
    'billing_integration_mode',
    'billing_api_base_url',
    'billing_outlet_id',
    'billing_tax_mode',
    'whatsapp_enabled',
    'whatsapp_phone_number_id',
    'whatsapp_business_account_id',
    'whatsapp_restaurant_number',
    'whatsapp_notify_orders',
    'whatsapp_notify_bills',
  ];

  for (const k of plainKeys) {
    if (body[k] !== undefined) {
      setSetting(k, String(body[k]));
    }
  }

  // Only overwrite secrets if a new non-empty value was supplied
  if (typeof body.billing_api_key === 'string' && body.billing_api_key.trim().length > 0) {
    setSetting('billing_api_key', body.billing_api_key.trim());
  }
  if (typeof body.whatsapp_access_token === 'string' && body.whatsapp_access_token.trim().length > 0) {
    setSetting('whatsapp_access_token', body.whatsapp_access_token.trim());
  }

  logAudit(req.user!, 'UPDATE_SETTINGS', 'integration_settings', 'global', 'Updated restaurant, notification, billing, and WhatsApp configuration');
  broadcastMenuUpdate();
  broadcastToStaff('settings:updated', {
    sirenConfig: {
      enabled: getSetting('siren_enabled', 'true') === 'true',
      soundStyle: getSetting('siren_sound_style', 'classic_siren'),
      repeatSeconds: Number(getSetting('siren_repeat_seconds', '12')) || 12,
    },
  });
  res.json({ ok: true });
});

app.post('/api/admin/settings/test-billing', authenticateToken, requireRole(['admin']), async (_req, res) => {
  const mode = getSetting('billing_integration_mode', 'rest_api');
  if (mode === 'desktop_bridge') {
    res.json({
      ok: true,
      message: 'Desktop Bridge / Tally XML Export mode is active. Ready to export GST vouchers from POS.',
    });
    return;
  }
  const baseUrl = getSetting('billing_api_base_url', '').trim().replace(/\/+$/, '');
  const apiKey = getSetting('billing_api_key', '').trim();
  if (!baseUrl) {
    res.status(400).json({ error: 'Enter an HTTPS Billing API Base URL and save settings before testing.' });
    return;
  }
  try {
    const response = await fetch(baseUrl, {
      method: 'GET',
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(5000),
    });
    res.json({
      ok: response.ok,
      message: `Billing endpoint responded with HTTP ${response.status}.`,
    });
  } catch (err) {
    res.status(502).json({ error: `Could not reach billing API: ${(err as Error).message}` });
  }
});

app.post('/api/admin/settings/test-whatsapp', authenticateToken, requireRole(['admin']), async (_req, res) => {
  const phoneNumberId = getSetting('whatsapp_phone_number_id', '').trim();
  const token = getSetting('whatsapp_access_token', '').trim();
  if (!phoneNumberId || !token) {
    res.status(400).json({ error: 'Save your numeric Meta Phone Number ID and Permanent Access Token first.' });
    return;
  }
  try {
    const response = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(6000),
    });
    const data = (await response.json().catch(() => ({}))) as { display_phone_number?: string; error?: { message?: string } };
    if (!response.ok) {
      const msg =
        response.status === 404
          ? 'Meta Graph API HTTP 404: Double-check your numeric Meta Phone Number ID.'
          : data.error?.message || `Meta Graph API HTTP ${response.status}`;
      res.status(400).json({ error: msg });
      return;
    }
    res.json({
      ok: true,
      message: `Connected to Meta WhatsApp Cloud API (${data.display_phone_number || phoneNumberId}).`,
    });
  } catch (err) {
    res.status(502).json({ error: `WhatsApp verification failed: ${(err as Error).message}` });
  }
});

// Reports & CSV Export
app.get('/api/admin/reports', authenticateToken, requireRole(['admin']), (_req, res) => {
  const dailyRevenue = db
    .prepare(`
      SELECT date(created_at) as day,
             COUNT(*) as order_count,
             COALESCE(SUM(total_amount), 0) as revenue
      FROM orders
      WHERE status != 'Cancelled'
      GROUP BY date(created_at)
      ORDER BY day DESC
      LIMIT 30
    `)
    .all();

  const paymentBreakdown = db
    .prepare(`
      SELECT method, COUNT(*) as count, COALESCE(SUM(amount), 0) as total
      FROM payments
      WHERE status != 'Refunded'
      GROUP BY method
    `)
    .all();

  const cancelledOrders = db
    .prepare(`
      SELECT o.order_number, t.table_number, o.total_amount, o.cancel_reason, o.updated_at
      FROM orders o
      JOIN tables t ON t.id = o.table_id
      WHERE o.status = 'Cancelled'
      ORDER BY o.updated_at DESC
      LIMIT 30
    `)
    .all();

  const taxSummary = db
    .prepare(`
      SELECT billing_provider, sync_status, COUNT(*) as bill_count,
             COALESCE(SUM(subtotal), 0) as subtotal,
             COALESCE(SUM(discount_amount), 0) as discount,
             COALESCE(SUM(cgst), 0) as cgst,
             COALESCE(SUM(sgst), 0) as sgst,
             COALESCE(SUM(tax_amount), 0) as tax_total,
             COALESCE(SUM(total_amount), 0) as grand_total
      FROM bills
      GROUP BY billing_provider, sync_status
    `)
    .all();

  const todayStats = db
    .prepare(`
      SELECT
        (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE date(created_at) = date('now') AND status != 'Refunded') as today_collected,
        (SELECT COUNT(*) FROM orders WHERE date(created_at) = date('now') AND status != 'Cancelled') as today_orders,
        (SELECT COUNT(*) FROM orders WHERE date(created_at) = date('now') AND status = 'Cancelled') as today_cancelled,
        (SELECT COALESCE(SUM(tax_amount), 0) FROM bills WHERE date(created_at) = date('now')) as today_tax
    `)
    .get();

  res.json({ todayStats, dailyRevenue, paymentBreakdown, cancelledOrders, taxSummary });
});

app.get('/api/admin/reports/export.csv', authenticateToken, requireRole(['admin']), (_req, res) => {
  const rows = db
    .prepare(`
      SELECT o.order_number, t.table_number, o.source, o.status, o.payment_status,
             o.subtotal, o.discount_amount, o.tax_amount, o.total_amount, o.cancel_reason, o.created_at
      FROM orders o
      JOIN tables t ON t.id = o.table_id
      ORDER BY o.id DESC
    `)
    .all() as Array<Record<string, unknown>>;

  const headers = ['Order Number', 'Table', 'Source', 'Status', 'Payment Status', 'Subtotal', 'Discount', 'Tax', 'Total', 'Cancel Reason', 'Created At'];
  const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...rows.map((r) =>
      [
        r.order_number,
        r.table_number,
        r.source,
        r.status,
        r.payment_status,
        r.subtotal,
        r.discount_amount,
        r.tax_amount,
        r.total_amount,
        r.cancel_reason,
        r.created_at,
      ]
        .map(escapeCsv)
        .join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="indraprastha-sales-report-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(lines.join('\n'));
});

// Logs & Database Backups
app.get('/api/admin/logs', authenticateToken, requireRole(['admin']), (_req, res) => {
  const whatsappLogs = db.prepare('SELECT * FROM whatsapp_logs ORDER BY id DESC LIMIT 50').all();
  const auditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 60').all();
  const backups = db.prepare('SELECT * FROM backups ORDER BY id DESC LIMIT 20').all();
  res.json({ whatsappLogs, auditLogs, backups });
});

app.post('/api/admin/backups/create', authenticateToken, requireRole(['admin']), async (req: AuthedRequest, res) => {
  const filename = `indraprastha-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  const targetPath = resolveSafePath(BACKUPS_DIR, filename);
  if (!targetPath) {
    res.status(400).json({ error: 'Invalid backup path.' });
    return;
  }

  await db.backup(targetPath);
  const stats = fs.statSync(targetPath);
  const info = db
    .prepare('INSERT INTO backups (filename, size_bytes, created_by) VALUES (?, ?, ?)')
    .run(filename, stats.size, req.user!.full_name);

  logAudit(req.user!, 'CREATE_BACKUP', 'backup', info.lastInsertRowid as number, `${filename} (${stats.size} bytes)`);
  res.status(201).json(db.prepare('SELECT * FROM backups WHERE id = ?').get(info.lastInsertRowid));
});

app.get('/api/admin/backups/:filename/download', authenticateToken, requireRole(['admin']), (req, res) => {
  const safePath = resolveSafePath(BACKUPS_DIR, req.params.filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Backup file not found.' });
    return;
  }
  res.download(safePath);
});

// ============================================================================
// 8. VITE MIDDLEWARE / PRODUCTION STATIC SERVING
// ============================================================================

async function startServer() {
  const distDir = path.resolve(process.cwd(), 'dist');
  const isDev =
    process.env.npm_lifecycle_event === 'dev' ||
    process.env.NODE_ENV === 'development' ||
    process.env.DISABLE_HMR === 'true';
  const isProd = !isDev && fs.existsSync(path.join(distDir, 'index.html'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Indraprastha Hotel Restaurant OS running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
