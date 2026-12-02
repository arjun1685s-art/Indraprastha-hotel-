import React, { useCallback, useEffect, useState } from 'react';
import { Check, ChefHat, Clock, Flame, Utensils } from 'lucide-react';
import type { KotRecord } from '../types.ts';
import { apiFetch } from '../utils/api.ts';

interface KitchenDashboardProps {
  token: string;
  refreshSignal: number;
}

export function KitchenDashboard({ token, refreshSignal }: KitchenDashboardProps) {
  const [kots, setKots] = useState<KotRecord[]>([]);
  const [tab, setTab] = useState<'active' | 'ready' | 'completed'>('active');
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  const loadKots = useCallback(async () => {
    try {
      const res = await apiFetch<{ kots: KotRecord[] }>('/api/kitchen/kots', {}, token);
      setKots(res.kots);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadKots();
  }, [loadKots, refreshSignal]);

  const updateStatus = async (kotId: number, status: KotRecord['status']) => {
    setUpdatingId(kotId);
    try {
      await apiFetch(`/api/kitchen/kots/${kotId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }, token);
      await loadKots();
    } finally {
      setUpdatingId(null);
    }
  };

  const activeKots = kots.filter((k) => ['New Order', 'Accepted', 'Preparing'].includes(k.status));
  const readyKots = kots.filter((k) => k.status === 'Ready');
  const completedKots = kots.filter((k) => k.status === 'Completed');

  const displayed = tab === 'active' ? activeKots : tab === 'ready' ? readyKots : completedKots;

  if (loading) {
    return <div className="p-8 text-sm text-stone-500">Loading Kitchen KOT Display System...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Large Tablet Touch Header Tabs */}
      <div className="bg-emerald-950 text-white rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-500 text-stone-950 flex items-center justify-center shrink-0">
            <ChefHat className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-display font-bold">Kitchen Order Ticket (KOT) Display</h2>
            <p className="text-xs text-emerald-200">Touchscreen tablet view · Real-time order synchronization</p>
          </div>
        </div>

        <div className="flex items-center gap-2 bg-emerald-900/70 p-1.5 rounded-xl">
          <button
            type="button"
            onClick={() => setTab('active')}
            className={`px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
              tab === 'active' ? 'bg-amber-400 text-stone-950' : 'text-emerald-100 hover:bg-emerald-800'
            }`}
          >
            Pending / Preparing ({activeKots.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('ready')}
            className={`px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
              tab === 'ready' ? 'bg-amber-400 text-stone-950' : 'text-emerald-100 hover:bg-emerald-800'
            }`}
          >
            Ready ({readyKots.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('completed')}
            className={`px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
              tab === 'completed' ? 'bg-amber-400 text-stone-950' : 'text-emerald-100 hover:bg-emerald-800'
            }`}
          >
            Completed ({completedKots.length})
          </button>
        </div>
      </div>

      {displayed.length === 0 ? (
        <div className="bg-white border border-stone-200 rounded-2xl p-12 text-center text-stone-500 text-base">
          No KOT tickets in this queue.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {displayed.map((kot) => {
            const isNew = kot.status === 'New Order';
            return (
              <div
                key={kot.id}
                className={`rounded-2xl border-2 overflow-hidden flex flex-col justify-between bg-white shadow-sm ${
                  isNew
                    ? 'border-amber-500 ring-2 ring-amber-200'
                    : kot.status === 'Preparing'
                    ? 'border-emerald-700'
                    : 'border-stone-200'
                }`}
              >
                <div>
                  {/* Card Header */}
                  <div
                    className={`px-5 py-4 flex items-center justify-between ${
                      isNew ? 'bg-amber-500 text-stone-950' : 'bg-emerald-950 text-white'
                    }`}
                  >
                    <div>
                      <p className="text-2xl font-display font-bold leading-none">{kot.table_number}</p>
                      <p className={`text-xs font-mono mt-1 ${isNew ? 'text-stone-900' : 'text-emerald-200'}`}>
                        {kot.kot_number} · {kot.order_number}
                      </p>
                    </div>
                    <div className="text-right">
                      <span
                        className={`inline-block px-2.5 py-1 rounded-md text-xs font-bold ${
                          isNew ? 'bg-stone-950 text-amber-300' : 'bg-white/15 text-white'
                        }`}
                      >
                        {kot.status}
                      </span>
                      <p className={`text-xs font-mono mt-1 flex items-center justify-end gap-1 ${isNew ? 'text-stone-900' : 'text-emerald-200'}`}>
                        <Clock className="w-3 h-3" />
                        {kot.created_at.slice(11, 16)}
                      </p>
                    </div>
                  </div>

                  {/* Metadata */}
                  <div className="px-5 py-2.5 bg-stone-50 border-b border-stone-200 flex items-center justify-between text-xs text-stone-600">
                    <span>Waiter: <strong className="text-stone-900">{kot.waiter_name}</strong></span>
                    {kot.acknowledged_by && <span>Ack: {kot.acknowledged_by}</span>}
                  </div>

                  {/* Dish List */}
                  <div className="p-5 space-y-3">
                    <ul className="divide-y divide-stone-100">
                      {(kot.items || []).map((item) => (
                        <li key={item.id} className="py-2 first:pt-0 last:pb-0">
                          <div className="flex items-start justify-between gap-3">
                            <span className="text-base font-semibold text-stone-900 leading-snug">{item.dish_name}</span>
                            <span className="text-lg font-mono font-bold text-emerald-900 bg-emerald-50 px-2.5 py-0.5 rounded-lg tabular-nums shrink-0">
                              ×{item.quantity}
                            </span>
                          </div>
                          {item.special_instructions && (
                            <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1 mt-1.5">
                              Instruction: {item.special_instructions}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>

                    {kot.order_notes && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-medium">
                        Table Note: {kot.order_notes}
                      </div>
                    )}
                  </div>
                </div>

                {/* Big Touch Action Buttons */}
                <div className="p-4 bg-stone-50 border-t border-stone-200 grid grid-cols-2 gap-2.5">
                  {kot.status === 'New Order' && (
                    <button
                      type="button"
                      disabled={updatingId === kot.id}
                      onClick={() => updateStatus(kot.id, 'Accepted')}
                      className="col-span-2 py-3.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 font-bold text-sm transition-colors flex items-center justify-center gap-2"
                    >
                      <Check className="w-4 h-4" />
                      Accept KOT
                    </button>
                  )}

                  {(kot.status === 'New Order' || kot.status === 'Accepted') && (
                    <button
                      type="button"
                      disabled={updatingId === kot.id}
                      onClick={() => updateStatus(kot.id, 'Preparing')}
                      className="col-span-2 py-3.5 px-4 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white font-bold text-sm transition-colors flex items-center justify-center gap-2"
                    >
                      <Flame className="w-4 h-4" />
                      Start Preparing
                    </button>
                  )}

                  {kot.status === 'Preparing' && (
                    <button
                      type="button"
                      disabled={updatingId === kot.id}
                      onClick={() => updateStatus(kot.id, 'Ready')}
                      className="col-span-2 py-3.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-sm transition-colors flex items-center justify-center gap-2"
                    >
                      <Utensils className="w-4 h-4" />
                      Mark Ready for Pickup
                    </button>
                  )}

                  {kot.status === 'Ready' && (
                    <button
                      type="button"
                      disabled={updatingId === kot.id}
                      onClick={() => updateStatus(kot.id, 'Completed')}
                      className="col-span-2 py-3.5 px-4 rounded-xl bg-stone-900 hover:bg-stone-800 text-white font-bold text-sm transition-colors flex items-center justify-center gap-2"
                    >
                      <Check className="w-4 h-4" />
                      Completed / Served
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
