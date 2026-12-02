import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  Download,
  FileSpreadsheet,
  GitMerge,
  MessageCircle,
  Plus,
  Printer,
  Receipt,
  Search,
  Split,
  X,
} from 'lucide-react';
import type { AuthUser, BillRecord, Dish, OrderRecord, RestaurantTable } from '../types.ts';
import { apiDownloadBlob, apiFetch, buildWhatsAppUrl, formatINR } from '../utils/api.ts';
import { IndraprasthaLogo, PureVegIcon } from './BrandMark.tsx';

interface PosDashboardProps {
  token: string;
  user: AuthUser;
  refreshSignal: number;
}

export function PosDashboard({ token, user, refreshSignal }: PosDashboardProps) {
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [bills, setBills] = useState<BillRecord[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [billingConfig, setBillingConfig] = useState<{
    providerName: string;
    integrationMode: string;
    hasApiConfigured: boolean;
    taxMode: string;
  } | null>(null);

  const [selectedTableId, setSelectedTableId] = useState<number | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [dishSearch, setDishSearch] = useState('');
  const [newOrderItems, setNewOrderItems] = useState<Record<number, number>>({});
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [discountInput, setDiscountInput] = useState('0');
  const [splitParts, setSplitParts] = useState(1);
  const [mergeSelectedIds, setMergeSelectedIds] = useState<number[]>([]);

  const [paymentModalBill, setPaymentModalBill] = useState<BillRecord | null>(null);
  const [payMethod, setPayMethod] = useState<'Cash' | 'UPI' | 'Card' | 'Other'>('UPI');
  const [payAmount, setPayAmount] = useState('');
  const [payStatus, setPayStatus] = useState<'Paid' | 'Partially Paid' | 'Refunded'>('Paid');
  const [payRef, setPayRef] = useState('');

  const [printBill, setPrintBill] = useState<{ bill: BillRecord; order?: OrderRecord } | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const canDiscount = user.role === 'admin' || user.permissions.includes('pos:discount');
  const canSplitMerge = user.role === 'admin' || user.permissions.includes('pos:split');

  const loadPos = useCallback(async () => {
    try {
      const [pos, pub] = await Promise.all([
        apiFetch<{
          tables: RestaurantTable[];
          orders: OrderRecord[];
          bills: BillRecord[];
          billingConfig: {
            providerName: string;
            integrationMode: string;
            hasApiConfigured: boolean;
            taxMode: string;
          };
        }>('/api/pos/overview', {}, token),
        apiFetch<{ dishes: Dish[] }>('/api/public/bootstrap'),
      ]);
      setTables(pos.tables);
      setOrders(pos.orders);
      setBills(pos.bills);
      setBillingConfig(pos.billingConfig);
      setDishes(pub.dishes.filter((d) => d.is_available === 1));
      setSelectedTableId((prev) => prev || pos.tables[0]?.id || null);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadPos();
  }, [loadPos, refreshSignal]);

  const tableOrders = useMemo(
    () => orders.filter((o) => (selectedTableId ? o.table_id === selectedTableId : true)),
    [orders, selectedTableId]
  );

  const activeOrder = useMemo(() => {
    if (selectedOrderId) {
      const found = orders.find((o) => o.id === selectedOrderId);
      if (found) return found;
    }
    return tableOrders.find((o) => o.payment_status !== 'Paid') || tableOrders[0] || null;
  }, [orders, tableOrders, selectedOrderId]);

  useEffect(() => {
    if (activeOrder) {
      setDiscountInput(String(activeOrder.discount_amount || 0));
      setCustomerPhone(activeOrder.customer_phone || '');
    }
  }, [activeOrder?.id]);

  const filteredDishes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    return dishes.filter((d) => !q || d.name.toLowerCase().includes(q) || d.category_name.toLowerCase().includes(q));
  }, [dishes, dishSearch]);

  const handleCreatePosOrder = async () => {
    if (!selectedTableId) return;
    const items = Object.entries(newOrderItems)
      .filter(([, q]) => q > 0)
      .map(([dishId, quantity]) => ({ dish_id: Number(dishId), quantity }));
    if (items.length === 0) return;

    try {
      if (activeOrder && activeOrder.table_id === selectedTableId && activeOrder.payment_status === 'Unpaid') {
        const res = await apiFetch<{ order: OrderRecord; kotNumber: string }>(
          `/api/waiter/orders/${activeOrder.id}/add-items`,
          {
            method: 'POST',
            body: JSON.stringify({ items, special_instructions: specialInstructions }),
          },
          token
        );
        setNotice({ type: 'ok', text: `Added items to ${res.order.order_number} & generated ${res.kotNumber}.` });
      } else {
        const res = await apiFetch<{ order: OrderRecord; kotNumber: string }>(
          '/api/pos/orders',
          {
            method: 'POST',
            body: JSON.stringify({
              table_id: selectedTableId,
              items,
              special_instructions: specialInstructions,
              customer_phone: customerPhone,
            }),
          },
          token
        );
        setSelectedOrderId(res.order.id);
        setNotice({ type: 'ok', text: `Created POS Order ${res.order.order_number} (${res.kotNumber}).` });
      }
      setNewOrderItems({});
      setSpecialInstructions('');
      await loadPos();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleUpdateOrderItemQty = async (itemId: number, quantity: number) => {
    if (!activeOrder) return;
    try {
      await apiFetch(
        `/api/pos/orders/${activeOrder.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ item_updates: [{ id: itemId, quantity }] }),
        },
        token
      );
      await loadPos();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleApplyDiscount = async () => {
    if (!activeOrder) return;
    try {
      await apiFetch(
        `/api/pos/orders/${activeOrder.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ discount_amount: Number(discountInput || 0) }),
        },
        token
      );
      setNotice({ type: 'ok', text: 'Discount updated on order.' });
      await loadPos();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleGenerateBill = async () => {
    if (!activeOrder) return;
    try {
      const res = await apiFetch<{ bills: BillRecord[] }>(
        '/api/pos/bills/generate',
        {
          method: 'POST',
          body: JSON.stringify({
            order_id: activeOrder.id,
            split_parts: splitParts,
            customer_phone: customerPhone,
          }),
        },
        token
      );
      const firstMsg = res.bills[0]?.syncMessage || 'Bill generated.';
      setNotice({ type: 'ok', text: firstMsg });
      await loadPos();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleMergeOrders = async () => {
    if (mergeSelectedIds.length < 2) return;
    try {
      const res = await apiFetch<{ order: OrderRecord }>(
        '/api/pos/bills/merge',
        { method: 'POST', body: JSON.stringify({ order_ids: mergeSelectedIds }) },
        token
      );
      setMergeSelectedIds([]);
      setSelectedOrderId(res.order.id);
      setNotice({ type: 'ok', text: `Merged selected orders into ${res.order.order_number}.` });
      await loadPos();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleProcessPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModalBill) return;
    try {
      const res = await apiFetch<{ externalSync: { detail: string } }>(
        '/api/pos/payments',
        {
          method: 'POST',
          body: JSON.stringify({
            bill_id: paymentModalBill.id,
            amount: Number(payAmount),
            method: payMethod,
            reference: payRef,
            status: payStatus,
          }),
        },
        token
      );
      setNotice({ type: 'ok', text: `Payment recorded (${payStatus} via ${payMethod}). ${res.externalSync.detail}` });
      setPaymentModalBill(null);
      setPayRef('');
      await loadPos();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleCloseTable = async (tableId: number) => {
    try {
      await apiFetch(`/api/pos/tables/${tableId}/close`, { method: 'POST' }, token);
      setNotice({ type: 'ok', text: 'Table settled and marked vacant.' });
      await loadPos();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  if (loading) {
    return <div className="p-8 text-sm text-stone-500">Loading Restaurant POS System...</div>;
  }

  return (
    <div className="space-y-6">
      {/* External Billing Integration Status Strip */}
      <div className="bg-white border border-stone-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-stone-500">Connected Billing Software</p>
          <p className="text-sm font-semibold text-emerald-950">
            {billingConfig?.providerName || 'External Billing Software'} ·{' '}
            <span className="font-normal text-stone-600">
              {billingConfig?.hasApiConfigured
                ? 'Live REST API Sync Active (GST/Taxes delegated to external software)'
                : billingConfig?.integrationMode === 'desktop_bridge'
                ? 'Desktop Bridge / Tally XML Export Mode'
                : 'Draft Sync Mode (Configure API in Admin Settings)'}
            </span>
          </p>
        </div>
        <span className="text-xs font-mono text-stone-600">
          Cashier: <strong className="text-stone-900">{user.full_name}</strong>
        </span>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between text-sm font-medium ${
            notice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main 3-Column POS Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Table Selector & Dish Quick-Add */}
        <div className="xl:col-span-5 space-y-6">
          <div className="bg-white border border-stone-200 rounded-2xl p-5 space-y-4">
            <h3 className="text-base font-display font-bold text-emerald-950">1. Select Table</h3>
            <div className="grid grid-cols-2 sm:grid-cols-5 xl:grid-cols-2 gap-2">
              {tables.map((t) => {
                const isSelected = selectedTableId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSelectedTableId(t.id);
                      setSelectedOrderId(null);
                    }}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      isSelected
                        ? 'border-emerald-900 bg-emerald-900 text-white'
                        : t.status === 'billing'
                        ? 'border-amber-400 bg-amber-50 text-stone-900'
                        : t.status === 'occupied'
                        ? 'border-emerald-300 bg-emerald-50/60 text-stone-900'
                        : 'border-stone-200 bg-white hover:bg-stone-50 text-stone-800'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold">{t.table_number}</span>
                      <span className="text-[10px] uppercase font-semibold opacity-80">{t.status}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-white border border-stone-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-emerald-950">2. Add Dishes / Generate KOT</h3>
              <span className="text-xs text-stone-500">
                {tables.find((t) => t.id === selectedTableId)?.table_number}
              </span>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
              <input
                type="search"
                value={dishSearch}
                onChange={(e) => setDishSearch(e.target.value)}
                placeholder="Search pure veg menu..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-800"
              />
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {filteredDishes.map((dish) => {
                const qty = newOrderItems[dish.id] || 0;
                const price = dish.discount_price && dish.discount_price > 0 ? dish.discount_price : dish.original_price;
                return (
                  <div
                    key={dish.id}
                    className="flex items-center justify-between p-2.5 rounded-xl border border-stone-200 hover:bg-stone-50"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <PureVegIcon className="w-3.5 h-3.5 shrink-0" />
                      <div className="truncate">
                        <p className="text-sm font-medium text-stone-900 truncate">{dish.name}</p>
                        <p className="text-xs font-mono text-stone-500 tabular-nums">{formatINR(price)}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setNewOrderItems((p) => ({ ...p, [dish.id]: Math.max(0, (p[dish.id] || 0) - 1) }))}
                        className="w-7 h-7 rounded-md border border-stone-300 text-xs font-bold"
                      >
                        -
                      </button>
                      <span className="w-5 text-center text-xs font-mono font-bold tabular-nums">{qty}</span>
                      <button
                        type="button"
                        onClick={() => setNewOrderItems((p) => ({ ...p, [dish.id]: (p[dish.id] || 0) + 1 }))}
                        className="w-7 h-7 rounded-md bg-emerald-900 text-white text-xs font-bold"
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <input
              type="text"
              value={specialInstructions}
              onChange={(e) => setSpecialInstructions(e.target.value)}
              placeholder="Kitchen special instructions..."
              className="w-full px-3 py-2 rounded-lg border border-stone-300 text-xs"
            />

            <button
              type="button"
              onClick={handleCreatePosOrder}
              disabled={Object.values(newOrderItems).every((v) => v <= 0)}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              {activeOrder && activeOrder.table_id === selectedTableId && activeOrder.payment_status === 'Unpaid'
                ? 'Add Dishes & Fire Additional KOT'
                : 'Create Order & Fire KOT'}
            </button>
          </div>
        </div>

        {/* Right: Active Order, Discounts, Split/Merge, External Billing & Payment */}
        <div className="xl:col-span-7 space-y-6">
          {/* Active Orders List for Selected Table + Merge */}
          <div className="bg-white border border-stone-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-display font-bold text-emerald-950">
                3. Active Orders ({tables.find((t) => t.id === selectedTableId)?.table_number || 'All'})
              </h3>
              {canSplitMerge && mergeSelectedIds.length >= 2 && (
                <button
                  type="button"
                  onClick={handleMergeOrders}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold"
                >
                  <GitMerge className="w-3.5 h-3.5" />
                  Merge {mergeSelectedIds.length} Orders
                </button>
              )}
            </div>

            {tableOrders.length === 0 ? (
              <p className="text-sm text-stone-500 py-4">No active orders for this table yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {tableOrders.map((o) => {
                  const selected = activeOrder?.id === o.id;
                  const checked = mergeSelectedIds.includes(o.id);
                  return (
                    <div
                      key={o.id}
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs ${
                        selected ? 'border-emerald-900 bg-emerald-50 font-semibold' : 'border-stone-200 bg-white'
                      }`}
                    >
                      {canSplitMerge && o.payment_status === 'Unpaid' && (
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setMergeSelectedIds((prev) =>
                              e.target.checked ? [...prev, o.id] : prev.filter((id) => id !== o.id)
                            )
                          }
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(o.id)}
                        className="text-left"
                      >
                        <span className="font-mono">{o.order_number}</span> · {o.payment_status} ·{' '}
                        <span className="font-mono tabular-nums">{formatINR(o.total_amount)}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {activeOrder && (
              <div className="pt-4 border-t border-stone-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-lg font-display font-bold text-emerald-950">
                      {activeOrder.table_number} — {activeOrder.order_number}
                    </p>
                    <p className="text-xs text-stone-500">
                      Order Status: {activeOrder.status} · Payment Status:{' '}
                      <strong className={activeOrder.payment_status === 'Paid' ? 'text-emerald-700' : 'text-amber-700'}>
                        {activeOrder.payment_status}
                      </strong>
                    </p>
                  </div>
                  {activeOrder.payment_status === 'Paid' && (
                    <button
                      type="button"
                      onClick={() => handleCloseTable(activeOrder.table_id)}
                      className="px-4 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold"
                    >
                      Close Table (Mark Vacant)
                    </button>
                  )}
                </div>

                {/* Line Items */}
                <div className="border border-stone-200 rounded-xl overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-stone-50 text-xs text-stone-500 border-b border-stone-200">
                      <tr>
                        <th className="text-left py-2.5 px-3 font-medium">Dish</th>
                        <th className="text-center py-2.5 px-3 font-medium">Qty</th>
                        <th className="text-right py-2.5 px-3 font-medium">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {activeOrder.items.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2.5 px-3">
                            <p className="font-medium text-stone-900">{item.dish_name}</p>
                            <p className="text-xs font-mono text-stone-500">{formatINR(item.unit_price)} each</p>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {activeOrder.payment_status === 'Unpaid' ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleUpdateOrderItemQty(item.id, item.quantity - 1)}
                                  className="w-6 h-6 rounded border border-stone-300 text-xs"
                                >
                                  -
                                </button>
                                <span className="w-6 font-mono font-bold tabular-nums">{item.quantity}</span>
                                <button
                                  type="button"
                                  onClick={() => handleUpdateOrderItemQty(item.id, item.quantity + 1)}
                                  className="w-6 h-6 rounded border border-stone-300 text-xs"
                                >
                                  +
                                </button>
                              </div>
                            ) : (
                              <span className="font-mono tabular-nums">{item.quantity}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                            {formatINR(item.unit_price * item.quantity)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Discount, Customer WhatsApp & Split Bill Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#FAF9F6] border border-stone-200 rounded-xl p-4">
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">Authorized Discount (₹)</label>
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        min={0}
                        disabled={!canDiscount || activeOrder.payment_status === 'Paid'}
                        value={discountInput}
                        onChange={(e) => setDiscountInput(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 text-sm font-mono bg-white disabled:opacity-50"
                      />
                      {canDiscount && activeOrder.payment_status === 'Unpaid' && (
                        <button
                          type="button"
                          onClick={handleApplyDiscount}
                          className="px-2.5 py-1.5 rounded-lg bg-stone-900 text-white text-xs font-semibold"
                        >
                          Apply
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">Split Bill Ways</label>
                    <div className="flex items-center gap-1.5">
                      <Split className="w-4 h-4 text-stone-400" />
                      <select
                        disabled={!canSplitMerge}
                        value={splitParts}
                        onChange={(e) => setSplitParts(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 text-sm bg-white disabled:opacity-50"
                      >
                        <option value={1}>Full Bill (1)</option>
                        <option value={2}>Split 2 Ways</option>
                        <option value={3}>Split 3 Ways</option>
                        <option value={4}>Split 4 Ways</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">Customer WhatsApp (for Bill)</label>
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="+91 98..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 text-sm bg-white"
                    />
                  </div>
                </div>

                {/* Summary & Generate Bill Button */}
                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <div className="space-y-0.5 text-sm">
                    <p className="text-stone-600">
                      Subtotal: <span className="font-mono tabular-nums">{formatINR(activeOrder.subtotal)}</span> · Discount:{' '}
                      <span className="font-mono tabular-nums">-{formatINR(activeOrder.discount_amount)}</span>
                    </p>
                    <p className="text-lg font-mono font-bold text-emerald-950 tabular-nums">
                      Total: {formatINR(activeOrder.total_amount)}{' '}
                      <span className="text-xs font-sans font-normal text-stone-500">
                        (Tax/GST: {formatINR(activeOrder.tax_amount)})
                      </span>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleGenerateBill}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold transition-colors"
                  >
                    <Receipt className="w-4 h-4" />
                    Sync & Generate Bill
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Generated Bills & Payment Settlement */}
          <div className="bg-white border border-stone-200 rounded-2xl p-5 space-y-4">
            <h3 className="text-base font-display font-bold text-emerald-950">4. Bills & Payment Settlement</h3>
            {bills.length === 0 ? (
              <p className="text-sm text-stone-500">No bills generated yet.</p>
            ) : (
              <div className="space-y-3">
                {bills.slice(0, 10).map((bill) => {
                  const linkedOrder = orders.find((o) => o.id === bill.order_id);
                  return (
                    <div
                      key={bill.id}
                      className="border border-stone-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-emerald-950">{bill.bill_number}</span>
                          <span className="text-xs text-stone-500">
                            · {bill.table_number} · {bill.split_group}
                          </span>
                        </div>
                        <p className="text-xs text-stone-600">
                          Provider: {bill.billing_provider} ({bill.sync_status}) · Tax: {formatINR(bill.tax_amount)} · Status:{' '}
                          <strong className={bill.payment_status === 'Paid' ? 'text-emerald-700' : 'text-amber-700'}>
                            {bill.payment_status || 'Unpaid'}
                          </strong>
                          {bill.last_payment_method ? ` (${bill.last_payment_method})` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-mono font-bold text-stone-900 mr-2 tabular-nums">
                          {formatINR(bill.total_amount)}
                        </span>
                        {bill.payment_status !== 'Paid' && (
                          <button
                            type="button"
                            onClick={() => {
                              setPaymentModalBill(bill);
                              setPayAmount(String(bill.total_amount));
                              setPayStatus('Paid');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            Process Payment
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPrintBill({ bill, order: linkedOrder })}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-300 hover:bg-stone-50 text-stone-700 text-xs font-semibold"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Print
                        </button>
                        <a
                          href={buildWhatsAppUrl(
                            linkedOrder?.customer_phone || customerPhone,
                            [
                              `*Indraprastha Hotel — Pure Vegetarian*`,
                              `Bill #: ${bill.bill_number} · ${bill.table_number || ''}`,
                              ...(linkedOrder?.items || []).map(
                                (it) => `• ${it.quantity}x ${it.dish_name} — ${formatINR(it.unit_price * it.quantity)}`
                              ),
                              `Subtotal: ${formatINR(bill.subtotal)}`,
                              bill.discount_amount > 0 ? `Discount: -${formatINR(bill.discount_amount)}` : '',
                              `GST / Tax: ${formatINR(bill.tax_amount)}`,
                              `*Grand Total: ${formatINR(bill.total_amount)}*`,
                              `Payment: ${bill.payment_status || 'Unpaid'}`,
                            ]
                              .filter(Boolean)
                              .join('\n')
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-700/30 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          WhatsApp
                        </a>
                        <button
                          type="button"
                          onClick={() => apiDownloadBlob(`/api/pos/bills/${bill.id}/tally-xml`, `${bill.bill_number}.xml`, token)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-300 hover:bg-stone-50 text-stone-700 text-xs font-semibold"
                          title="Download TallyPrime / Desktop Bridge XML"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                          XML
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Payment Confirmation Modal */}
      {paymentModalBill && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-stone-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-bold text-emerald-950">Confirm Payment — {paymentModalBill.bill_number}</h3>
              <button type="button" onClick={() => setPaymentModalBill(null)} className="p-1 text-stone-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-stone-600">
              Payments are only marked settled after explicit billing staff confirmation.
            </p>
            <form onSubmit={handleProcessPayment} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Payment Method</label>
                <div className="grid grid-cols-4 gap-2">
                  {(['Cash', 'UPI', 'Card', 'Other'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPayMethod(m)}
                      className={`py-2 rounded-lg border text-xs font-semibold ${
                        payMethod === m ? 'border-emerald-900 bg-emerald-900 text-white' : 'border-stone-300 text-stone-700'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Amount Received (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Payment Status</label>
                <select
                  value={payStatus}
                  onChange={(e) => setPayStatus(e.target.value as typeof payStatus)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                >
                  <option value="Paid">Paid (Full Settlement)</option>
                  <option value="Partially Paid">Partially Paid</option>
                  <option value="Refunded">Refunded</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Transaction / UPI Ref (Optional)</label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="UPI Txn ID / Card Auth"
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                />
              </div>

              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold"
              >
                Confirm Payment & Dispatch WhatsApp Invoice
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Printable Bill / Invoice Modal */}
      {printBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between no-print">
              <span className="text-xs font-semibold text-stone-500">Tax Invoice Preview</span>
              <button type="button" onClick={() => setPrintBill(null)} className="p-1 text-stone-500">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="border border-stone-200 rounded-xl p-5 space-y-3 text-sm">
              <div className="text-center border-b border-dashed border-stone-300 pb-3">
                <div className="flex justify-center mb-1.5">
                  <IndraprasthaLogo className="w-8 h-8" />
                </div>
                <h4 className="font-display font-bold text-lg text-emerald-950">Indraprastha Hotel</h4>
                <p className="text-xs text-stone-500">Pure Vegetarian Hotel · Official Invoice</p>
              </div>

              <div className="flex justify-between text-xs text-stone-600">
                <span>Bill #: <strong className="font-mono text-stone-900">{printBill.bill.bill_number}</strong></span>
                <span>Table: <strong>{printBill.bill.table_number}</strong></span>
              </div>
              <div className="text-xs text-stone-500">
                Billing Software: {printBill.bill.billing_provider} ({printBill.bill.sync_status})
              </div>

              {printBill.order && (
                <div className="border-t border-b border-dashed border-stone-300 py-2.5 space-y-1.5">
                  {printBill.order.items.map((item) => (
                    <div key={item.id} className="flex justify-between text-xs">
                      <span>{item.quantity}× {item.dish_name}</span>
                      <span className="font-mono tabular-nums">{formatINR(item.unit_price * item.quantity)}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">{formatINR(printBill.bill.subtotal)}</span>
                </div>
                {printBill.bill.discount_amount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span className="font-mono tabular-nums">-{formatINR(printBill.bill.discount_amount)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>GST / Tax</span>
                  <span className="font-mono tabular-nums">{formatINR(printBill.bill.tax_amount)}</span>
                </div>
                <div className="flex justify-between text-base font-bold pt-2 border-t border-stone-200">
                  <span>Grand Total</span>
                  <span className="font-mono tabular-nums">{formatINR(printBill.bill.total_amount)}</span>
                </div>
              </div>
            </div>

            <div className="flex gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                <Printer className="w-4 h-4" />
                Print / Save PDF
              </button>
              <a
                href={buildWhatsAppUrl(
                  printBill.order?.customer_phone || customerPhone,
                  [
                    `*Indraprastha Hotel — Pure Vegetarian*`,
                    `Bill #: ${printBill.bill.bill_number} · ${printBill.bill.table_number || ''}`,
                    ...(printBill.order?.items || []).map(
                      (it) => `• ${it.quantity}x ${it.dish_name} — ${formatINR(it.unit_price * it.quantity)}`
                    ),
                    `Grand Total: ${formatINR(printBill.bill.total_amount)}`,
                    `Payment: ${printBill.bill.payment_status || 'Unpaid'}`,
                  ].join('\n')
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2.5 rounded-xl border border-emerald-700/30 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-sm font-semibold inline-flex items-center gap-1.5"
              >
                <MessageCircle className="w-4 h-4" />
                WhatsApp
              </a>
              <button
                type="button"
                onClick={() =>
                  apiDownloadBlob(`/api/pos/bills/${printBill.bill.id}/tally-xml`, `${printBill.bill.bill_number}.xml`, token)
                }
                className="px-4 py-2.5 rounded-xl border border-stone-300 text-stone-700 text-sm font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                XML
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
