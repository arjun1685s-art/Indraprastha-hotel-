import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BellRing,
  Database,
  Download,
  Edit3,
  MessageCircle,
  Plus,
  Printer,
  QrCode,
  Settings,
  Shield,
  Trash2,
  Upload,
  Users,
  Utensils,
  X,
} from 'lucide-react';
import type { Category, Dish, KotRecord, OrderRecord, RestaurantTable, StaffRole } from '../types.ts';
import { apiDownloadBlob, apiFetch, buildWhatsAppUrl, formatINR } from '../utils/api.ts';
import { playStaffSiren, unlockStaffAudio } from '../utils/siren.ts';
import { PureVegIcon } from './BrandMark.tsx';

interface AdminDashboardProps {
  token: string;
  refreshSignal: number;
}

type AdminTab = 'menu' | 'tables' | 'orders' | 'staff' | 'reports' | 'settings' | 'logs';

interface StaffMember {
  id: number;
  username: string;
  full_name: string;
  role: StaffRole;
  permissions_json: string;
  is_active: number;
  created_at: string;
}

const STUDIO_IMAGES = [
  { label: 'Royal Maharaja Thali', url: '/src/assets/images/hero_indraprastha_thali_1796213088390.jpg' },
  { label: 'Mysore Masala Dosa', url: '/src/assets/images/dish_masala_dosa_1796213087696.jpg' },
  { label: 'Paneer Tikka Masala', url: '/src/assets/images/dish_paneer_tikka_masala_1796213088680.jpg' },
  { label: 'Veg Hakka Noodles', url: '/src/assets/images/dish_veg_hakka_noodles_1796213089672.jpg' },
  { label: 'Samosa & Chaat', url: '/src/assets/images/dish_samosa_chaat_1796213089306.jpg' },
  { label: 'Gulab Jamun & Lassi', url: '/src/assets/images/dish_gulab_jamun_lassi_1796213089617.jpg' },
];

