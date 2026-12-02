import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BellRing,
  Check,
  CheckCircle2,
  Database,
  Download,
  Edit3,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Star,
  Store,
  Trash2,
  Upload,
  Users,
  Utensils,
  X,
} from 'lucide-react';
import type { Category, Dish, KotRecord, OrderRecord, RestaurantTable, ServiceRequest, StaffRole } from '../types.ts';
import { apiDownloadBlob, apiFetch, buildWhatsAppUrl, formatINR, resolveAssetUrl } from '../utils/api.ts';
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
  { label: 'Kanchipuram Idli Vada', url: '/src/assets/images/dish_idli_vada_1796217585150.jpg' },
  { label: 'Paneer Tikka Masala', url: '/src/assets/images/dish_paneer_tikka_masala_1796213088680.jpg' },
  { label: 'Dal Makhani & Garlic Naan', url: '/src/assets/images/dish_dal_naan_1796217585082.jpg' },
  { label: 'Subz Dum Handi Biryani', url: '/src/assets/images/dish_veg_biryani_1796217585898.jpg' },
  { label: 'Veg Hakka Noodles', url: '/src/assets/images/dish_veg_hakka_noodles_1796213089672.jpg' },
  { label: 'Chilli Paneer & Manchurian', url: '/src/assets/images/dish_chilli_paneer_1796217604965.jpg' },
  { label: 'Samosa & Chaat Platter', url: '/src/assets/images/dish_samosa_chaat_1796213089306.jpg' },
  { label: 'Filter Coffee & Masala Chai', url: '/src/assets/images/dish_filter_coffee_1796217584496.jpg' },
  { label: 'Mint Pudina Shikanji', url: '/src/assets/images/dish_mint_shikanji_1796217585909.jpg' },
  { label: 'Gulab Jamun & Kesar Lassi', url: '/src/assets/images/dish_gulab_jamun_lassi_1796213089617.jpg' },
  { label: 'Warm Moong Dal Halwa', url: '/src/assets/images/dish_moong_halwa_1796217586592.jpg' },
  { label: 'Dakshin Banana Leaf Bhojanam', url: '/src/assets/images/dish_banana_bhojanam_1796217605818.jpg' },
];

const ALL_PERMISSIONS = [
  { key: 'menu:write', label: 'Edit Menu & Dishes' },
  { key: 'tables:write', label: 'Manage Tables & QR' },
  { key: 'orders:cancel', label: 'Cancel Orders' },
  { key: 'pos:discount', label: 'Apply POS Discounts' },
  { key: 'pos:split', label: 'Split / Merge Bills' },
  { key: 'reports:read', label: 'View Sales Reports' },
  { key: 'settings:write', label: 'Change System Settings' },
  { key: 'backups:create', label: 'Create DB Backups' },
];

