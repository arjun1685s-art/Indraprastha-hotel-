import { db, getSetting } from '../db.ts';
import { isAllowedExternalUrl } from '../security.ts';

export interface BillingOrderItem {
  dish_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  special_instructions?: string;
}

export interface ExternalBillResult {
  bill_number: string;
  external_bill_id: string | null;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  cgst: number;
  sgst: number;
  total_amount: number;
  billing_provider: string;
  sync_status: 'synced' | 'pending_sync' | 'bridge_export' | 'sync_failed';
  invoice_url: string;
  message: string;
}

/**
 * Integrates with the restaurant's existing billing software via its configured
 * REST API or supported Bridge mode. Does not invent or override the external
 * billing software's tax engine when external API integration is active.
 */
export async function generateOrSyncBill(params: {
  orderId: number;
  orderNumber: string;
  tableNumber: string;
  items: BillingOrderItem[];
  subtotal: number;
  discountAmount: number;
  splitGroup?: string;
}): Promise<ExternalBillResult> {
  const providerName = getSetting('billing_provider_name', 'External Billing Software');
  const mode = getSetting('billing_integration_mode', 'rest_api');
  const baseUrl = getSetting('billing_api_base_url', '').trim();
  const apiKey = getSetting('billing_api_key', '').trim();
  const outletId = getSetting('billing_outlet_id', '').trim();

  const splitSuffix = params.splitGroup && params.splitGroup !== 'FULL' ? `-${params.splitGroup}` : '';
  const idempotencyKey = `INDRA-${params.orderNumber}${splitSuffix}`;

  // Check for existing bill to prevent duplicate bill generation
  const existing = db
    .prepare('SELECT * FROM bills WHERE order_id = ? AND split_group = ?')
    .get(params.orderId, params.splitGroup || 'FULL') as {
      bill_number: string;
      external_bill_id: string | null;
      subtotal: number;
      discount_amount: number;
      tax_amount: number;
      cgst: number;
      sgst: number;
      total_amount: number;
      billing_provider: string;
      sync_status: ExternalBillResult['sync_status'];
      invoice_url: string;
    } | undefined;

  if (existing) {
    return {
      bill_number: existing.bill_number,
      external_bill_id: existing.external_bill_id,
      subtotal: existing.subtotal,
      discount_amount: existing.discount_amount,
      tax_amount: existing.tax_amount,
      cgst: existing.cgst,
      sgst: existing.sgst,
      total_amount: existing.total_amount,
      billing_provider: existing.billing_provider,
      sync_status: existing.sync_status,
      invoice_url: existing.invoice_url || '',
      message: 'Existing synchronized bill retrieved (duplicate prevention active).',
    };
  }

  const netSubtotal = Math.max(0, Number((params.subtotal - params.discountAmount).toFixed(2)));

  // If external REST API is configured, call the billing software's API
  if (mode === 'rest_api' && baseUrl && apiKey) {
    const check = isAllowedExternalUrl(baseUrl);
    if (!check.valid) {
      return {
        bill_number: `PENDING-${params.orderNumber}${splitSuffix}`,
        external_bill_id: null,
        subtotal: params.subtotal,
        discount_amount: params.discountAmount,
        tax_amount: 0,
        cgst: 0,
        sgst: 0,
        total_amount: netSubtotal,
        billing_provider: providerName,
        sync_status: 'sync_failed',
        invoice_url: '',
        message: `Billing API URL rejected: ${check.reason}`,
      };
    }

    try {
      const endpoint = baseUrl.replace(/\/+$/, '') + '/bills';
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'X-Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          idempotency_key: idempotencyKey,
          outlet_id: outletId,
          restaurant_name: 'Indraprastha Hotel',
          order_number: params.orderNumber,
          table_number: params.tableNumber,
          split_group: params.splitGroup || 'FULL',
          items: params.items,
          subtotal: params.subtotal,
          discount_amount: params.discountAmount,
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (response.ok) {
        const data = (await response.json()) as {
          bill_number?: string;
          external_bill_id?: string;
          id?: string;
          tax_amount?: number;
          cgst?: number;
          sgst?: number;
          total_amount?: number;
          invoice_url?: string;
        };
        const taxAmount = Number(data.tax_amount ?? 0);
        const cgst = Number(data.cgst ?? Number((taxAmount / 2).toFixed(2)));
        const sgst = Number(data.sgst ?? Number((taxAmount / 2).toFixed(2)));
        const totalAmount = Number(data.total_amount ?? Number((netSubtotal + taxAmount).toFixed(2)));

        return {
          bill_number: data.bill_number || `EXT-${params.orderNumber}${splitSuffix}`,
          external_bill_id: data.external_bill_id || data.id || idempotencyKey,
          subtotal: params.subtotal,
          discount_amount: params.discountAmount,
          tax_amount: taxAmount,
          cgst,
          sgst,
          total_amount: totalAmount,
          billing_provider: providerName,
          sync_status: 'synced',
          invoice_url: data.invoice_url || '',
          message: `Bill synchronized with ${providerName}.`,
        };
      }

      return {
        bill_number: `PENDING-${params.orderNumber}${splitSuffix}`,
        external_bill_id: null,
        subtotal: params.subtotal,
        discount_amount: params.discountAmount,
        tax_amount: 0,
        cgst: 0,
        sgst: 0,
        total_amount: netSubtotal,
        billing_provider: providerName,
        sync_status: 'sync_failed',
        invoice_url: '',
        message: `${providerName} returned HTTP ${response.status}. Saved as pending sync to avoid tax mismatch.`,
      };
    } catch (err) {
      return {
        bill_number: `PENDING-${params.orderNumber}${splitSuffix}`,
        external_bill_id: null,
        subtotal: params.subtotal,
        discount_amount: params.discountAmount,
        tax_amount: 0,
        cgst: 0,
        sgst: 0,
        total_amount: netSubtotal,
        billing_provider: providerName,
        sync_status: 'sync_failed',
        invoice_url: '',
        message: `Could not reach ${providerName}: ${(err as Error).message}. Saved as pending sync.`,
      };
    }
  }

  // Desktop Bridge / Tally XML / Local Unconfigured mode:
  // Do NOT fabricate a conflicting tax calculation; preserve subtotal/discount
  // and mark for export/sync with the existing billing software.
  const todayCount = (db.prepare("SELECT COUNT(*) as c FROM bills WHERE date(created_at) = date('now')").get() as { c: number }).c + 1;
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const billNo = `BILL-${datePart}-${String(todayCount).padStart(3, '0')}${splitSuffix}`;

  return {
    bill_number: billNo,
    external_bill_id: null,
    subtotal: params.subtotal,
    discount_amount: params.discountAmount,
    tax_amount: 0,
    cgst: 0,
    sgst: 0,
    total_amount: netSubtotal,
    billing_provider: providerName,
    sync_status: mode === 'desktop_bridge' ? 'bridge_export' : 'pending_sync',
    invoice_url: '',
    message:
      mode === 'desktop_bridge'
        ? `Prepared for ${providerName} Desktop Bridge / Tally XML import (tax delegated to billing software).`
        : `${providerName} API credentials not yet configured. Draft bill queued for external tax & invoice sync.`,
  };
}