export function AdminDashboard({ token, refreshSignal }: AdminDashboardProps) {
  const [tab, setTab] = useState<AdminTab>('menu');
  const [categories, setCategories] = useState<Category[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [kots, setKots] = useState<KotRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Menu form states
  const [newCatName, setNewCatName] = useState('');
  const [editingDish, setEditingDish] = useState<Partial<Dish> | null>(null);
  const [uploadingImg, setUploadingImg] = useState(false);

  // Table & QR states
  const [newTableNumber, setNewTableNumber] = useState('');
  const [newTableCap, setNewTableCap] = useState('4');
  const [newTableWaiter, setNewTableWaiter] = useState('');
  const [qrPreview, setQrPreview] = useState<{ tableNumber: string; menuUrl: string; qrDataUrl: string } | null>(null);

  // Order Cancel state
  const [cancelTarget, setCancelTarget] = useState<OrderRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Staff creation state
  const [staffForm, setStaffForm] = useState({
    username: '',
    full_name: '',
    password: '',
    role: 'waiter' as StaffRole,
  });

  // Reports & Logs state
  const [reports, setReports] = useState<{
    todayStats: { today_collected: number; today_orders: number; today_cancelled: number; today_tax: number };
    dailyRevenue: Array<{ day: string; order_count: number; revenue: number }>;
    paymentBreakdown: Array<{ method: string; count: number; total: number }>;
    cancelledOrders: Array<{ order_number: string; table_number: string; total_amount: number; cancel_reason: string; updated_at: string }>;
    taxSummary: Array<{ billing_provider: string; sync_status: string; bill_count: number; subtotal: number; tax_total: number; grand_total: number }>;
  } | null>(null);

  const [logsData, setLogsData] = useState<{
    whatsappLogs: Array<Record<string, unknown>>;
    auditLogs: Array<Record<string, unknown>>;
    backups: Array<{ id: number; filename: string; size_bytes: number; created_by: string; created_at: string }>;
  } | null>(null);

  // Settings state
  const [settings, setSettings] = useState({
    siren_enabled: true,
    siren_sound_style: 'classic_siren',
    siren_repeat_seconds: 12,
    billing_provider_name: 'External Billing Software',
    billing_integration_mode: 'rest_api',
    billing_api_base_url: '',
    billing_api_key: '',
    billing_api_key_masked: '',
    has_billing_api_key: false,
    billing_outlet_id: '',
    billing_tax_mode: 'delegate_to_external',
    whatsapp_enabled: false,
    whatsapp_phone_number_id: '',
    whatsapp_business_account_id: '',
    whatsapp_access_token: '',
    whatsapp_access_token_masked: '',
    has_whatsapp_token: false,
    whatsapp_restaurant_number: '',
    whatsapp_notify_orders: true,
    whatsapp_notify_bills: true,
  });

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiFetch<{
        categories: Category[];
        dishes: Dish[];
        tables: RestaurantTable[];
        staff: StaffMember[];
        orders: OrderRecord[];
        kots: KotRecord[];
      }>('/api/admin/overview', {}, token);
      setCategories(data.categories);
      setDishes(data.dishes);
      setTables(data.tables);
      setStaff(data.staff);
      setOrders(data.orders);
      setKots(data.kots);
    } finally {
      setLoading(false);
    }
  }, [token]);

  const loadTabData = useCallback(async () => {
    if (tab === 'reports') {
      const r = await apiFetch<typeof reports>('/api/admin/reports', {}, token);
      setReports(r);
    } else if (tab === 'logs') {
      const l = await apiFetch<typeof logsData>('/api/admin/logs', {}, token);
      setLogsData(l);
    } else if (tab === 'settings') {
      const s = await apiFetch<typeof settings>('/api/admin/settings', {}, token);
      setSettings((prev) => ({
        ...prev,
        ...s,
        billing_api_key: '',
        whatsapp_access_token: '',
      }));
    }
  }, [tab, token]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData, refreshSignal]);

  const handleUploadImage = async (file: File) => {
    setUploadingImg(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const res = await apiFetch<{ url: string }>(
        '/api/admin/upload-image',
        { method: 'POST', body: JSON.stringify({ filename: file.name, dataUrl }) },
        token
      );
      setEditingDish((prev) => (prev ? { ...prev, image_url: res.url } : prev));
      setNotice({ type: 'ok', text: 'Dish image uploaded securely.' });
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setUploadingImg(false);
    }
  };

  const handleSaveDish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDish) return;
    try {
      const payload = {
        category_id: Number(editingDish.category_id || categories[0]?.id),
        name: editingDish.name,
        description: editingDish.description || '',
        image_url: editingDish.image_url || '',
        original_price: Number(editingDish.original_price),
        discount_price: editingDish.discount_price ? Number(editingDish.discount_price) : null,
        prep_time_mins: Number(editingDish.prep_time_mins || 15),
        is_available: editingDish.is_available === 0 ? 0 : 1,
        is_special: editingDish.is_special ? 1 : 0,
      };
      if (editingDish.id) {
        await apiFetch(`/api/admin/dishes/${editingDish.id}`, { method: 'PUT', body: JSON.stringify(payload) }, token);
        setNotice({ type: 'ok', text: 'Dish updated.' });
      } else {
        await apiFetch('/api/admin/dishes', { method: 'POST', body: JSON.stringify(payload) }, token);
        setNotice({ type: 'ok', text: 'New vegetarian dish added to menu.' });
      }
      setEditingDish(null);
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleToggleDishAvailability = async (dish: Dish) => {
    await apiFetch(
      `/api/admin/dishes/${dish.id}`,
      { method: 'PUT', body: JSON.stringify({ is_available: dish.is_available === 1 ? 0 : 1 }) },
      token
    );
    loadOverview();
  };

  const handleDeleteDish = async (id: number) => {
    await apiFetch(`/api/admin/dishes/${id}`, { method: 'DELETE' }, token);
    loadOverview();
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    try {
      await apiFetch(
        '/api/admin/categories',
        { method: 'POST', body: JSON.stringify({ name: newCatName.trim(), sort_order: categories.length + 1 }) },
        token
      );
      setNewCatName('');
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTableNumber.trim()) return;
    try {
      await apiFetch(
        '/api/admin/tables',
        {
          method: 'POST',
          body: JSON.stringify({
            table_number: newTableNumber.trim(),
            capacity: Number(newTableCap || 4),
            assigned_waiter_id: newTableWaiter ? Number(newTableWaiter) : null,
          }),
        },
        token
      );
      setNewTableNumber('');
      setNotice({ type: 'ok', text: 'New table & QR code created.' });
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleAssignWaiter = async (tableId: number, waiterId: string) => {
    await apiFetch(
      `/api/admin/tables/${tableId}`,
      { method: 'PUT', body: JSON.stringify({ assigned_waiter_id: waiterId ? Number(waiterId) : null }) },
      token
    );
    loadOverview();
  };

  const handleOpenQr = async (tableId: number) => {
    const qr = await apiFetch<{ tableNumber: string; menuUrl: string; qrDataUrl: string }>(
      `/api/admin/tables/${tableId}/qr`,
      {},
      token
    );
    setQrPreview(qr);
  };

  const handleCancelOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget || !cancelReason.trim()) return;
    await apiFetch(
      `/api/admin/orders/${cancelTarget.id}/cancel`,
      { method: 'POST', body: JSON.stringify({ reason: cancelReason.trim() }) },
      token
    );
    setCancelTarget(null);
    setCancelReason('');
    setNotice({ type: 'ok', text: 'Order cancelled and logged.' });
    loadOverview();
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/staff', { method: 'POST', body: JSON.stringify(staffForm) }, token);
      setStaffForm({ username: '', full_name: '', password: '', role: 'waiter' });
      setNotice({ type: 'ok', text: 'Staff account created.' });
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleToggleStaffActive = async (member: StaffMember) => {
    try {
      await apiFetch(
        `/api/admin/staff/${member.id}`,
        { method: 'PUT', body: JSON.stringify({ is_active: member.is_active === 1 ? 0 : 1 }) },
        token
      );
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(settings) }, token);
      setNotice({ type: 'ok', text: 'Integration & notification settings saved securely.' });
      loadTabData();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleCreateBackup = async () => {
    await apiFetch('/api/admin/backups/create', { method: 'POST' }, token);
    setNotice({ type: 'ok', text: 'SQLite database backup snapshot created.' });
    loadTabData();
  };

  const waiters = staff.filter((s) => s.role === 'waiter' && s.is_active === 1);

  if (loading) {
    return <div className="p-8 text-sm text-stone-500">Loading Administrator Portal...</div>;
  }

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'menu', label: 'Menu & Dishes', icon: Utensils },
    { id: 'tables', label: 'Tables & QR Codes', icon: QrCode },
    { id: 'orders', label: 'Orders & KOTs', icon: BellRing },
    { id: 'staff', label: 'Staff & Roles', icon: Users },
    { id: 'reports', label: 'Sales & Tax Reports', icon: BarChart3 },
    { id: 'settings', label: 'Billing, WhatsApp & Siren', icon: Settings },
    { id: 'logs', label: 'Logs & DB Backups', icon: Database },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Admin Sidebar */}
      <aside className="lg:col-span-3 bg-white border border-stone-200 rounded-2xl p-3 space-y-1">
        <div className="px-3 py-2.5 border-b border-stone-100 mb-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-900">Admin Console</p>
          <p className="text-xs text-stone-500">Indraprastha Hotel Control</p>
        </div>
        {navItems.map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors text-left ${
                active ? 'bg-emerald-900 text-white' : 'text-stone-700 hover:bg-stone-100'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{label}</span>
            </button>
          );
        })}
      </aside>

      {/* Main Workspace */}
      <div className="lg:col-span-9 space-y-6">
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

        {/* TAB 1: MENU & CATEGORIES */}
        {tab === 'menu' && (
          <div className="space-y-6">
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-display font-bold text-emerald-950">Menu Categories</h2>
                <form onSubmit={handleAddCategory} className="flex gap-2">
                  <input
                    type="text"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    placeholder="New category name"
                    className="px-3 py-1.5 rounded-lg border border-stone-300 text-sm"
                  />
                  <button type="submit" className="px-3.5 py-1.5 rounded-lg bg-emerald-900 text-white text-xs font-semibold">
                    Add Category
                  </button>
                </form>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                {categories.map((c) => (
                  <div key={c.id} className="px-3 py-1.5 rounded-lg border border-stone-200 bg-[#FAF9F6] font-medium text-stone-800">
                    {c.name}
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-display font-bold text-emerald-950">Pure Vegetarian Dishes ({dishes.length})</h2>
                <button
                  type="button"
                  onClick={() =>
                    setEditingDish({
                      category_id: categories[0]?.id,
                      name: '',
                      description: '',
                      image_url: STUDIO_IMAGES[0].url,
                      original_price: 150,
                      discount_price: null,
                      prep_time_mins: 15,
                      is_available: 1,
                      is_special: 0,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold"
                >
                  <Plus className="w-4 h-4" />
                  Add Vegetarian Dish
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-stone-50 text-xs text-stone-500 border-b border-stone-200">
                    <tr>
                      <th className="text-left py-2.5 px-3 font-medium">Dish</th>
                      <th className="text-left py-2.5 px-3 font-medium">Category</th>
                      <th className="text-right py-2.5 px-3 font-medium">Price</th>
                      <th className="text-center py-2.5 px-3 font-medium">Available</th>
                      <th className="text-right py-2.5 px-3 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {dishes.map((dish) => (
                      <tr key={dish.id} className="hover:bg-stone-50/70">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <PureVegIcon className="w-3.5 h-3.5 shrink-0" />
                            <div>
                              <p className="font-medium text-stone-900">{dish.name}</p>
                              <p className="text-xs text-stone-500">{dish.prep_time_mins} mins</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-stone-600">{dish.category_name}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {dish.discount_price ? (
                            <>
                              <span className="font-bold text-emerald-900">{formatINR(dish.discount_price)}</span>
                              <span className="block text-xs text-stone-400 line-through">{formatINR(dish.original_price)}</span>
                            </>
                          ) : (
                            <span className="font-bold text-stone-900">{formatINR(dish.original_price)}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleDishAvailability(dish)}
                            className={`px-2.5 py-1 rounded text-xs font-semibold ${
                              dish.is_available === 1 ? 'bg-emerald-100 text-emerald-900' : 'bg-stone-200 text-stone-600'
                            }`}
                          >
                            {dish.is_available === 1 ? 'Available' : 'Unavailable'}
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => setEditingDish(dish)}
                            className="p-1.5 rounded-lg border border-stone-200 hover:bg-stone-100 text-stone-700"
                            title="Edit dish"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDish(dish.id)}
                            className="p-1.5 rounded-lg border border-red-200 hover:bg-red-50 text-red-700"
                            title="Delete dish"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: TABLES & QR CODES */}
        {tab === 'tables' && (
          <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-lg font-display font-bold text-emerald-950">Table & QR Code Management</h2>
                <p className="text-xs text-stone-500">Every table generates a unique QR code pointing directly to its digital menu.</p>
              </div>
              <form onSubmit={handleAddTable} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  required
                  value={newTableNumber}
                  onChange={(e) => setNewTableNumber(e.target.value)}
                  placeholder="Table 11"
                  className="px-3 py-2 rounded-lg border border-stone-300 text-sm w-28"
                />
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={newTableCap}
                  onChange={(e) => setNewTableCap(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-stone-300 text-sm w-20"
                  title="Seats"
                />
                <select
                  value={newTableWaiter}
                  onChange={(e) => setNewTableWaiter(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-stone-300 text-sm"
                >
                  <option value="">Assign Waiter (Optional)</option>
                  {waiters.map((w) => (
                    <option key={w.id} value={w.id}>{w.full_name}</option>
                  ))}
                </select>
                <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs font-semibold">
                  Add Table
                </button>
              </form>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {tables.map((t) => (
                <div key={t.id} className="border border-stone-200 rounded-xl p-4 flex items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-base font-display font-bold text-emerald-950">{t.table_number}</span>
                      <span className="text-xs text-stone-500">· {t.capacity} Seats · {t.status}</span>
                    </div>
                    <select
                      value={t.assigned_waiter_id || ''}
                      onChange={(e) => handleAssignWaiter(t.id, e.target.value)}
                      className="px-2.5 py-1 rounded-lg border border-stone-300 text-xs bg-white"
                    >
                      <option value="">Unassigned Waiter</option>
                      {waiters.map((w) => (
                        <option key={w.id} value={w.id}>{w.full_name}</option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenQr(t.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-800 text-emerald-900 hover:bg-emerald-50 text-xs font-semibold shrink-0"
                  >
                    <QrCode className="w-4 h-4" />
                    QR Code
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: ORDERS & KOTS */}
        {tab === 'orders' && (
          <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-5">
            <h2 className="text-lg font-display font-bold text-emerald-950">All Restaurant Orders & KOTs</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-stone-50 text-xs text-stone-500 border-b border-stone-200">
                  <tr>
                    <th className="text-left py-2.5 px-3">Order #</th>
                    <th className="text-left py-2.5 px-3">Table</th>
                    <th className="text-left py-2.5 px-3">Status</th>
                    <th className="text-left py-2.5 px-3">Payment</th>
                    <th className="text-right py-2.5 px-3">Total</th>
                    <th className="text-right py-2.5 px-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {orders.map((o) => (
                    <tr key={o.id}>
                      <td className="py-2.5 px-3 font-mono font-semibold">{o.order_number}</td>
                      <td className="py-2.5 px-3">{o.table_number}</td>
                      <td className="py-2.5 px-3">
                        <span className="text-xs font-semibold">{o.status}</span>
                        {o.cancel_reason && <span className="block text-xs text-red-600">{o.cancel_reason}</span>}
                      </td>
                      <td className="py-2.5 px-3 text-xs">{o.payment_status}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(o.total_amount)}</td>
                      <td className="py-2.5 px-3 text-right">
                        {o.status !== 'Cancelled' && o.payment_status !== 'Paid' && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(o)}
                            className="px-2.5 py-1 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold"
                          >
                            Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="pt-4 border-t border-stone-200">
              <h3 className="text-sm font-semibold text-stone-800 mb-3">Recent KOT Audit ({kots.length})</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {kots.slice(0, 12).map((k) => (
                  <div key={k.id} className="p-3 rounded-xl border border-stone-200 bg-[#FAF9F6]">
                    <p className="font-mono font-bold text-emerald-950">{k.kot_number} · {k.table_number}</p>
                    <p className="text-stone-600">{k.order_number} · {k.status}</p>
                    <p className="text-stone-500 mt-1">Waiter: {k.waiter_name}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: STAFF MANAGEMENT */}
        {tab === 'staff' && (
          <div className="space-y-6">
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <h2 className="text-lg font-display font-bold text-emerald-950">Create Staff Account</h2>
              <form onSubmit={handleCreateStaff} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <input
                  type="text"
                  required
                  value={staffForm.username}
                  onChange={(e) => setStaffForm({ ...staffForm, username: e.target.value })}
                  placeholder="Username (e.g. waiter2)"
                  className="px-3 py-2 rounded-lg border border-stone-300 text-sm"
                />
                <input
                  type="text"
                  required
                  value={staffForm.full_name}
                  onChange={(e) => setStaffForm({ ...staffForm, full_name: e.target.value })}
                  placeholder="Full Name"
                  className="px-3 py-2 rounded-lg border border-stone-300 text-sm"
                />
                <select
                  value={staffForm.role}
                  onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value as StaffRole })}
                  className="px-3 py-2 rounded-lg border border-stone-300 text-sm"
                >
                  <option value="waiter">Waiter</option>
                  <option value="kitchen">Kitchen Staff</option>
                  <option value="billing">Billing / POS Staff</option>
                  <option value="admin">Administrator</option>
                </select>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={staffForm.password}
                  onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
                  placeholder="Password (min 6 chars)"
                  className="px-3 py-2 rounded-lg border border-stone-300 text-sm"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold">
                  Create Account
                </button>
              </form>
            </div>

            <div className="bg-white border border-stone-200 rounded-2xl p-6">
              <h3 className="text-base font-display font-bold text-emerald-950 mb-4">Registered Staff Accounts</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-stone-50 text-xs text-stone-500 border-b border-stone-200">
                    <tr>
                      <th className="text-left py-2.5 px-3">Username</th>
                      <th className="text-left py-2.5 px-3">Full Name</th>
                      <th className="text-left py-2.5 px-3">Role</th>
                      <th className="text-center py-2.5 px-3">Status</th>
                      <th className="text-right py-2.5 px-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {staff.map((m) => (
                      <tr key={m.id}>
                        <td className="py-2.5 px-3 font-mono font-semibold">{m.username}</td>
                        <td className="py-2.5 px-3">{m.full_name}</td>
                        <td className="py-2.5 px-3 capitalize">{m.role}</td>
                        <td className="py-2.5 px-3 text-center">
                          <span className={`text-xs font-semibold ${m.is_active === 1 ? 'text-emerald-700' : 'text-stone-400'}`}>
                            {m.is_active === 1 ? 'Active' : 'Disabled'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleToggleStaffActive(m)}
                            className="px-3 py-1 rounded-lg border border-stone-300 text-xs font-semibold hover:bg-stone-50"
                          >
                            {m.is_active === 1 ? 'Disable' : 'Enable'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: SALES & TAX REPORTS */}
        {tab === 'reports' && reports && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-stone-200 rounded-2xl p-6">
              <div>
                <h2 className="text-lg font-display font-bold text-emerald-950">Sales, Payment & Billing Tax Reports</h2>
                <p className="text-xs text-stone-500">Tax calculations reflect synced figures from your configured billing software.</p>
              </div>
              <button
                type="button"
                onClick={() => apiDownloadBlob('/api/admin/reports/export.csv', 'indraprastha-sales-report.csv', token)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold"
              >
                <Download className="w-4 h-4" />
                Export Sales to CSV
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-stone-200 rounded-2xl p-5">
                <p className="text-xs text-stone-500">Today’s Collected Revenue</p>
                <p className="text-2xl font-mono font-bold text-emerald-950 mt-1 tabular-nums">
                  {formatINR(reports.todayStats.today_collected)}
                </p>
              </div>
              <div className="bg-white border border-stone-200 rounded-2xl p-5">
                <p className="text-xs text-stone-500">Today’s Orders</p>
                <p className="text-2xl font-mono font-bold text-stone-900 mt-1 tabular-nums">
                  {reports.todayStats.today_orders}
                </p>
              </div>
              <div className="bg-white border border-stone-200 rounded-2xl p-5">
                <p className="text-xs text-stone-500">Synced GST / Tax Today</p>
                <p className="text-2xl font-mono font-bold text-amber-700 mt-1 tabular-nums">
                  {formatINR(reports.todayStats.today_tax)}
                </p>
              </div>
              <div className="bg-white border border-stone-200 rounded-2xl p-5">
                <p className="text-xs text-stone-500">Cancelled Today</p>
                <p className="text-2xl font-mono font-bold text-red-700 mt-1 tabular-nums">
                  {reports.todayStats.today_cancelled}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-white border border-stone-200 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-emerald-950">Payment Methods Breakdown</h3>
                {reports.paymentBreakdown.length === 0 ? (
                  <p className="text-xs text-stone-500">No payments recorded yet.</p>
                ) : (
                  <div className="divide-y divide-stone-100 text-sm">
                    {reports.paymentBreakdown.map((p) => (
                      <div key={p.method} className="py-2 flex justify-between">
                        <span>{p.method} ({p.count} txns)</span>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(p.total)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white border border-stone-200 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-emerald-950">Daily Revenue</h3>
                {reports.dailyRevenue.length === 0 ? (
                  <p className="text-xs text-stone-500">No order revenue yet.</p>
                ) : (
                  <div className="divide-y divide-stone-100 text-sm">
                    {reports.dailyRevenue.map((d) => (
                      <div key={d.day} className="py-2 flex justify-between">
                        <span className="font-mono">{d.day} ({d.order_count} orders)</span>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(d.revenue)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: INTEGRATIONS & SIREN SETTINGS */}
        {tab === 'settings' && (
          <form onSubmit={handleSaveSettings} className="space-y-6">
            {/* Existing Billing Software Integration */}
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-emerald-950">
                <Shield className="w-5 h-5" />
                <h2 className="text-lg font-display font-bold">Existing Billing Software Integration</h2>
              </div>
              <p className="text-xs text-stone-600 leading-relaxed">
                This POS delegates tax/GST calculations and final bill numbering to your existing billing software. If your billing software provides a REST API (e.g., Petpooja, Posist, Zoho Books, Marg Cloud, or custom API), enter its endpoint and key below. If it is desktop-only without an API (e.g., offline Tally/local POS), choose <strong>Desktop Bridge / Tally XML Export</strong> to export standardized vouchers without replacing your billing software.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Billing Software Name</label>
                  <input
                    type="text"
                    value={settings.billing_provider_name}
                    onChange={(e) => setSettings({ ...settings, billing_provider_name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Supported Integration Mode</label>
                  <select
                    value={settings.billing_integration_mode}
                    onChange={(e) => setSettings({ ...settings, billing_integration_mode: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  >
                    <option value="rest_api">Official REST API / Webhook</option>
                    <option value="desktop_bridge">Desktop Bridge / Tally XML Export</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">API Base URL (HTTPS)</label>
                  <input
                    type="url"
                    value={settings.billing_api_base_url}
                    onChange={(e) => setSettings({ ...settings, billing_api_base_url: e.target.value })}
                    placeholder="https://api.yourbillingsoftware.com/v1"
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    API Key / Token {settings.has_billing_api_key ? `(Saved: ${settings.billing_api_key_masked})` : ''}
                  </label>
                  <input
                    type="password"
                    value={settings.billing_api_key}
                    onChange={(e) => setSettings({ ...settings, billing_api_key: e.target.value })}
                    placeholder={settings.has_billing_api_key ? 'Leave blank to keep existing key' : 'Enter API key'}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  />
                </div>
              </div>
            </div>

            {/* Official WhatsApp Business Cloud API */}
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <h2 className="text-lg font-display font-bold text-emerald-950">WhatsApp Business Cloud API Configuration</h2>
              <p className="text-xs text-stone-600">
                Uses the official Meta Graph API v21.0. Access tokens are stored strictly on the server and never exposed to the browser.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex items-center gap-2 text-sm font-medium text-stone-800 md:col-span-2">
                  <input
                    type="checkbox"
                    checked={settings.whatsapp_enabled}
                    onChange={(e) => setSettings({ ...settings, whatsapp_enabled: e.target.checked })}
                  />
                  Enable WhatsApp Business API Notifications
                </label>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-stone-700">Restaurant WhatsApp Number (with country code)</label>
                    {settings.whatsapp_restaurant_number.trim() && (
                      <a
                        href={buildWhatsAppUrl(
                          settings.whatsapp_restaurant_number,
                          'Hello from Indraprastha Hotel — Pure Vegetarian Hotel.'
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:underline"
                      >
                        <MessageCircle className="w-3 h-3" />
                        Open WhatsApp Chat
                      </a>
                    )}
                  </div>
                  <input
                    type="text"
                    value={settings.whatsapp_restaurant_number}
                    onChange={(e) => setSettings({ ...settings, whatsapp_restaurant_number: e.target.value })}
                    placeholder="e.g. 919876543210"
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Meta Phone Number ID (Numeric ID from Meta App Dashboard)
                  </label>
                  <input
                    type="text"
                    value={settings.whatsapp_phone_number_id}
                    onChange={(e) => setSettings({ ...settings, whatsapp_phone_number_id: e.target.value })}
                    placeholder="e.g. 412345678901234"
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">WhatsApp Business Account ID</label>
                  <input
                    type="text"
                    value={settings.whatsapp_business_account_id}
                    onChange={(e) => setSettings({ ...settings, whatsapp_business_account_id: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Permanent Access Token {settings.has_whatsapp_token ? `(Saved: ${settings.whatsapp_access_token_masked})` : ''}
                  </label>
                  <input
                    type="password"
                    value={settings.whatsapp_access_token}
                    onChange={(e) => setSettings({ ...settings, whatsapp_access_token: e.target.value })}
                    placeholder={settings.has_whatsapp_token ? 'Leave blank to keep existing token' : 'Enter Meta Graph API token'}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  />
                </div>
              </div>
            </div>

            {/* Siren & Alert Settings */}
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-display font-bold text-emerald-950">Staff Siren & Alert Settings</h2>
                <button
                  type="button"
                  onClick={() => {
                    unlockStaffAudio();
                    playStaffSiren(settings.siren_sound_style);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-amber-500 text-amber-800 text-xs font-semibold hover:bg-amber-50"
                >
                  Test Siren Sound
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
                <label className="flex items-center gap-2 text-sm font-medium text-stone-800">
                  <input
                    type="checkbox"
                    checked={settings.siren_enabled}
                    onChange={(e) => setSettings({ ...settings, siren_enabled: e.target.checked })}
                  />
                  Enable Staff Sirens (Waiter/Kitchen/Admin)
                </label>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Alert Tone Style</label>
                  <select
                    value={settings.siren_sound_style}
                    onChange={(e) => setSettings({ ...settings, siren_sound_style: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  >
                    <option value="classic_siren">Classic Loud Siren</option>
                    <option value="kitchen_bell">Kitchen Service Bell</option>
                    <option value="urgent_chime">Urgent Three-Tone Chime</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Repeat Interval (Seconds)</label>
                  <input
                    type="number"
                    min={4}
                    max={120}
                    value={settings.siren_repeat_seconds}
                    onChange={(e) => setSettings({ ...settings, siren_repeat_seconds: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm font-mono"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              className="px-6 py-3 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold"
            >
              Save All Configuration Settings
            </button>
          </form>
        )}

        {/* TAB 7: LOGS & DATABASE BACKUPS */}
        {tab === 'logs' && logsData && (
          <div className="space-y-6">
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-display font-bold text-emerald-950">Database Backups</h2>
                  <p className="text-xs text-stone-500">Create full SQLite snapshots of orders, bills, menu, and audit history.</p>
                </div>
                <button
                  type="button"
                  onClick={handleCreateBackup}
                  className="px-4 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold"
                >
                  Create SQLite Backup Now
                </button>
              </div>
              <div className="divide-y divide-stone-100 text-xs">
                {logsData.backups.length === 0 ? (
                  <p className="text-stone-500 py-3">No backups created yet.</p>
                ) : (
                  logsData.backups.map((b) => (
                    <div key={b.id} className="py-2.5 flex items-center justify-between">
                      <div>
                        <p className="font-mono font-semibold text-stone-900">{b.filename}</p>
                        <p className="text-stone-500">{(b.size_bytes / 1024).toFixed(1)} KB · By {b.created_by} · {b.created_at}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => apiDownloadBlob(`/api/admin/backups/${encodeURIComponent(b.filename)}/download`, b.filename, token)}
                        className="px-3 py-1.5 rounded-lg border border-stone-300 font-semibold hover:bg-stone-50"
                      >
                        Download .db
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-3">
              <h3 className="text-base font-display font-bold text-emerald-950">WhatsApp Dispatch Logs</h3>
              <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
                {logsData.whatsappLogs.length === 0 ? (
                  <p className="text-stone-500">No WhatsApp messages logged yet.</p>
                ) : (
                  logsData.whatsappLogs.map((w) => (
                    <div key={String(w.id)} className="p-3 rounded-xl border border-stone-200 bg-[#FAF9F6]">
                      <div className="flex justify-between font-semibold">
                        <span>To: {String(w.recipient_phone)} ({String(w.message_type)})</span>
                        <span className="uppercase">{String(w.delivery_status)}</span>
                      </div>
                      <p className="text-stone-600 mt-1 whitespace-pre-line">{String(w.payload_preview)}</p>
                      {Boolean(w.error_detail) && <p className="text-amber-700 mt-1">{String(w.error_detail)}</p>}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-3">
              <h3 className="text-base font-display font-bold text-emerald-950">Billing & Admin Audit Trail</h3>
              <div className="divide-y divide-stone-100 max-h-64 overflow-y-auto text-xs">
                {logsData.auditLogs.map((a) => (
                  <div key={String(a.id)} className="py-2 flex justify-between gap-4">
                    <span>
                      <strong className="font-mono">{String(a.action)}</strong> by {String(a.username)} ({String(a.role)}) — {String(a.details)}
                    </span>
                    <span className="font-mono text-stone-400 shrink-0">{String(a.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Dish Modal */}
      {editingDish && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-bold text-emerald-950">
                {editingDish.id ? 'Edit Pure Veg Dish' : 'Add Pure Veg Dish'}
              </h3>
              <button type="button" onClick={() => setEditingDish(null)} className="p-1 text-stone-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveDish} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Category</label>
                <select
                  value={editingDish.category_id || categories[0]?.id}
                  onChange={(e) => setEditingDish({ ...editingDish, category_id: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Dish Name</label>
                <input
                  type="text"
                  required
                  value={editingDish.name || ''}
                  onChange={(e) => setEditingDish({ ...editingDish, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={editingDish.description || ''}
                  onChange={(e) => setEditingDish({ ...editingDish, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Original Price (₹)</label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={editingDish.original_price || ''}
                    onChange={(e) => setEditingDish({ ...editingDish, original_price: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Discount Price (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={editingDish.discount_price ?? ''}
                    onChange={(e) =>
                      setEditingDish({
                        ...editingDish,
                        discount_price: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Prep Time (min)</label>
                  <input
                    type="number"
                    min={1}
                    value={editingDish.prep_time_mins || 15}
                    onChange={(e) => setEditingDish({ ...editingDish, prep_time_mins: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-stone-700">Food Image (Upload or Select Preset)</label>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-stone-300 text-xs font-semibold cursor-pointer hover:bg-stone-50">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingImg ? 'Uploading...' : 'Upload Photo'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleUploadImage(file);
                      }}
                    />
                  </label>
                  <select
                    value={editingDish.image_url || ''}
                    onChange={(e) => setEditingDish({ ...editingDish, image_url: e.target.value })}
                    className="flex-1 px-2.5 py-2 rounded-lg border border-stone-300 text-xs"
                  >
                    <option value="">Culinary Card Illustration</option>
                    {STUDIO_IMAGES.map((img) => (
                      <option key={img.url} value={img.url}>{img.label}</option>
                    ))}
                    {editingDish.image_url &&
                      !STUDIO_IMAGES.some((i) => i.url === editingDish.image_url) && (
                        <option value={editingDish.image_url}>Uploaded Custom Image</option>
                      )}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-stone-700">
                <input
                  type="checkbox"
                  checked={editingDish.is_special === 1}
                  onChange={(e) => setEditingDish({ ...editingDish, is_special: e.target.checked ? 1 : 0 })}
                />
                Mark as Chef’s Special
              </label>

              <button type="submit" className="w-full py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold">
                Save Vegetarian Dish
              </button>
            </form>
          </div>
        </div>
      )}

      {/* QR Code Modal */}
      {qrPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-6 text-center space-y-4">
            <div className="flex items-center justify-between no-print">
              <span className="text-xs font-semibold text-stone-500">Table QR Standee</span>
              <button type="button" onClick={() => setQrPreview(null)} className="p-1 text-stone-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <h3 className="text-xl font-display font-bold text-emerald-950">Indraprastha Hotel</h3>
              <p className="text-xs text-stone-500">Scan to Order · {qrPreview.tableNumber}</p>
            </div>
            <img src={qrPreview.qrDataUrl} alt={`QR code for ${qrPreview.tableNumber}`} className="w-56 h-56 mx-auto border border-stone-200 rounded-xl p-2" />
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

      {/* Cancel Order Reason Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 space-y-4">
            <h3 className="text-lg font-display font-bold text-red-900">Cancel Order {cancelTarget.order_number}</h3>
            <form onSubmit={handleCancelOrder} className="space-y-3">
              <textarea
                required
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Enter mandatory cancellation reason..."
                className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setCancelTarget(null)}
                  className="flex-1 py-2.5 rounded-xl border border-stone-300 text-sm font-medium"
                >
                  Keep Order
                </button>
                <button type="submit" className="flex-1 py-2.5 rounded-xl bg-red-700 text-white text-sm font-semibold">
                  Confirm Cancellation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
