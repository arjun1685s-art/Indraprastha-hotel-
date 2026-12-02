import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(BACKUPS_DIR)) fs.mkdirSync(BACKUPS_DIR, { recursive: true });

export const DB_PATH = path.join(DATA_DIR, 'indraprastha.db');
export { DATA_DIR, UPLOADS_DIR, BACKUPS_DIR };

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      permissions_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'waiter', 'kitchen', 'billing')),
      permissions_json TEXT DEFAULT '{}',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_number TEXT UNIQUE NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'vacant' CHECK(status IN ('vacant', 'occupied', 'billing')),
      assigned_waiter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      qr_token TEXT UNIQUE NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS menu_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS dishes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES menu_categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      original_price REAL NOT NULL,
      discount_price REAL,
      prep_time_mins INTEGER NOT NULL DEFAULT 15,
      is_available INTEGER NOT NULL DEFAULT 1,
      is_veg INTEGER NOT NULL DEFAULT 1,
      is_special INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT UNIQUE NOT NULL,
      table_id INTEGER NOT NULL REFERENCES tables(id),
      waiter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      source TEXT NOT NULL DEFAULT 'qr' CHECK(source IN ('qr', 'waiter', 'pos')),
      status TEXT NOT NULL DEFAULT 'New Order' CHECK(status IN ('New Order', 'Accepted', 'Preparing', 'Ready', 'Served', 'Completed', 'Cancelled')),
      cancel_reason TEXT,
      special_instructions TEXT DEFAULT '',
      customer_phone TEXT DEFAULT '',
      subtotal REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'Unpaid' CHECK(payment_status IN ('Unpaid', 'Partially Paid', 'Paid', 'Refunded')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS kots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kot_number TEXT UNIQUE NOT NULL,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      table_id INTEGER NOT NULL REFERENCES tables(id),
      waiter_name TEXT NOT NULL DEFAULT 'Self-Order',
      status TEXT NOT NULL DEFAULT 'New Order' CHECK(status IN ('New Order', 'Accepted', 'Preparing', 'Ready', 'Completed', 'Cancelled')),
      acknowledged_at TEXT,
      acknowledged_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      dish_id INTEGER NOT NULL REFERENCES dishes(id),
      dish_name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      special_instructions TEXT DEFAULT '',
      kot_id INTEGER REFERENCES kots(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS service_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_id INTEGER NOT NULL REFERENCES tables(id),
      request_type TEXT NOT NULL,
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Acknowledged', 'Completed')),
      acknowledged_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_number TEXT UNIQUE NOT NULL,
      external_bill_id TEXT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      table_id INTEGER NOT NULL REFERENCES tables(id),
      subtotal REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      cgst REAL NOT NULL DEFAULT 0,
      sgst REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      billing_provider TEXT NOT NULL DEFAULT 'External Billing Software',
      sync_status TEXT NOT NULL DEFAULT 'pending_sync' CHECK(sync_status IN ('synced', 'pending_sync', 'bridge_export', 'sync_failed')),
      invoice_url TEXT DEFAULT '',
      split_group TEXT DEFAULT 'FULL',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_id INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      amount REAL NOT NULL,
      method TEXT NOT NULL CHECK(method IN ('Cash', 'UPI', 'Card', 'Other')),
      reference TEXT DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('Paid', 'Partially Paid', 'Refunded')),
      processed_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      target_role TEXT NOT NULL,
      table_number TEXT NOT NULL,
      entity_id INTEGER,
      message TEXT NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      acknowledged_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whatsapp_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_phone TEXT NOT NULL,
      message_type TEXT NOT NULL CHECK(message_type IN ('order', 'bill')),
      order_id INTEGER,
      bill_id INTEGER,
      payload_preview TEXT NOT NULL,
      delivery_status TEXT NOT NULL CHECK(delivery_status IN ('sent', 'failed', 'not_configured')),
      provider_message_id TEXT,
      error_detail TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS integration_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      username TEXT NOT NULL,
      role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  seedInitialData();
  ensureDishImagesPopulated();
}