export async function syncPaymentToExternalBilling(params: {
  billNumber: string;
  externalBillId: string | null;
  paymentStatus: string;
  paymentMethod: string;
  amount: number;
}): Promise<{ synced: boolean; detail: string }> {
  const mode = getSetting('billing_integration_mode', 'rest_api');
  const baseUrl = getSetting('billing_api_base_url', '').trim();
  const apiKey = getSetting('billing_api_key', '').trim();
  const providerName = getSetting('billing_provider_name', 'External Billing Software');

  if (mode !== 'rest_api' || !baseUrl || !apiKey) {
    return { synced: false, detail: `${providerName} API not configured; payment recorded in POS.` };
  }

  const check = isAllowedExternalUrl(baseUrl);
  if (!check.valid) {
    return { synced: false, detail: check.reason || 'Invalid billing URL.' };
  }

  try {
    const endpoint = baseUrl.replace(/\/+$/, '') + '/payments';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        bill_number: params.billNumber,
        external_bill_id: params.externalBillId,
        payment_status: params.paymentStatus,
        payment_method: params.paymentMethod,
        amount: params.amount,
      }),
      signal: AbortSignal.timeout(6000),
    });

    if (response.ok) {
      return { synced: true, detail: `Payment status synced with ${providerName}.` };
    }
    return { synced: false, detail: `${providerName} responded with HTTP ${response.status}.` };
  } catch (err) {
    return { synced: false, detail: `Sync error: ${(err as Error).message}` };
  }
}

export function buildTallyXmlForBill(billId: number): string | null {
  const bill = db.prepare(`
    SELECT b.*, o.order_number, t.table_number
    FROM bills b
    JOIN orders o ON o.id = b.order_id
    JOIN tables t ON t.id = b.table_id
    WHERE b.id = ?
  `).get(billId) as Record<string, unknown> | undefined;

  if (!bill) return null;

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(bill.order_id as number) as Array<{
    dish_name: string;
    quantity: number;
    unit_price: number;
  }>;

  const escapeXml = (s: string) =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const lines = items
    .map(
      (item) => `
      <ALLINVENTORYENTRIES.LIST>
        <STOCKITEMNAME>${escapeXml(item.dish_name)}</STOCKITEMNAME>
        <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
        <RATE>${item.unit_price.toFixed(2)}/Nos</RATE>
        <AMOUNT>${(item.unit_price * item.quantity).toFixed(2)}</AMOUNT>
        <ACTUALQTY>${item.quantity} Nos</ACTUALQTY>
        <BILLEDQTY>${item.quantity} Nos</BILLEDQTY>
      </ALLINVENTORYENTRIES.LIST>`
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE>
          <VOUCHER VCHTYPE="Sales" ACTION="Create">
            <VOUCHERNUMBER>${escapeXml(String(bill.bill_number))}</VOUCHERNUMBER>
            <REFERENCE>${escapeXml(String(bill.order_number))}</REFERENCE>
            <NARRATION>Indraprastha Hotel - ${escapeXml(String(bill.table_number))}</NARRATION>
            <PARTYLEDGERNAME>Cash / Dine-In Customer</PARTYLEDGERNAME>
            ${lines}
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}
