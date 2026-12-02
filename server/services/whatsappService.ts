import { db, getSetting } from '../db.ts';

function normalizePhone(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return '';
  return digits.length === 10 ? `91${digits}` : digits;
}

async function dispatchWhatsAppText(
  recipientRaw: string,
  messageBody: string,
  messageType: 'order' | 'bill',
  orderId: number | null,
  billId: number | null
) {
  const recipient = normalizePhone(recipientRaw);
  if (!recipient) return;

  const enabled = getSetting('whatsapp_enabled', 'false') === 'true';
  const phoneNumberId = getSetting('whatsapp_phone_number_id', '').trim();
  const accessToken = getSetting('whatsapp_access_token', '').trim();

  if (!enabled || !phoneNumberId || !accessToken) {
    db.prepare(`
      INSERT INTO whatsapp_logs (recipient_phone, message_type, order_id, bill_id, payload_preview, delivery_status, error_detail)
      VALUES (?, ?, ?, ?, ?, 'not_configured', ?)
    `).run(
      recipient,
      messageType,
      orderId,
      billId,
      messageBody,
      'WhatsApp Business Cloud API credentials are not configured or disabled in Admin Settings.'
    );
    return;
  }

  try {
    const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'text',
        text: { preview_url: false, body: messageBody },
      }),
      signal: AbortSignal.timeout(8000),
    });

    const data = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id: string }>;
      error?: { message?: string };
    };

    if (response.ok && data.messages?.[0]?.id) {
      db.prepare(`
        INSERT INTO whatsapp_logs (recipient_phone, message_type, order_id, bill_id, payload_preview, delivery_status, provider_message_id)
        VALUES (?, ?, ?, ?, ?, 'sent', ?)
      `).run(recipient, messageType, orderId, billId, messageBody, data.messages[0].id);
    } else {
      const detail =
        response.status === 404
          ? 'Meta Graph API HTTP 404: Verify your numeric Meta Phone Number ID in Admin Settings (do not enter your mobile number here).'
          : data.error?.message || `Meta Graph API HTTP ${response.status}`;
      db.prepare(`
        INSERT INTO whatsapp_logs (recipient_phone, message_type, order_id, bill_id, payload_preview, delivery_status, error_detail)
        VALUES (?, ?, ?, ?, ?, 'failed', ?)
      `).run(recipient, messageType, orderId, billId, messageBody, detail);
    }
  } catch (err) {
    db.prepare(`
      INSERT INTO whatsapp_logs (recipient_phone, message_type, order_id, bill_id, payload_preview, delivery_status, error_detail)
      VALUES (?, ?, ?, ?, ?, 'failed', ?)
    `).run(recipient, messageType, orderId, billId, messageBody, (err as Error).message);
  }
}

export async function sendOrderWhatsAppNotification(orderId: number) {
  if (getSetting('whatsapp_notify_orders', 'true') !== 'true') return;
  const restaurantNumber = getSetting('whatsapp_restaurant_number', '').trim();
  if (!restaurantNumber) return;

  const order = db.prepare(`
    SELECT o.*, t.table_number
    FROM orders o
    JOIN tables t ON t.id = o.table_id
    WHERE o.id = ?
  `).get(orderId) as {
    id: number;
    order_number: string;
    table_number: string;
    total_amount: number;
    status: string;
    created_at: string;
    special_instructions: string;
  } | undefined;

  if (!order) return;

  const items = db.prepare('SELECT dish_name, quantity, unit_price FROM order_items WHERE order_id = ?').all(orderId) as Array<{
    dish_name: string;
    quantity: number;
    unit_price: number;
  }>;

  const itemLines = items
    .map((i) => `• ${i.quantity}x ${i.dish_name} — ₹${(i.unit_price * i.quantity).toFixed(2)}`)
    .join('\n');

  const message = [
    `*Indraprastha Hotel — Pure Vegetarian*`,
    `New Table Order Alert`,
    `Order #: ${order.order_number}`,
    `Table: ${order.table_number}`,
    `Date & Time: ${order.created_at}`,
    `Status: ${order.status}`,
    ``,
    `*Ordered Dishes:*`,
    itemLines,
    order.special_instructions ? `\nNote: ${order.special_instructions}` : '',
    ``,
    `*Total Amount: ₹${order.total_amount.toFixed(2)}*`,
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  await dispatchWhatsAppText(restaurantNumber, message, 'order', order.id, null);
}

export async function sendBillWhatsAppNotification(billId: number, paymentMethod: string, paymentStatus: string) {
  if (getSetting('whatsapp_notify_bills', 'true') !== 'true') return;

  const bill = db.prepare(`
    SELECT b.*, o.order_number, o.customer_phone, t.table_number
    FROM bills b
    JOIN orders o ON o.id = b.order_id
    JOIN tables t ON t.id = b.table_id
    WHERE b.id = ?
  `).get(billId) as {
    id: number;
    bill_number: string;
    order_id: number;
    order_number: string;
    table_number: string;
    customer_phone: string;
    subtotal: number;
    discount_amount: number;
    tax_amount: number;
    cgst: number;
    sgst: number;
    total_amount: number;
    invoice_url: string;
  } | undefined;

  if (!bill) return;

  const items = db.prepare('SELECT dish_name, quantity, unit_price FROM order_items WHERE order_id = ?').all(bill.order_id) as Array<{
    dish_name: string;
    quantity: number;
    unit_price: number;
  }>;

  const itemLines = items
    .map((i) => `• ${i.quantity}x ${i.dish_name} — ₹${(i.unit_price * i.quantity).toFixed(2)}`)
    .join('\n');

  const message = [
    `*Indraprastha Hotel — Pure Vegetarian*`,
    `Official Bill / Invoice`,
    `Bill #: ${bill.bill_number}`,
    `Table: ${bill.table_number}`,
    ``,
    `*Itemized Bill:*`,
    itemLines,
    ``,
    `Subtotal: ₹${bill.subtotal.toFixed(2)}`,
    bill.discount_amount > 0 ? `Discount: -₹${bill.discount_amount.toFixed(2)}` : null,
    `Tax / GST: ₹${bill.tax_amount.toFixed(2)}${bill.cgst > 0 ? ` (CGST ₹${bill.cgst.toFixed(2)} + SGST ₹${bill.sgst.toFixed(2)})` : ''}`,
    `*Total Amount: ₹${bill.total_amount.toFixed(2)}*`,
    `Payment Method: ${paymentMethod}`,
    `Payment Status: ${paymentStatus}`,
    bill.invoice_url ? `Invoice Link: ${bill.invoice_url}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const restaurantNumber = getSetting('whatsapp_restaurant_number', '').trim();
  if (restaurantNumber) {
    await dispatchWhatsAppText(restaurantNumber, message, 'bill', bill.order_id, bill.id);
  }
  if (bill.customer_phone && bill.customer_phone.trim()) {
    await dispatchWhatsAppText(bill.customer_phone.trim(), message, 'bill', bill.order_id, bill.id);
  }
}