function seedInitialData() {
  const roleCount = (db.prepare('SELECT COUNT(*) as c FROM roles').get() as { c: number }).c;
  if (roleCount === 0) {
    const insertRole = db.prepare('INSERT INTO roles (name, permissions_json) VALUES (?, ?)');
    insertRole.run('admin', JSON.stringify(['menu:write', 'staff:write', 'tables:write', 'orders:cancel', 'pos:full', 'pos:split', 'pos:discount', 'reports:read', 'settings:write', 'backups:create']));
    insertRole.run('waiter', JSON.stringify(['tables:read', 'orders:create', 'orders:append', 'service:update', 'bill:request']));
    insertRole.run('kitchen', JSON.stringify(['kots:read', 'kots:update', 'alerts:ack']));
    insertRole.run('billing', JSON.stringify(['pos:full', 'pos:split', 'pos:discount', 'payments:process', 'bills:print']));
  }

  const categoryCount = (db.prepare('SELECT COUNT(*) as c FROM menu_categories').get() as { c: number }).c;
  if (categoryCount === 0) {
    const categories = [
      'South Indian',
      'North Indian',
      'Chinese',
      'Snacks',
      'Beverages',
      'Desserts',
      'Meals and Thalis',
      'Special Items',
    ];
    const insertCat = db.prepare('INSERT INTO menu_categories (name, sort_order) VALUES (?, ?)');
    categories.forEach((name, idx) => insertCat.run(name, idx + 1));

    const getCatId = (name: string) =>
      (db.prepare('SELECT id FROM menu_categories WHERE name = ?').get(name) as { id: number }).id;

    const IMG_THALI = '/src/assets/images/hero_indraprastha_thali_1796213088390.jpg';
    const IMG_DOSA = '/src/assets/images/dish_masala_dosa_1796213087696.jpg';
    const IMG_IDLI = '/src/assets/images/dish_idli_vada_1796217585150.jpg';
    const IMG_PANEER = '/src/assets/images/dish_paneer_tikka_masala_1796213088680.jpg';
    const IMG_DAL_NAAN = '/src/assets/images/dish_dal_naan_1796217585082.jpg';
    const IMG_BIRYANI = '/src/assets/images/dish_veg_biryani_1796217585898.jpg';
    const IMG_NOODLES = '/src/assets/images/dish_veg_hakka_noodles_1796213089672.jpg';
    const IMG_CHILLI = '/src/assets/images/dish_chilli_paneer_1796217604965.jpg';
    const IMG_SAMOSA = '/src/assets/images/dish_samosa_chaat_1796213089306.jpg';
    const IMG_COFFEE = '/src/assets/images/dish_filter_coffee_1796217584496.jpg';
    const IMG_SHIKANJI = '/src/assets/images/dish_mint_shikanji_1796217585909.jpg';
    const IMG_DESSERT = '/src/assets/images/dish_gulab_jamun_lassi_1796213089617.jpg';
    const IMG_HALWA = '/src/assets/images/dish_moong_halwa_1796217586592.jpg';
    const IMG_BANANA = '/src/assets/images/dish_banana_bhojanam_1796217605818.jpg';

    const dishes = [
      // South Indian
      {
        category: 'South Indian',
        name: 'Mysore Ghee Roast Masala Dosa',
        description: 'Crisp fermented rice-lentil crepe brushed with pure A2 cow ghee, fiery red garlic chutney, and spiced potato masala. Served with sambar and dual chutneys.',
        image_url: IMG_DOSA,
        original_price: 210,
        discount_price: 185,
        prep_time_mins: 12,
        is_special: 1,
      },
      {
        category: 'South Indian',
        name: 'Kanchipuram Idli Vada Platter',
        description: 'Steamed fluffy rice cakes paired with crisp medu vada, aromatic drumstick sambar, and fresh coconut chutney.',
        image_url: IMG_IDLI,
        original_price: 150,
        discount_price: null,
        prep_time_mins: 10,
        is_special: 0,
      },
      {
        category: 'South Indian',
        name: 'Rava Onion Podi Uttapam',
        description: 'Golden semolina pancake studded with caramelized onions, curry leaves, green chillies, and house-roasted gun powder.',
        image_url: IMG_DOSA,
        original_price: 175,
        discount_price: null,
        prep_time_mins: 14,
        is_special: 0,
      },
      // North Indian
      {
        category: 'North Indian',
        name: 'Indraprastha Paneer Tikka Masala',
        description: 'Char-grilled malai paneer cubes simmered in velvety smoked tomato-cashew gravy, finished with kasuri methi and ginger juliennes.',
        image_url: IMG_PANEER,
        original_price: 340,
        discount_price: 310,
        prep_time_mins: 18,
        is_special: 1,
      },
      {
        category: 'North Indian',
        name: '24-Hour Slow-Simmered Dal Makhani',
        description: 'Whole black urad lentils slow-cooked overnight with white butter, fresh cream, and roasted cumin tempering.',
        image_url: IMG_DAL_NAAN,
        original_price: 280,
        discount_price: null,
        prep_time_mins: 15,
        is_special: 0,
      },
      {
        category: 'North Indian',
        name: 'Tandoori Butter Garlic Naan Basket',
        description: 'Assortment of blistered tandoori garlic naan, lachha paratha, and crisp missi roti brushed with cultured butter.',
        image_url: IMG_DAL_NAAN,
        original_price: 165,
        discount_price: null,
        prep_time_mins: 10,
        is_special: 0,
      },
      {
        category: 'North Indian',
        name: 'Subz Dum Handi Biryani',
        description: 'Aged basmati rice layered with seasonal vegetables, saffron milk, caramelized onions, and whole garam masala, served with burhani raita.',
        image_url: IMG_BIRYANI,
        original_price: 320,
        discount_price: 290,
        prep_time_mins: 20,
        is_special: 0,
      },
      // Chinese
      {
        category: 'Chinese',
        name: 'Wok-Tossed Veg Hakka Noodles',
        description: 'High-flame tossed artisan noodles with julienned bell peppers, bok choy, cabbage, spring onions, and roasted sesame soy.',
        image_url: IMG_NOODLES,
        original_price: 240,
        discount_price: null,
        prep_time_mins: 14,
        is_special: 0,
      },
      {
        category: 'Chinese',
        name: 'Crispy Veg Manchurian Gravy',
        description: 'Golden vegetable dumplings tossed in a rich ginger-garlic, coriander stem, and dark soy reduction.',
        image_url: IMG_CHILLI,
        original_price: 260,
        discount_price: 235,
        prep_time_mins: 16,
        is_special: 1,
      },
      {
        category: 'Chinese',
        name: 'Chilli Paneer Dry (Indo-Chinese)',
        description: 'Crisp cottage cheese tossed with crunchy capsicum, red chillies, scallions, and tangy black bean glaze.',
        image_url: IMG_CHILLI,
        original_price: 295,
        discount_price: null,
        prep_time_mins: 15,
        is_special: 0,
      },
      // Snacks
      {
        category: 'Snacks',
        name: 'Old Delhi Punjabi Samosa Trio',
        description: 'Flaky ajwain-crusted pastry stuffed with spiced potatoes and green peas, served with mint-coriander and sweet tamarind chutneys.',
        image_url: IMG_SAMOSA,
        original_price: 120,
        discount_price: 99,
        prep_time_mins: 8,
        is_special: 0,
      },
      {
        category: 'Snacks',
        name: 'Banarasi Aloo Tikki Chaat',
        description: 'Crisp potato medallions topped with whipped sweetened curd, pomegranate pearls, sev, and roasted cumin chutney.',
        image_url: IMG_SAMOSA,
        original_price: 155,
        discount_price: null,
        prep_time_mins: 10,
        is_special: 0,
      },
      {
        category: 'Snacks',
        name: 'Hara Bhara Paneer Kebab',
        description: 'Pan-seared spinach, green pea, and cottage cheese patties studded with roasted cashew nuts.',
        image_url: IMG_SAMOSA,
        original_price: 230,
        discount_price: null,
        prep_time_mins: 14,
        is_special: 0,
      },
      // Beverages
      {
        category: 'Beverages',
        name: 'Kesar Badam Mango Lassi',
        description: 'Chilled hand-churned probiotic yogurt blended with Alphonso mango pulp, Kashmir saffron strands, and crushed pistachios.',
        image_url: IMG_DESSERT,
        original_price: 145,
        discount_price: 125,
        prep_time_mins: 6,
        is_special: 1,
      },
      {
        category: 'Beverages',
        name: 'Kumbakonam Degree Filter Coffee',
        description: 'Freshly brewed Chikmagalur dark roast decoction frothed with farm-fresh A2 milk in traditional brass davara tumbler.',
        image_url: IMG_COFFEE,
        original_price: 85,
        discount_price: null,
        prep_time_mins: 5,
        is_special: 0,
      },
      {
        category: 'Beverages',
        name: 'Adrak Elaichi Masala Chai',
        description: 'Assam CTC tea simmered with crushed ginger root, green cardamom pods, and whole milk.',
        image_url: IMG_COFFEE,
        original_price: 70,
        discount_price: null,
        prep_time_mins: 6,
        is_special: 0,
      },
      {
        category: 'Beverages',
        name: 'Mint Pudina Nimbu Shikanji',
        description: 'Sparkling fresh lime cooler muddled with garden mint, roasted jeera, and Himalayan black salt.',
        image_url: IMG_SHIKANJI,
        original_price: 95,
        discount_price: null,
        prep_time_mins: 5,
        is_special: 0,
      },
      // Desserts
      {
        category: 'Desserts',
        name: 'Saffron Pistachio Gulab Jamun',
        description: 'Melt-in-the-mouth khoya dumplings gently poached in warm rose-cardamom and saffron syrup, garnished with green pistachios.',
        image_url: IMG_DESSERT,
        original_price: 135,
        discount_price: 115,
        prep_time_mins: 8,
        is_special: 0,
      },
      {
        category: 'Desserts',
        name: 'Shahi Malai Rasmalai',
        description: 'Delicate cottage cheese medallions soaked in chilled saffron-infused thickened milk with slivered almonds.',
        image_url: IMG_HALWA,
        original_price: 160,
        discount_price: null,
        prep_time_mins: 6,
        is_special: 0,
      },
      {
        category: 'Desserts',
        name: 'Warm Moong Dal Halwa',
        description: 'Slow-roasted yellow lentils cooked in pure desi ghee, khoya, cardamom, and toasted dry fruits.',
        image_url: IMG_HALWA,
        original_price: 185,
        discount_price: null,
        prep_time_mins: 12,
        is_special: 0,
      },
      // Meals and Thalis
      {
        category: 'Meals and Thalis',
        name: 'Indraprastha Royal Maharaja Thali',
        description: 'Grand 14-item pure vegetarian feast on hammered brass: Paneer Tikka Masala, Dal Makhani, Seasonal Sabzi, Kadhi Pakoda, Jeera Pulao, 3 Assorted Breads, Papad, Raita, Chutneys, Gulab Jamun, and Kesar Lassi.',
        image_url: IMG_THALI,
        original_price: 540,
        discount_price: 490,
        prep_time_mins: 20,
        is_special: 1,
      },
      {
        category: 'Meals and Thalis',
        name: 'Dakshin Banana Leaf Bhojanam',
        description: 'Traditional South Indian meal served on fresh banana leaf with steamed ponni rice, sambar, rasam, kootu, poriyal, avial, appalam, curd, and payasam.',
        image_url: IMG_BANANA,
        original_price: 380,
        discount_price: null,
        prep_time_mins: 18,
        is_special: 0,
      },
      {
        category: 'Meals and Thalis',
        name: 'Executive Corporate Veg Lunch Thali',
        description: 'Balanced weekday meal with Dal Tadka, Paneer Curry, Dry Vegetable, 2 Butter Rotis, Steamed Rice, Salad, and Sweet.',
        image_url: IMG_THALI,
        original_price: 295,
        discount_price: 265,
        prep_time_mins: 15,
        is_special: 0,
      },
      // Special Items
      {
        category: 'Special Items',
        name: 'Chef’s Truffle Malai Kofta Gold',
        description: 'Silky saffron-paneer dumplings filled with spiced figs and cashews in rich white cashew-cardamom gravy.',
        image_url: IMG_PANEER,
        original_price: 390,
        discount_price: 350,
        prep_time_mins: 20,
        is_special: 1,
      },
      {
        category: 'Special Items',
        name: 'Jain No-Onion No-Garlic Special Platter',
        description: 'Pure sattvik preparation featuring Raw Banana Kofta, Moong Dal Tadka, Jeera Rice, and Phulkas prepared strictly in dedicated utensils.',
        image_url: IMG_BANANA,
        original_price: 360,
        discount_price: null,
        prep_time_mins: 18,
        is_special: 1,
      },
    ];

    const insertDish = db.prepare(`
      INSERT INTO dishes (category_id, name, description, image_url, original_price, discount_price, prep_time_mins, is_available, is_veg, is_special)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
    `);

    for (const d of dishes) {
      insertDish.run(
        getCatId(d.category),
        d.name,
        d.description,
        d.image_url,
        d.original_price,
        d.discount_price,
        d.prep_time_mins,
        d.is_special
      );
    }
  }

  const tableCount = (db.prepare('SELECT COUNT(*) as c FROM tables').get() as { c: number }).c;
  if (tableCount === 0) {
    const insertTable = db.prepare('INSERT INTO tables (table_number, capacity, status, qr_token) VALUES (?, ?, ?, ?)');
    for (let i = 1; i <= 10; i++) {
      const label = `Table ${String(i).padStart(2, '0')}`;
      const capacity = i <= 4 ? 2 : i <= 8 ? 4 : 6;
      const qrToken = `INDRA-T${String(i).padStart(2, '0')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      insertTable.run(label, capacity, 'vacant', qrToken);
    }
  }

  const defaultSettings: Record<string, string> = {
    restaurant_name: 'Indraprastha Hotel',
    restaurant_tagline: 'Pure Vegetarian Hotel · 100% Vegetarian Kitchen',
    restaurant_gstin: '',
    restaurant_address: 'Heritage Dining Hall, Pure Vegetarian Hospitality',
    restaurant_upi_id: '',
    qr_ordering_enabled: 'true',
    siren_enabled: 'true',
    siren_sound_style: 'classic_siren',
    siren_repeat_seconds: '12',
    billing_provider_name: 'External Billing Software',
    billing_integration_mode: 'rest_api',
    billing_api_base_url: '',
    billing_api_key: '',
    billing_outlet_id: '',
    billing_tax_mode: 'delegate_to_external',
    whatsapp_enabled: 'false',
    whatsapp_phone_number_id: '',
    whatsapp_business_account_id: '',
    whatsapp_access_token: '',
    whatsapp_restaurant_number: '',
    whatsapp_notify_orders: 'true',
    whatsapp_notify_bills: 'true',
  };

  const insertSetting = db.prepare('INSERT OR IGNORE INTO integration_settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
  }
}

function ensureDishImagesPopulated() {
  const imageByDishName: Record<string, string> = {
    'Kanchipuram Idli Vada Platter': '/src/assets/images/dish_idli_vada_1796217585150.jpg',
    '24-Hour Slow-Simmered Dal Makhani': '/src/assets/images/dish_dal_naan_1796217585082.jpg',
    'Tandoori Butter Garlic Naan Basket': '/src/assets/images/dish_dal_naan_1796217585082.jpg',
    'Subz Dum Handi Biryani': '/src/assets/images/dish_veg_biryani_1796217585898.jpg',
    'Crispy Veg Manchurian Gravy': '/src/assets/images/dish_chilli_paneer_1796217604965.jpg',
    'Chilli Paneer Dry (Indo-Chinese)': '/src/assets/images/dish_chilli_paneer_1796217604965.jpg',
    'Kumbakonam Degree Filter Coffee': '/src/assets/images/dish_filter_coffee_1796217584496.jpg',
    'Adrak Elaichi Masala Chai': '/src/assets/images/dish_filter_coffee_1796217584496.jpg',
    'Mint Pudina Nimbu Shikanji': '/src/assets/images/dish_mint_shikanji_1796217585909.jpg',
    'Shahi Malai Rasmalai': '/src/assets/images/dish_moong_halwa_1796217586592.jpg',
    'Warm Moong Dal Halwa': '/src/assets/images/dish_moong_halwa_1796217586592.jpg',
    'Dakshin Banana Leaf Bhojanam': '/src/assets/images/dish_banana_bhojanam_1796217605818.jpg',
    'Jain No-Onion No-Garlic Special Platter': '/src/assets/images/dish_banana_bhojanam_1796217605818.jpg',
  };
  const stmt = db.prepare(`
    UPDATE dishes
    SET image_url = ?
    WHERE name = ?
      AND (image_url = '' OR image_url IN (
        '/src/assets/images/hero_indraprastha_thali_1796213088390.jpg',
        '/src/assets/images/dish_masala_dosa_1796213087696.jpg',
        '/src/assets/images/dish_paneer_tikka_masala_1796213088680.jpg',
        '/src/assets/images/dish_veg_hakka_noodles_1796213089672.jpg',
        '/src/assets/images/dish_gulab_jamun_lassi_1796213089617.jpg'
      ))
  `);
  for (const [name, img] of Object.entries(imageByDishName)) {
    stmt.run(img, name);
  }
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM integration_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string) {
  db.prepare(`
    INSERT INTO integration_settings (key, value, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `).run(key, value);
}

export function generateOrderNumber(): string {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const count = (db.prepare("SELECT COUNT(*) as c FROM orders WHERE date(created_at) = date('now')").get() as { c: number }).c + 1;
  return `ORD-${datePart}-${String(count).padStart(3, '0')}`;
}

export function generateKotNumber(): string {
  const count = (db.prepare("SELECT COUNT(*) as c FROM kots WHERE date(created_at) = date('now')").get() as { c: number }).c + 1;
  return `KOT-${String(count).padStart(4, '0')}`;
}