function parsePermissions(json: string): string[] {
  try {
    const parsed = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function AdminDashboard({ token, refreshSignal }: AdminDashboardProps) {
  const [tab, setTab] = useState<AdminTab>('menu');
  const [categories, setCategories] = useState<Category[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [kots, setKots] = useState<KotRecord[]>([]);
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Menu form & filter states
  const [newCatName, setNewCatName] = useState('');
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [editingCatName, setEditingCatName] = useState('');
  const [dishSearch, setDishSearch] = useState('');
  const [dishCategoryFilter, setDishCategoryFilter] = useState<string>('all');
  const [dishAvailabilityFilter, setDishAvailabilityFilter] = useState<'all' | 'available' | 'unavailable'>('all');
  const [editingDish, setEditingDish] = useState<Partial<Dish> | null>(null);
  const [uploadingImg, setUploadingImg] = useState(false);

  // Table & QR states
  const [newTableNumber, setNewTableNumber] = useState('');
  const [newTableCap, setNewTableCap] = useState('4');
  const [newTableWaiter, setNewTableWaiter] = useState('');
  const [qrPreview, setQrPreview] = useState<{ tableNumber: string; menuUrl: string; qrDataUrl: string } | null>(null);
  const [allQrOpen, setAllQrOpen] = useState(false);
  const [allTableQrs, setAllTableQrs] = useState<Array<{ id: number; tableNumber: string; capacity: number; menuUrl: string; qrDataUrl: string }>>([]);

  // Order & service filters / cancel state
  const [orderSearch, setOrderSearch] = useState('');
  const [orderFilter, setOrderFilter] = useState<'all' | 'active' | 'completed' | 'cancelled'>('all');
  const [cancelTarget, setCancelTarget] = useState<OrderRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Staff creation & editing state
  const [staffForm, setStaffForm] = useState({
    username: '',
    full_name: '',
    password: '',
    role: 'waiter' as StaffRole,
  });
  const [editingStaff, setEditingStaff] = useState<{
    id: number;
    username: string;
    full_name: string;
    role: StaffRole;
    password: string;
    permissions: string[];
  } | null>(null);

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

  // Settings state & diagnostics
  const [testingBilling, setTestingBilling] = useState(false);
  const [testingWhatsapp, setTestingWhatsapp] = useState(false);
  const [settings, setSettings] = useState({
    restaurant_name: 'Indraprastha Hotel',
    restaurant_tagline: 'Pure Vegetarian Hotel · 100% Vegetarian Kitchen',
    restaurant_gstin: '',
    restaurant_address: 'Heritage Dining Hall, Pure Vegetarian Hospitality',
    restaurant_upi_id: '',
    qr_ordering_enabled: true,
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
        serviceRequests?: ServiceRequest[];
      }>('/api/admin/overview', {}, token);
      setCategories(data.categories);
      setDishes(data.dishes);
      setTables(data.tables);
      setStaff(data.staff);
      setOrders(data.orders);
      setKots(data.kots);
      setServiceRequests(data.serviceRequests || []);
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

  const filteredDishes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    return dishes.filter((d) => {
      if (dishCategoryFilter !== 'all' && String(d.category_id) !== dishCategoryFilter) return false;
      if (dishAvailabilityFilter === 'available' && d.is_available !== 1) return false;
      if (dishAvailabilityFilter === 'unavailable' && d.is_available === 1) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.category_name.toLowerCase().includes(q)
      );
    });
  }, [dishes, dishSearch, dishCategoryFilter, dishAvailabilityFilter]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      if (orderFilter === 'active' && (o.status === 'Cancelled' || o.status === 'Completed')) return false;
      if (orderFilter === 'completed' && o.status !== 'Completed') return false;
      if (orderFilter === 'cancelled' && o.status !== 'Cancelled') return false;
      if (!q) return true;
      return (
        o.order_number.toLowerCase().includes(q) ||
        o.table_number.toLowerCase().includes(q) ||
        (o.waiter_name || '').toLowerCase().includes(q)
      );
    });
  }, [orders, orderSearch, orderFilter]);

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

  const handleToggleDishSpecial = async (dish: Dish) => {
    await apiFetch(
      `/api/admin/dishes/${dish.id}`,
      { method: 'PUT', body: JSON.stringify({ is_special: dish.is_special === 1 ? 0 : 1 }) },
      token
    );
    loadOverview();
  };

  const handleDeleteDish = async (id: number) => {
    try {
      const res = await apiFetch<{ ok: boolean; archived?: boolean }>(`/api/admin/dishes/${id}`, { method: 'DELETE' }, token);
      setNotice({
        type: 'ok',
        text: res.archived
          ? 'Dish has historical orders and was marked unavailable instead of permanently deleted.'
          : 'Dish removed from menu.',
      });
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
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
      setNotice({ type: 'ok', text: 'Category added.' });
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleRenameCategory = async (id: number) => {
    if (!editingCatName.trim()) return;
    try {
      await apiFetch(
        `/api/admin/categories/${id}`,
        { method: 'PUT', body: JSON.stringify({ name: editingCatName.trim() }) },
        token
      );
      setEditingCatId(null);
      setEditingCatName('');
      setNotice({ type: 'ok', text: 'Category renamed.' });
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleToggleCategoryActive = async (cat: Category) => {
    try {
      await apiFetch(
        `/api/admin/categories/${cat.id}`,
        { method: 'PUT', body: JSON.stringify({ is_active: cat.is_active === 1 ? 0 : 1 }) },
        token
      );
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleDeleteCategory = async (cat: Category) => {
    try {
      await apiFetch(`/api/admin/categories/${cat.id}`, { method: 'DELETE' }, token);
      setNotice({ type: 'ok', text: `Category "${cat.name}" deleted.` });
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

  const handleUpdateTable = async (
    tableId: number,
    patch: { assigned_waiter_id?: number | null; status?: RestaurantTable['status']; capacity?: number }
  ) => {
    try {
      const current = tables.find((t) => t.id === tableId);
      await apiFetch(
        `/api/admin/tables/${tableId}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            assigned_waiter_id:
              patch.assigned_waiter_id !== undefined ? patch.assigned_waiter_id : current?.assigned_waiter_id ?? null,
            status: patch.status ?? current?.status,
            capacity: patch.capacity ?? current?.capacity,
          }),
        },
        token
      );
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleRotateTableQr = async (table: RestaurantTable) => {
    try {
      await apiFetch(`/api/admin/tables/${table.id}/regenerate-qr`, { method: 'POST' }, token);
      setNotice({ type: 'ok', text: `New unique QR token issued for ${table.table_number}.` });
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleDeleteTable = async (table: RestaurantTable) => {
    try {
      await apiFetch(`/api/admin/tables/${table.id}`, { method: 'DELETE' }, token);
      setNotice({ type: 'ok', text: `${table.table_number} removed.` });
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleOpenQr = async (tableId: number) => {
    const qr = await apiFetch<{ tableNumber: string; menuUrl: string; qrDataUrl: string }>(
      `/api/admin/tables/${tableId}/qr`,
      {},
      token
    );
    setQrPreview(qr);
  };

  const handleOpenAllQrs = async () => {
    setAllQrOpen(true);
    try {
      const res = await apiFetch<{
        tables: Array<{ id: number; tableNumber: string; capacity: number; menuUrl: string; qrDataUrl: string }>;
      }>('/api/public/tables/qr-all');
      setAllTableQrs(res.tables);
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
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

  const handleServiceRequestStatus = async (reqId: number, status: 'Acknowledged' | 'Completed') => {
    try {
      await apiFetch(
        `/api/waiter/service-requests/${reqId}`,
        { method: 'PATCH', body: JSON.stringify({ status }) },
        token
      );
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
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

  const handleSaveStaffEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    try {
      const payload: Record<string, unknown> = {
        full_name: editingStaff.full_name,
        role: editingStaff.role,
        permissions: editingStaff.permissions,
      };
      if (editingStaff.password.trim().length >= 6) {
        payload.password = editingStaff.password.trim();
      }
      await apiFetch(`/api/admin/staff/${editingStaff.id}`, { method: 'PUT', body: JSON.stringify(payload) }, token);
      setEditingStaff(null);
      setNotice({ type: 'ok', text: 'Staff profile & permissions updated.' });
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

  const handleDeleteStaff = async (member: StaffMember) => {
    try {
      const res = await apiFetch<{ ok: boolean; deactivated?: boolean }>(`/api/admin/staff/${member.id}`, { method: 'DELETE' }, token);
      setNotice({
        type: 'ok',
        text: res.deactivated
          ? `${member.full_name} has historical orders/payments and was deactivated.`
          : `${member.full_name} removed.`,
      });
      loadOverview();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(settings) }, token);
      setNotice({ type: 'ok', text: 'Restaurant, integration & notification settings saved securely.' });
      loadTabData();
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    }
  };

  const handleTestBilling = async () => {
    setTestingBilling(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/admin/settings/test-billing', { method: 'POST' }, token);
      setNotice({ type: res.ok ? 'ok' : 'err', text: res.message });
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setTestingBilling(false);
    }
  };

  const handleTestWhatsapp = async () => {
    setTestingWhatsapp(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/admin/settings/test-whatsapp', { method: 'POST' }, token);
      setNotice({ type: res.ok ? 'ok' : 'err', text: res.message });
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message });
    } finally {
      setTestingWhatsapp(false);
    }
  };

  const handleCreateBackup = async () => {
    await apiFetch('/api/admin/backups/create', { method: 'POST' }, token);
    setNotice({ type: 'ok', text: 'SQLite database backup snapshot created.' });
    loadTabData();
  };

  const waiters = staff.filter((s) => s.role === 'waiter' && s.is_active === 1);
  const occupiedTables = tables.filter((t) => t.status !== 'vacant').length;
  const activeOrdersCount = orders.filter((o) => o.status !== 'Cancelled' && o.status !== 'Completed').length;
  const pendingKotsCount = kots.filter((k) => ['New Order', 'Accepted', 'Preparing'].includes(k.status)).length;
  const pendingServiceCount = serviceRequests.filter((sr) => sr.status !== 'Completed').length;
  const availableDishesCount = dishes.filter((d) => d.is_available === 1).length;

  if (loading) {
    return <div className="p-8 text-sm text-stone-500">Loading Administrator Portal...</div>;
  }

  const navItems: Array<{ id: AdminTab; label: string; badge?: number; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'menu', label: 'Menu & Dishes', badge: dishes.length, icon: Utensils },
    { id: 'tables', label: 'Tables & QR Codes', badge: tables.length, icon: QrCode },
    { id: 'orders', label: 'Orders, KOTs & Calls', badge: activeOrdersCount + pendingServiceCount || undefined, icon: BellRing },
    { id: 'staff', label: 'Staff & Roles', badge: staff.length, icon: Users },
    { id: 'reports', label: 'Sales & Tax Reports', icon: BarChart3 },
    { id: 'settings', label: 'Hotel, Billing & WhatsApp', icon: Settings },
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
        {navItems.map(({ id, label, badge, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors text-left ${
                active ? 'bg-emerald-900 text-white' : 'text-stone-700 hover:bg-stone-100'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </span>
              {badge !== undefined && (
                <span
                  className={`text-[11px] font-mono px-1.5 py-0.5 rounded tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-stone-100 text-stone-600'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </aside>

      {/* Main Workspace */}
      <div className="lg:col-span-9 space-y-6">
        {/* Live KPI Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-white border border-stone-200 rounded-xl p-3.5">
            <p className="text-[11px] text-stone-500">Pure Veg Dishes</p>
            <p className="text-xl font-mono font-bold text-emerald-950 tabular-nums mt-0.5">
              {availableDishesCount}
              <span className="text-xs font-normal text-stone-400">/{dishes.length}</span>
            </p>
          </div>
          <div className="bg-white border border-stone-200 rounded-xl p-3.5">
            <p className="text-[11px] text-stone-500">Active Tables</p>
            <p className="text-xl font-mono font-bold text-emerald-950 tabular-nums mt-0.5">
              {occupiedTables}
              <span className="text-xs font-normal text-stone-400">/{tables.length}</span>
            </p>
          </div>
          <div className="bg-white border border-stone-200 rounded-xl p-3.5">
            <p className="text-[11px] text-stone-500">Live Orders</p>
            <p className="text-xl font-mono font-bold text-amber-700 tabular-nums mt-0.5">{activeOrdersCount}</p>
          </div>
          <div className="bg-white border border-stone-200 rounded-xl p-3.5">
            <p className="text-[11px] text-stone-500">Kitchen KOTs</p>
            <p className="text-xl font-mono font-bold text-stone-900 tabular-nums mt-0.5">{pendingKotsCount}</p>
          </div>
          <div className="bg-white border border-stone-200 rounded-xl p-3.5">
            <p className="text-[11px] text-stone-500">Waiter Calls</p>
            <p className={`text-xl font-mono font-bold tabular-nums mt-0.5 ${pendingServiceCount > 0 ? 'text-red-700' : 'text-stone-900'}`}>
              {pendingServiceCount}
            </p>
          </div>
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

        {/* TAB 1: MENU & CATEGORIES */}
        {tab === 'menu' && (
          <div className="space-y-6">
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-display font-bold text-emerald-950">Menu Categories ({categories.length})</h2>
                  <p className="text-xs text-stone-500">Create, rename, hide, or remove food categories.</p>
                </div>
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
                  <div
                    key={c.id}
                    className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-2 ${
                      c.is_active === 1 ? 'border-stone-200 bg-[#FAF9F6] text-stone-800' : 'border-stone-200 bg-stone-100 text-stone-400'
                    }`}
                  >
                    {editingCatId === c.id ? (
                      <>
                        <input
                          type="text"
                          value={editingCatName}
                          onChange={(e) => setEditingCatName(e.target.value)}
                          className="px-2 py-0.5 rounded border border-stone-300 bg-white text-xs text-stone-900 w-32"
                        />
                        <button
                          type="button"
                          onClick={() => handleRenameCategory(c.id)}
                          className="text-emerald-800 hover:text-emerald-950"
                          title="Save category name"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCatId(null)}
                          className="text-stone-500 hover:text-stone-800"
                          title="Cancel"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="font-medium">{c.name}</span>
                        <button
                          type="button"
                          onClick={() => handleToggleCategoryActive(c)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            c.is_active === 1 ? 'bg-emerald-100 text-emerald-900' : 'bg-stone-200 text-stone-600'
                          }`}
                          title="Toggle visibility"
                        >
                          {c.is_active === 1 ? 'Active' : 'Hidden'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCatId(c.id);
                            setEditingCatName(c.name);
                          }}
                          className="text-stone-500 hover:text-emerald-900"
                          title="Rename category"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCategory(c)}
                          className="text-stone-400 hover:text-red-700"
                          title="Delete empty category"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-display font-bold text-emerald-950">
                  Pure Vegetarian Dishes ({filteredDishes.length} of {dishes.length})
                </h2>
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-2.5" />
                  <input
                    type="search"
                    value={dishSearch}
                    onChange={(e) => setDishSearch(e.target.value)}
                    placeholder="Filter dishes by name..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-stone-300 text-xs"
                  />
                </div>
                <select
                  value={dishCategoryFilter}
                  onChange={(e) => setDishCategoryFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-stone-300 text-xs bg-white"
                >
                  <option value="all">All Categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={String(c.id)}>{c.name}</option>
                  ))}
                </select>
                <select
                  value={dishAvailabilityFilter}
                  onChange={(e) => setDishAvailabilityFilter(e.target.value as 'all' | 'available' | 'unavailable')}
                  className="px-3 py-1.5 rounded-lg border border-stone-300 text-xs bg-white"
                >
                  <option value="all">All Availability</option>
                  <option value="available">Available Only</option>
                  <option value="unavailable">Unavailable Only</option>
                </select>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-stone-50 text-xs text-stone-500 border-b border-stone-200">
                    <tr>
                      <th className="text-left py-2.5 px-3 font-medium">Dish</th>
                      <th className="text-left py-2.5 px-3 font-medium">Category</th>
                      <th className="text-right py-2.5 px-3 font-medium">Price</th>
                      <th className="text-center py-2.5 px-3 font-medium">Special</th>
                      <th className="text-center py-2.5 px-3 font-medium">Available</th>
                      <th className="text-right py-2.5 px-3 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {filteredDishes.map((dish) => (
                      <tr key={dish.id} className="hover:bg-stone-50/70">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-3">
                            <div className="w-14 h-10 rounded-lg overflow-hidden border border-stone-200 bg-stone-100 shrink-0 flex items-center justify-center">
                              {dish.image_url ? (
                                <img
                                  src={resolveAssetUrl(dish.image_url)}
                                  alt={dish.name}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <Utensils className="w-4 h-4 text-stone-400" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <PureVegIcon className="w-3.5 h-3.5 shrink-0" />
                                <p className="font-medium text-stone-900 truncate">{dish.name}</p>
                              </div>
                              <p className="text-xs text-stone-500">{dish.prep_time_mins} mins</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-stone-600 text-xs">{dish.category_name}</td>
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
                            onClick={() => handleToggleDishSpecial(dish)}
                            className={`p-1.5 rounded-lg border ${
                              dish.is_special === 1
                                ? 'bg-amber-50 border-amber-300 text-amber-700'
                                : 'border-stone-200 text-stone-400 hover:text-stone-700'
                            }`}
                            title={dish.is_special === 1 ? "Chef's Special (click to unset)" : "Mark as Chef's Special"}
                          >
                            <Star className={`w-3.5 h-3.5 ${dish.is_special === 1 ? 'fill-amber-500' : ''}`} />
                          </button>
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
                        <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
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
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenAllQrs}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-800 text-emerald-900 hover:bg-emerald-50 text-xs font-semibold"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print All Table QRs
                </button>
              </div>
            </div>

            <form onSubmit={handleAddTable} className="flex flex-wrap items-center gap-2 p-4 rounded-xl bg-[#FAF9F6] border border-stone-200">
              <input
                type="text"
                required
                value={newTableNumber}
                onChange={(e) => setNewTableNumber(e.target.value)}
                placeholder="Table 11"
                className="px-3 py-2 rounded-lg border border-stone-300 bg-white text-sm w-32"
              />
              <input
                type="number"
                min={1}
                max={20}
                value={newTableCap}
                onChange={(e) => setNewTableCap(e.target.value)}
                className="px-3 py-2 rounded-lg border border-stone-300 bg-white text-sm w-24"
                title="Seats"
              />
              <select
                value={newTableWaiter}
                onChange={(e) => setNewTableWaiter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-stone-300 bg-white text-sm"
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

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {tables.map((t) => (
                <div key={t.id} className="border border-stone-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <span className="text-base font-display font-bold text-emerald-950">{t.table_number}</span>
                      <span className="text-xs text-stone-500 ml-2 font-mono">{t.qr_token}</span>
                    </div>
                    <select
                      value={t.status}
                      onChange={(e) => handleUpdateTable(t.id, { status: e.target.value as RestaurantTable['status'] })}
                      className={`px-2 py-1 rounded-lg border text-xs font-semibold capitalize ${
                        t.status === 'vacant'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : t.status === 'billing'
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-stone-100 border-stone-300 text-stone-900'
                      }`}
                    >
                      <option value="vacant">vacant</option>
                      <option value="occupied">occupied</option>
                      <option value="billing">billing</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={t.assigned_waiter_id || ''}
                      onChange={(e) =>
                        handleUpdateTable(t.id, { assigned_waiter_id: e.target.value ? Number(e.target.value) : null })
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-stone-300 text-xs bg-white"
                    >
                      <option value="">Unassigned Waiter</option>
                      {waiters.map((w) => (
                        <option key={w.id} value={w.id}>{w.full_name}</option>
                      ))}
                    </select>

                    <select
                      value={t.capacity}
                      onChange={(e) => handleUpdateTable(t.id, { capacity: Number(e.target.value) })}
                      className="px-2.5 py-1.5 rounded-lg border border-stone-300 text-xs bg-white"
                    >
                      {[2, 4, 6, 8, 10, 12].map((cap) => (
                        <option key={cap} value={cap}>{cap} Seats</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleOpenQr(t.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-800 text-emerald-900 hover:bg-emerald-50 text-xs font-semibold"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      View QR
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleRotateTableQr(t)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-300 text-stone-700 hover:bg-stone-50 text-xs font-medium"
                        title="Generate new QR token"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Rotate QR
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTable(t)}
                        className="p-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50"
                        title="Delete unused table"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: ORDERS, KOTS & SERVICE CALLS */}
        {tab === 'orders' && (
          <div className="space-y-6">
            {/* Live Service Requests Monitor */}
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-display font-bold text-emerald-950">Table Service & Waiter Requests</h2>
                  <p className="text-xs text-stone-500">Live guest requests for drinking water, cutlery, bill, or waiter assistance.</p>
                </div>
                <span className="text-xs font-mono font-semibold text-stone-500">{serviceRequests.length} total</span>
              </div>

              {serviceRequests.length === 0 ? (
                <p className="text-xs text-stone-500">No table service requests logged yet.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {serviceRequests.slice(0, 12).map((sr) => (
                    <div key={sr.id} className="p-3.5 rounded-xl border border-stone-200 bg-[#FAF9F6] flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-emerald-950">
                          {sr.table_number} · {sr.request_type}
                        </p>
                        {sr.notes && <p className="text-xs text-stone-600 truncate">{sr.notes}</p>}
                        <p className="text-[11px] text-stone-500 mt-0.5">
                          Status: <span className="font-semibold">{sr.status}</span>
                          {sr.acknowledged_by ? ` · By ${sr.acknowledged_by}` : ''}
                        </p>
                      </div>
                      {sr.status !== 'Completed' && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {sr.status === 'Pending' && (
                            <button
                              type="button"
                              onClick={() => handleServiceRequestStatus(sr.id, 'Acknowledged')}
                              className="px-2.5 py-1 rounded-lg border border-amber-500 text-amber-900 bg-amber-50 text-xs font-semibold"
                            >
                              Acknowledge
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleServiceRequestStatus(sr.id, 'Completed')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-900 text-white text-xs font-semibold"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Done
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-display font-bold text-emerald-950">All Restaurant Orders & KOTs</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-2.5" />
                    <input
                      type="search"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Order # or table..."
                      className="pl-8 pr-3 py-1.5 rounded-lg border border-stone-300 text-xs w-44"
                    />
                  </div>
                  <select
                    value={orderFilter}
                    onChange={(e) => setOrderFilter(e.target.value as 'all' | 'active' | 'completed' | 'cancelled')}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 text-xs bg-white"
                  >
                    <option value="all">All Orders ({orders.length})</option>
                    <option value="active">Active ({activeOrdersCount})</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-stone-50 text-xs text-stone-500 border-b border-stone-200">
                    <tr>
                      <th className="text-left py-2.5 px-3">Order #</th>
                      <th className="text-left py-2.5 px-3">Table & Dishes</th>
                      <th className="text-left py-2.5 px-3">Status</th>
                      <th className="text-left py-2.5 px-3">Payment</th>
                      <th className="text-right py-2.5 px-3">Total</th>
                      <th className="text-right py-2.5 px-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {filteredOrders.map((o) => (
                      <tr key={o.id}>
                        <td className="py-2.5 px-3 font-mono font-semibold align-top">
                          {o.order_number}
                          <span className="block text-[11px] font-sans font-normal text-stone-500 uppercase">{o.source}</span>
                        </td>
                        <td className="py-2.5 px-3 align-top">
                          <span className="font-semibold text-emerald-950">{o.table_number}</span>
                          {o.items?.length > 0 && (
                            <p className="text-xs text-stone-500 mt-0.5 max-w-xs">
                              {o.items.map((i) => `${i.quantity}x ${i.dish_name}`).join(', ')}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-top">
                          <span className="text-xs font-semibold">{o.status}</span>
                          {o.cancel_reason && <span className="block text-xs text-red-600">{o.cancel_reason}</span>}
                        </td>
                        <td className="py-2.5 px-3 text-xs align-top">{o.payment_status}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums align-top">{formatINR(o.total_amount)}</td>
                        <td className="py-2.5 px-3 text-right align-top">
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
              <h3 className="text-base font-display font-bold text-emerald-950 mb-4">Registered Staff Accounts & Permissions</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-stone-50 text-xs text-stone-500 border-b border-stone-200">
                    <tr>
                      <th className="text-left py-2.5 px-3">Username</th>
                      <th className="text-left py-2.5 px-3">Full Name</th>
                      <th className="text-left py-2.5 px-3">Role & Permissions</th>
                      <th className="text-center py-2.5 px-3">Status</th>
                      <th className="text-right py-2.5 px-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {staff.map((m) => {
                      const perms = parsePermissions(m.permissions_json);
                      return (
                        <tr key={m.id}>
                          <td className="py-2.5 px-3 font-mono font-semibold">{m.username}</td>
                          <td className="py-2.5 px-3">{m.full_name}</td>
                          <td className="py-2.5 px-3">
                            <span className="capitalize font-medium">{m.role}</span>
                            {perms.length > 0 && (
                              <span className="block text-[11px] text-stone-500">{perms.join(', ')}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span className={`text-xs font-semibold ${m.is_active === 1 ? 'text-emerald-700' : 'text-stone-400'}`}>
                              {m.is_active === 1 ? 'Active' : 'Disabled'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingStaff({
                                  id: m.id,
                                  username: m.username,
                                  full_name: m.full_name,
                                  role: m.role,
                                  password: '',
                                  permissions: perms,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg border border-stone-300 text-xs font-semibold hover:bg-stone-50"
                            >
                              Edit / Roles
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleStaffActive(m)}
                              className="px-2.5 py-1 rounded-lg border border-stone-300 text-xs font-semibold hover:bg-stone-50"
                            >
                              {m.is_active === 1 ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteStaff(m)}
                              className="p-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 align-middle"
                              title="Remove staff member"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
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

        {/* TAB 6: RESTAURANT, BILLING, WHATSAPP & SIREN SETTINGS */}
        {tab === 'settings' && (
          <form onSubmit={handleSaveSettings} className="space-y-6">
            {/* Restaurant Profile & QR Ordering Control */}
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-emerald-950">
                  <Store className="w-5 h-5" />
                  <h2 className="text-lg font-display font-bold">Restaurant Profile & QR Self-Ordering</h2>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-950 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg">
                  <input
                    type="checkbox"
                    checked={settings.qr_ordering_enabled}
                    onChange={(e) => setSettings({ ...settings, qr_ordering_enabled: e.target.checked })}
                  />
                  Accept Customer QR Self-Orders
                </label>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Restaurant Name</label>
                  <input
                    type="text"
                    value={settings.restaurant_name}
                    onChange={(e) => setSettings({ ...settings, restaurant_name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Tagline / Kitchen Type</label>
                  <input
                    type="text"
                    value={settings.restaurant_tagline}
                    onChange={(e) => setSettings({ ...settings, restaurant_tagline: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">GSTIN (Optional for Printed Receipts)</label>
                  <input
                    type="text"
                    value={settings.restaurant_gstin}
                    onChange={(e) => setSettings({ ...settings, restaurant_gstin: e.target.value })}
                    placeholder="e.g. 29ABCDE1234F1Z5"
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Merchant UPI ID (for Counter Payments)</label>
                  <input
                    type="text"
                    value={settings.restaurant_upi_id}
                    onChange={(e) => setSettings({ ...settings, restaurant_upi_id: e.target.value })}
                    placeholder="e.g. indraprastha@upi"
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-stone-700 mb-1">Hotel Address</label>
                  <input
                    type="text"
                    value={settings.restaurant_address}
                    onChange={(e) => setSettings({ ...settings, restaurant_address: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  />
                </div>
              </div>
            </div>

            {/* Existing Billing Software Integration */}
            <div className="bg-white border border-stone-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-emerald-950">
                  <Shield className="w-5 h-5" />
                  <h2 className="text-lg font-display font-bold">Existing Billing Software Integration</h2>
                </div>
                <button
                  type="button"
                  disabled={testingBilling}
                  onClick={handleTestBilling}
                  className="px-3 py-1.5 rounded-lg border border-emerald-800 text-emerald-900 hover:bg-emerald-50 text-xs font-semibold disabled:opacity-60"
                >
                  {testingBilling ? 'Testing...' : 'Test Billing Connection'}
                </button>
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
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-display font-bold text-emerald-950">WhatsApp Business Cloud API Configuration</h2>
                <button
                  type="button"
                  disabled={testingWhatsapp}
                  onClick={handleTestWhatsapp}
                  className="px-3 py-1.5 rounded-lg border border-emerald-800 text-emerald-900 hover:bg-emerald-50 text-xs font-semibold disabled:opacity-60"
                >
                  {testingWhatsapp ? 'Verifying...' : 'Test WhatsApp Cloud API'}
                </button>
              </div>
              <p className="text-xs text-stone-600">
                Uses the official Meta Graph API v21.0. Access tokens are stored strictly on the server and never exposed to the browser.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2 flex flex-wrap gap-5 text-sm font-medium text-stone-800">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={settings.whatsapp_enabled}
                      onChange={(e) => setSettings({ ...settings, whatsapp_enabled: e.target.checked })}
                    />
                    Enable WhatsApp Business API Notifications
                  </label>
                  <label className="flex items-center gap-2 text-xs text-stone-700">
                    <input
                      type="checkbox"
                      checked={settings.whatsapp_notify_orders}
                      onChange={(e) => setSettings({ ...settings, whatsapp_notify_orders: e.target.checked })}
                    />
                    Auto-send New Order Alerts
                  </label>
                  <label className="flex items-center gap-2 text-xs text-stone-700">
                    <input
                      type="checkbox"
                      checked={settings.whatsapp_notify_bills}
                      onChange={(e) => setSettings({ ...settings, whatsapp_notify_bills: e.target.checked })}
                    />
                    Auto-send Paid GST Bills
                  </label>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-stone-700">Restaurant WhatsApp Number (with country code)</label>
                    {settings.whatsapp_restaurant_number.trim() && (
                      <a
                        href={buildWhatsAppUrl(
                          settings.whatsapp_restaurant_number,
                          `Hello from ${settings.restaurant_name} — Pure Vegetarian Hotel.`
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
                <label className="block text-xs font-medium text-stone-700">Food Image (Upload or Select Studio Dish Photo)</label>
                {editingDish.image_url && (
                  <div className="aspect-[4/3] w-full max-w-xs rounded-xl overflow-hidden border border-stone-200 bg-stone-100">
                    <img
                      src={resolveAssetUrl(editingDish.image_url)}
                      alt={editingDish.name || 'Dish preview'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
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

      {/* Edit Staff & Permissions Modal */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-bold text-emerald-950">
                Edit Staff · {editingStaff.username}
              </h3>
              <button type="button" onClick={() => setEditingStaff(null)} className="p-1 text-stone-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveStaffEdit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={editingStaff.full_name}
                  onChange={(e) => setEditingStaff({ ...editingStaff, full_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Staff Role</label>
                <select
                  value={editingStaff.role}
                  onChange={(e) => setEditingStaff({ ...editingStaff, role: e.target.value as StaffRole })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                >
                  <option value="waiter">Waiter</option>
                  <option value="kitchen">Kitchen Staff</option>
                  <option value="billing">Billing / POS Staff</option>
                  <option value="admin">Administrator</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Reset Password (Optional, min 6 chars)</label>
                <input
                  type="password"
                  minLength={6}
                  value={editingStaff.password}
                  onChange={(e) => setEditingStaff({ ...editingStaff, password: e.target.value })}
                  placeholder="Leave blank to keep existing password"
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                />
              </div>
              <div>
                <p className="text-xs font-medium text-stone-700 mb-2">Granular Permissions</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {ALL_PERMISSIONS.map((perm) => {
                    const checked = editingStaff.permissions.includes(perm.key);
                    return (
                      <label key={perm.key} className="flex items-center gap-2 text-xs text-stone-700">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...editingStaff.permissions, perm.key]
                              : editingStaff.permissions.filter((p) => p !== perm.key);
                            setEditingStaff({ ...editingStaff, permissions: next });
                          }}
                        />
                        {perm.label}
                      </label>
                    );
                  })}
                </div>
              </div>
              <button type="submit" className="w-full py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold">
                Save Staff Changes
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Single QR Code Modal */}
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

      {/* All Table QRs Printable Modal */}
      {allQrOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4">
          <div className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between no-print">
              <div>
                <h3 className="text-lg font-display font-bold text-emerald-950">All Table QR Standees</h3>
                <p className="text-xs text-stone-500">Print table tent cards for guests to scan & order directly.</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-2 rounded-lg bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print All QRs
                </button>
                <button type="button" onClick={() => setAllQrOpen(false)} className="p-1 text-stone-500">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-6 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {allTableQrs.map((tq) => (
                <div key={tq.id} className="border border-stone-200 rounded-xl p-3 text-center bg-[#FAF9F6] space-y-2 flex flex-col items-center">
                  <p className="text-sm font-display font-bold text-emerald-950">{tq.tableNumber}</p>
                  <img src={tq.qrDataUrl} alt={`QR for ${tq.tableNumber}`} className="w-32 h-32 rounded-lg border border-stone-200 bg-white p-1" />
                  <p className="text-[10px] text-stone-500 font-mono truncate max-w-full">{tq.capacity} Seats</p>
                </div>
              ))}
            </div>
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
