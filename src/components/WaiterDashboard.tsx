import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, Plus, Printer, QrCode, Receipt, Search, UtensilsCrossed, X } from 'lucide-react';
import type { AuthUser, Dish, OrderRecord, RestaurantTable, ServiceRequest } from '../types.ts';
import { apiFetch, formatINR } from '../utils/api.ts';
import { PureVegIcon } from './BrandMark.tsx';

interface WaiterDashboardProps {
  token: string;
  user: AuthUser;
  refreshSignal: number;
}

export function WaiterDashboard({ token, user, refreshSignal }: WaiterDashboardProps) {
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [tableScope, setTableScope] = useState<'all' | 'assigned'>('all');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string>('');

  // Add-items modal state
  const [addTargetOrder, setAddTargetOrder] = useState<OrderRecord | null>(null);
  const [dishSearch, setDishSearch] = useState('');
  const [addSelection, setAddSelection] = useState<Record<number, number>>({});
  const [addNote, setAddNote] = useState('');
  const [submittingAdd, setSubmittingAdd] = useState(false);

  // Waiter Table QR preview state
  const [qrPreview, setQrPreview] = useState<{ tableNumber: string; menuUrl: string; qrDataUrl: string } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [dash, pub] = await Promise.all([
        apiFetch<{ tables: RestaurantTable[]; orders: OrderRecord[]; serviceRequests: ServiceRequest[] }>(
          '/api/waiter/dashboard',
          {},
          token
        ),
        apiFetch<{ dishes: Dish[] }>('/api/public/bootstrap'),
      ]);
      setTables(dash.tables);
      setOrders(dash.orders);
      setServiceRequests(dash.serviceRequests);
      setDishes(pub.dishes.filter((d) => d.is_available === 1));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshSignal]);

  const handleServiceStatus = async (id: number, status: 'Acknowledged' | 'Completed') => {
    await apiFetch(`/api/waiter/service-requests/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }, token);
    loadData();
  };

  const handleRequestBill = async (tableId: number, tableNumber: string) => {
    await apiFetch(`/api/waiter/tables/${tableId}/request-bill`, { method: 'POST' }, token);
    setToast(`Bill generation requested for ${tableNumber}. Billing staff notified.`);
    loadData();
  };

  const handleViewTableQr = async (tableId: number) => {
    const qr = await apiFetch<{ tableNumber: string; menuUrl: string; qrDataUrl: string }>(
      `/api/admin/tables/${tableId}/qr`,
      {},
      token
    );
    setQrPreview(qr);
  };

  const handleSendAddItems = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addTargetOrder) return;
    const items = Object.entries(addSelection)
      .filter(([, qty]) => qty > 0)
      .map(([dishId, qty]) => ({ dish_id: Number(dishId), quantity: qty, special_instructions: addNote }));

    if (items.length === 0) return;
    setSubmittingAdd(true);
    try {
      const res = await apiFetch<{ kotNumber: string }>(
        `/api/waiter/orders/${addTargetOrder.id}/add-items`,
        {
          method: 'POST',
          body: JSON.stringify({ items, special_instructions: addNote }),
        },
        token
      );
      setToast(`Additional ${res.kotNumber} sent to Kitchen for ${addTargetOrder.table_number}.`);
      setAddTargetOrder(null);
      setAddSelection({});
      setAddNote('');
      loadData();
    } finally {
      setSubmittingAdd(false);
    }
  };

  const visibleTables =
    tableScope === 'assigned'
      ? tables.filter((t) => t.assigned_waiter_id === user.id)
      : tables;

  const filteredDishes = dishes.filter((d) =>
    d.name.toLowerCase().includes(dishSearch.trim().toLowerCase()) ||
    d.category_name.toLowerCase().includes(dishSearch.trim().toLowerCase())
  );

  if (loading) {
    return <div className="p-8 text-sm text-stone-500">Loading waiter floor dashboard...</div>;
  }

  return (
    <div className="space-y-8">
      {toast && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-sm font-medium flex items-center justify-between">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="p-1 text-stone-500 hover:text-stone-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Service Requests Queue */}
      <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Bell className="w-5 h-5 text-amber-600" />
            <h2 className="text-lg font-display font-bold text-emerald-950">Live Table Service & Water Requests</h2>
          </div>
          <span className="text-xs font-mono text-stone-500 tabular-nums">
            {serviceRequests.filter((s) => s.status !== 'Completed').length} Open
          </span>
        </div>

        {serviceRequests.length === 0 ? (
          <p className="text-sm text-stone-500 py-4">No service requests right now.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {serviceRequests.map((sr) => (
              <div
                key={sr.id}
                className={`border rounded-xl p-4 flex flex-col justify-between gap-3 ${
                  sr.status === 'Pending'
                    ? 'border-amber-400 bg-amber-50/60'
                    : sr.status === 'Acknowledged'
                    ? 'border-emerald-300 bg-emerald-50/40'
                    : 'border-stone-200 bg-stone-50/60 opacity-75'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-base font-display font-bold text-emerald-950">{sr.table_number}</span>
                    <span className="text-xs font-mono text-stone-500">{sr.created_at.slice(11, 16)}</span>
                  </div>
                  <p className="text-sm font-semibold text-stone-900 mt-1">{sr.request_type}</p>
                  {sr.notes && <p className="text-xs text-stone-600 mt-1">{sr.notes}</p>}
                  <p className="text-xs text-stone-500 mt-2">
                    Status: <span className="font-semibold text-stone-800">{sr.status}</span>
                    {sr.acknowledged_by ? ` · By ${sr.acknowledged_by}` : ''}
                  </p>
                </div>

                {sr.status !== 'Completed' && (
                  <div className="flex items-center gap-2 pt-2 border-t border-stone-200/70">
                    {sr.status === 'Pending' && (
                      <button
                        type="button"
                        onClick={() => handleServiceStatus(sr.id, 'Acknowledged')}
                        className="flex-1 py-2 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors"
                      >
                        Accept Request
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleServiceStatus(sr.id, 'Completed')}
                      className="flex-1 py-2 px-3 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Mark Completed
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Floor Table Status */}
      <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-display font-bold text-emerald-950">Dining Floor Status</h2>
          <div className="flex items-center gap-1 p-1 bg-stone-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTableScope('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${tableScope === 'all' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600'}`}
            >
              All Tables ({tables.length})
            </button>
            <button
              type="button"
              onClick={() => setTableScope('assigned')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${tableScope === 'assigned' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600'}`}
            >
              My Assigned Tables
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
          {visibleTables.map((table) => {
            const tableOrder = orders.find((o) => o.table_id === table.id);
            return (
              <div
                key={table.id}
                className={`border rounded-xl p-4 space-y-2 ${
                  table.status === 'occupied'
                    ? 'border-emerald-700 bg-emerald-50/50'
                    : table.status === 'billing'
                    ? 'border-amber-500 bg-amber-50/60'
                    : 'border-stone-200 bg-stone-50/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-display font-bold text-base text-emerald-950">{table.table_number}</span>
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-stone-600">{table.status}</span>
                </div>
                <p className="text-xs text-stone-500">
                  {table.capacity} Seats · {table.waiter_name || 'Unassigned'}
                </p>
                {tableOrder && (
                  <p className="text-xs font-mono font-semibold text-emerald-900 tabular-nums">
                    {tableOrder.order_number} · {formatINR(tableOrder.total_amount)}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => handleViewTableQr(table.id)}
                  className="w-full mt-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-emerald-50 text-emerald-950 text-xs font-semibold transition-colors"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Show QR Code
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Active Table Orders */}
      <section className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <UtensilsCrossed className="w-5 h-5 text-emerald-900" />
          <h2 className="text-lg font-display font-bold text-emerald-950">Active Table Orders</h2>
        </div>

        {orders.length === 0 ? (
          <p className="text-sm text-stone-500 py-6">No active orders currently on the floor.</p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {orders.map((order) => (
              <div key={order.id} className="border border-stone-200 rounded-xl p-5 space-y-4 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-xl font-display font-bold text-emerald-950 mr-2">{order.table_number}</span>
                      <span className="text-xs font-mono text-stone-500">{order.order_number}</span>
                    </div>
                    <span className="text-xs font-semibold px-2.5 py-1 rounded bg-emerald-100 text-emerald-950">
                      {order.status}
                    </span>
                  </div>

                  <div className="divide-y divide-stone-100 text-sm">
                    {order.items.map((item) => (
                      <div key={item.id} className="py-1.5 flex items-center justify-between gap-2">
                        <span>
                          <span className="font-mono font-bold text-emerald-900 mr-2">{item.quantity}×</span>
                          {item.dish_name}
                          {item.special_instructions && (
                            <span className="block text-xs text-amber-700 ml-6">Note: {item.special_instructions}</span>
                          )}
                        </span>
                        <span className="font-mono text-stone-600 tabular-nums">
                          {formatINR(item.unit_price * item.quantity)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-mono font-bold text-emerald-950 tabular-nums">
                    Total: {formatINR(order.total_amount)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleViewTableQr(order.table_id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-stone-300 hover:bg-stone-50 text-stone-800 text-xs font-semibold transition-colors"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      Table QR
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddTargetOrder(order);
                        setAddSelection({});
                        setAddNote('');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Items & Send KOT
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRequestBill(order.table_id, order.table_number)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-600 text-amber-800 hover:bg-amber-50 text-xs font-semibold transition-colors"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      Request Bill
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add Items Modal */}
      {addTargetOrder && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-stone-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl bg-white rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-display font-bold text-emerald-950">
                  Add Items to {addTargetOrder.table_number} ({addTargetOrder.order_number})
                </h3>
                <p className="text-xs text-stone-500">Creates a separate additional KOT directly in the kitchen.</p>
              </div>
              <button type="button" onClick={() => setAddTargetOrder(null)} className="p-1.5 text-stone-500 hover:text-stone-900">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSendAddItems} className="flex-1 flex flex-col overflow-hidden">
              <div className="p-4 border-b border-stone-100">
                <div className="relative">
                  <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
                  <input
                    type="search"
                    value={dishSearch}
                    onChange={(e) => setDishSearch(e.target.value)}
                    placeholder="Search pure veg dishes..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-800"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                {filteredDishes.map((dish) => {
                  const qty = addSelection[dish.id] || 0;
                  const price = dish.discount_price && dish.discount_price > 0 ? dish.discount_price : dish.original_price;
                  return (
                    <div key={dish.id} className="flex items-center justify-between p-2.5 rounded-xl border border-stone-200">
                      <div className="flex items-center gap-2.5">
                        <PureVegIcon className="w-3.5 h-3.5 shrink-0" />
                        <div>
                          <p className="text-sm font-medium text-stone-900">{dish.name}</p>
                          <p className="text-xs font-mono text-stone-500">{dish.category_name} · {formatINR(price)}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setAddSelection((prev) => ({ ...prev, [dish.id]: Math.max(0, (prev[dish.id] || 0) - 1) }))}
                          className="w-8 h-8 rounded-lg border border-stone-300 text-sm font-bold hover:bg-stone-100"
                        >
                          -
                        </button>
                        <span className="w-6 text-center text-sm font-mono font-bold tabular-nums">{qty}</span>
                        <button
                          type="button"
                          onClick={() => setAddSelection((prev) => ({ ...prev, [dish.id]: (prev[dish.id] || 0) + 1 }))}
                          className="w-8 h-8 rounded-lg bg-emerald-900 text-white text-sm font-bold hover:bg-emerald-800"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-4 border-t border-stone-200 bg-[#FAF9F6] space-y-3">
                <input
                  type="text"
                  value={addNote}
                  onChange={(e) => setAddNote(e.target.value)}
                  placeholder="Special kitchen instructions for these add-on items..."
                  className="w-full px-3.5 py-2 rounded-lg border border-stone-300 text-sm bg-white"
                />
                <button
                  type="submit"
                  disabled={submittingAdd || Object.values(addSelection).every((v) => v <= 0)}
                  className="w-full py-3 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold disabled:opacity-50"
                >
                  {submittingAdd ? 'Sending Additional KOT...' : 'Send Additional KOT to Kitchen'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Table QR Code Modal */}
      {qrPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-6 text-center space-y-4">
            <div className="flex items-center justify-between no-print">
              <span className="text-xs font-semibold text-stone-500">Table QR Standee</span>
              <button type="button" onClick={() => setQrPreview(null)} className="p-1 text-stone-500 hover:text-stone-900">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <h3 className="text-xl font-display font-bold text-emerald-950">Indraprastha Hotel</h3>
              <p className="text-xs text-stone-500">Scan to Order · {qrPreview.tableNumber}</p>
            </div>
            <img
              src={qrPreview.qrDataUrl}
              alt={`QR code for ${qrPreview.tableNumber}`}
              className="w-56 h-56 mx-auto border border-stone-200 rounded-xl p-2 bg-white"
            />
            <a
              href={qrPreview.menuUrl}
              target="_blank"
              rel="noreferrer"
              className="block text-xs text-emerald-800 underline break-all"
            >
              {qrPreview.menuUrl}
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="w-full py-2.5 rounded-xl bg-emerald-900 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 no-print"
            >
              <Printer className="w-4 h-4" />
              Print Table QR Card
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
