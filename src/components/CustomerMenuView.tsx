import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  Droplets,
  HelpCircle,
  MessageCircle,
  Minus,
  Plus,
  Printer,
  QrCode,
  Receipt,
  Search,
  ShoppingBag,
  Sparkles,
  Utensils,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { STATIC_CATEGORIES, STATIC_DISHES, STATIC_TABLES } from '../data/staticFallback.ts';
import type { Category, Dish, OrderRecord, RestaurantTable, ServiceRequest } from '../types.ts';
import { apiFetch, buildWhatsAppUrl, formatINR, resolveAssetUrl } from '../utils/api.ts';
import { DishIllustrationFallback, IndraprasthaLogo, PureVegIcon } from './BrandMark.tsx';
import { QrScannerModal } from './QrScannerModal.tsx';

interface CartItem {
  dish: Dish;
  quantity: number;
  specialInstructions: string;
}

interface CustomerMenuViewProps {
  onOpenStaffPortal: () => void;
}

export function CustomerMenuView({ onOpenStaffPortal }: CustomerMenuViewProps) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null>(null);
  const [tableOrders, setTableOrders] = useState<OrderRecord[]>([]);
  const [tableServiceRequests, setTableServiceRequests] = useState<ServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [orderNotes, setOrderNotes] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [placingOrder, setPlacingOrder] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [otherRequestNote, setOtherRequestNote] = useState('');
  const [sendingService, setSendingService] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});
  const [tableQr, setTableQr] = useState<{ tableNumber: string; qrToken: string; menuUrl: string; qrDataUrl: string } | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [allQrOpen, setAllQrOpen] = useState(false);
  const [allTableQrs, setAllTableQrs] = useState<Array<{ id: number; tableNumber: string; capacity: number; menuUrl: string; qrDataUrl: string }>>([]);
  const [copiedQr, setCopiedQr] = useState(false);
  const [staticMode, setStaticMode] = useState(false);
  const [restaurantName, setRestaurantName] = useState('Indraprastha Hotel');
  const [restaurantTagline, setRestaurantTagline] = useState('Pure Vegetarian Hotel · 100% Vegetarian Kitchen');
  const [qrOrderingEnabled, setQrOrderingEnabled] = useState(true);

  const buildClientTableQr = useCallback(async (table: RestaurantTable) => {
    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    const menuUrl = `${baseUrl}?table=${encodeURIComponent(table.qr_token)}`;
    const qrDataUrl = await QRCode.toDataURL(menuUrl, {
      width: 320,
      margin: 2,
      color: { dark: '#064e3b', light: '#ffffff' },
    });
    return {
      id: table.id,
      tableNumber: table.table_number,
      capacity: table.capacity,
      qrToken: table.qr_token,
      menuUrl,
      qrDataUrl,
    };
  }, []);

  const loadBootstrap = useCallback(async () => {
    const matchTableFromUrl = (list: RestaurantTable[]) => {
      const urlParams = new URLSearchParams(window.location.search);
      const tableParam = urlParams.get('table');
      if (tableParam) {
        const matched = list.find(
          (t) =>
            t.qr_token.toLowerCase() === tableParam.toLowerCase() ||
            t.table_number.toLowerCase() === tableParam.toLowerCase() ||
            String(t.id) === tableParam
        );
        if (matched) {
          setSelectedTable(matched);
          return;
        }
      }
      if (list.length > 0) {
        setSelectedTable((prev) => prev || list[0]);
      }
    };

    try {
      const data = await apiFetch<{
        restaurantName?: string;
        restaurantTagline?: string;
        qrOrderingEnabled?: boolean;
        categories: Category[];
        dishes: Dish[];
        tables: RestaurantTable[];
      }>('/api/public/bootstrap');
      setStaticMode(false);
      if (data.restaurantName) setRestaurantName(data.restaurantName);
      if (data.restaurantTagline) setRestaurantTagline(data.restaurantTagline);
      if (typeof data.qrOrderingEnabled === 'boolean') setQrOrderingEnabled(data.qrOrderingEnabled);
      setCategories(data.categories);
      setDishes(data.dishes);
      setTables(data.tables);
      matchTableFromUrl(data.tables);
    } catch {
      setStaticMode(true);
      setCategories(STATIC_CATEGORIES);
      setDishes(STATIC_DISHES);
      setTables(STATIC_TABLES);
      matchTableFromUrl(STATIC_TABLES);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTableSession = useCallback(
    async (tableIdOrToken: string | number) => {
      if (staticMode) {
        const matched = tables.find(
          (t) => String(t.id) === String(tableIdOrToken) || t.qr_token === String(tableIdOrToken)
        );
        if (matched) {
          const qr = await buildClientTableQr(matched);
          setTableQr(qr);
        }
        return;
      }

      try {
        const [res, qrRes] = await Promise.all([
          apiFetch<{
            table: RestaurantTable;
            orders: OrderRecord[];
            serviceRequests: ServiceRequest[];
          }>(`/api/public/table/${encodeURIComponent(String(tableIdOrToken))}`),
          apiFetch<{ tableNumber: string; qrToken: string; menuUrl: string; qrDataUrl: string }>(
            `/api/public/table/${encodeURIComponent(String(tableIdOrToken))}/qr`
          ).catch(() => null),
        ]);
        setSelectedTable(res.table);
        setTableOrders(res.orders);
        setTableServiceRequests(res.serviceRequests);
        if (qrRes) {
          setTableQr(qrRes);
        } else {
          setTableQr(await buildClientTableQr(res.table));
        }
      } catch {
        // Fallback to local QR generation if backend becomes unreachable
        const matched = tables.find((t) => String(t.id) === String(tableIdOrToken));
        if (matched) {
          setTableQr(await buildClientTableQr(matched));
        }
      }
    },
    [staticMode, tables, buildClientTableQr]
  );

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (!selectedTable) return;
    loadTableSession(selectedTable.id);

    if (staticMode) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'subscribe:customer', tableId: selectedTable.id }));
    };
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as { type: string; payload?: Record<string, unknown> };
        if (msg.type === 'menu:updated') {
          loadBootstrap();
        } else if (msg.type === 'order:updated' || msg.type === 'service:updated' || msg.type === 'table:closed') {
          loadTableSession(selectedTable.id);
        }
      } catch {
        // ignore
      }
    };
    return () => ws.close();
  }, [selectedTable?.id, staticMode, loadBootstrap, loadTableSession]);

  const filteredDishes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return dishes.filter((d) => {
      if (d.is_veg !== 1) return false;
      const catMatch = activeCategory === 'All' || d.category_name === activeCategory;
      const searchMatch =
        !q ||
        d.name.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.category_name.toLowerCase().includes(q);
      return catMatch && searchMatch;
    });
  }, [dishes, activeCategory, searchQuery]);

  const getCartQuantity = (dishId: number) => cart.find((c) => c.dish.id === dishId)?.quantity || 0;

  const updateCart = (dish: Dish, delta: number) => {
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.dish.id === dish.id);
      if (idx === -1 && delta > 0) {
        return [...prev, { dish, quantity: delta, specialInstructions: '' }];
      }
      if (idx === -1) return prev;
      const nextQty = prev[idx].quantity + delta;
      if (nextQty <= 0) return prev.filter((i) => i.dish.id !== dish.id);
      const copy = [...prev];
      copy[idx] = { ...copy[idx], quantity: nextQty };
      return copy;
    });
  };

  const updateCartItemNote = (dishId: number, note: string) => {
    setCart((prev) => prev.map((i) => (i.dish.id === dishId ? { ...i, specialInstructions: note } : i)));
  };

  const cartCount = cart.reduce((s, i) => s + i.quantity, 0);
  const cartTotal = cart.reduce((s, i) => {
    const unit = i.dish.discount_price && i.dish.discount_price > 0 ? i.dish.discount_price : i.dish.original_price;
    return s + unit * i.quantity;
  }, 0);

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTable || cart.length === 0) return;
    setPlacingOrder(true);
    setFeedbackMessage(null);

    if (staticMode) {
      const now = new Date().toISOString();
      const localId = Date.now();
      const orderNum = `ORD-DEMO-${String(localId).slice(-4)}`;
      const localOrder: OrderRecord = {
        id: localId,
        order_number: orderNum,
        table_id: selectedTable.id,
        table_number: selectedTable.table_number,
        waiter_id: null,
        waiter_name: 'Floor Waiter',
        source: 'qr',
        status: 'New Order',
        cancel_reason: null,
        special_instructions: orderNotes,
        customer_phone: customerPhone,
        subtotal: cartTotal,
        discount_amount: 0,
        tax_amount: 0,
        total_amount: cartTotal,
        payment_status: 'Unpaid',
        created_at: now,
        updated_at: now,
        items: cart.map((c, i) => ({
          id: localId + i,
          order_id: localId,
          dish_id: c.dish.id,
          dish_name: c.dish.name,
          unit_price:
            c.dish.discount_price && c.dish.discount_price > 0 ? c.dish.discount_price : c.dish.original_price,
          quantity: c.quantity,
          special_instructions: c.specialInstructions,
          kot_id: null,
        })),
        kots: [],
        bills: [],
      };
      setTableOrders((prev) => [localOrder, ...prev]);
      setCart([]);
      setOrderNotes('');
      setCartOpen(false);
      setPlacingOrder(false);
      setFeedbackMessage({
        type: 'success',
        text: `Preview order ${orderNum} recorded for ${selectedTable.table_number}. Deploy the Node.js server for live kitchen KOT & POS sync.`,
      });
      document.getElementById('order-status')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    try {
      const res = await apiFetch<{ order: OrderRecord; kotNumber: string }>('/api/public/orders', {
        method: 'POST',
        body: JSON.stringify({
          table_id: selectedTable.id,
          items: cart.map((c) => ({
            dish_id: c.dish.id,
            quantity: c.quantity,
            special_instructions: c.specialInstructions,
          })),
          special_instructions: orderNotes,
          customer_phone: customerPhone,
        }),
      });
      setCart([]);
      setOrderNotes('');
      setCartOpen(false);
      setFeedbackMessage({
        type: 'success',
        text: `Order ${res.order.order_number} placed for ${selectedTable.table_number}. Sent directly to the kitchen (${res.kotNumber}).`,
      });
      loadTableSession(selectedTable.id);
      document.getElementById('order-status')?.scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      setFeedbackMessage({ type: 'error', text: (err as Error).message });
    } finally {
      setPlacingOrder(false);
    }
  };

  const handleServiceRequest = async (requestType: string, customNotes = '') => {
    if (!selectedTable) return;
    setSendingService(requestType);
    setFeedbackMessage(null);

    if (staticMode) {
      const localReq: ServiceRequest = {
        id: Date.now(),
        table_id: selectedTable.id,
        table_number: selectedTable.table_number,
        request_type: requestType,
        notes: customNotes,
        status: 'Pending',
        acknowledged_by: null,
        created_at: new Date().toISOString(),
        completed_at: null,
      };
      setTableServiceRequests((prev) => [localReq, ...prev]);
      if (customNotes) setOtherRequestNote('');
      setSendingService(null);
      setFeedbackMessage({
        type: 'success',
        text: `"${requestType}" logged for ${selectedTable.table_number} (preview mode — live waiter alerts activate with the Node.js server).`,
      });
      return;
    }

    try {
      await apiFetch('/api/public/service-requests', {
        method: 'POST',
        body: JSON.stringify({
          table_id: selectedTable.id,
          request_type: requestType,
          notes: customNotes,
        }),
      });
      if (customNotes) setOtherRequestNote('');
      setFeedbackMessage({
        type: 'success',
        text: `"${requestType}" sent to your waiter for ${selectedTable.table_number}.`,
      });
      loadTableSession(selectedTable.id);
    } catch (err) {
      setFeedbackMessage({ type: 'error', text: (err as Error).message });
    } finally {
      setSendingService(null);
    }
  };

  const orderSteps = ['New Order', 'Accepted', 'Preparing', 'Ready', 'Served'];

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-stone-900">
      {/* Top Bar Contract: 3 clean zones */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-stone-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a href="#top" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <IndraprasthaLogo className="w-8 h-8" />
            <span className="text-lg sm:text-xl font-display font-bold tracking-tight text-emerald-950">
              {restaurantName}
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-stone-600">
            <a href="#menu" className="hover:text-emerald-900 transition-colors whitespace-nowrap shrink-0">
              Menu
            </a>
            <a href="#order-status" className="hover:text-emerald-900 transition-colors whitespace-nowrap shrink-0">
              Order Status
            </a>
            <a href="#call-waiter" className="hover:text-emerald-900 transition-colors whitespace-nowrap shrink-0">
              Call Waiter
            </a>
            <button
              type="button"
              onClick={onOpenStaffPortal}
              className="hover:text-emerald-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Staff Portal
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>View Cart</span>
              {cartCount > 0 && (
                <span className="font-mono text-xs bg-amber-400 text-stone-950 px-1.5 py-0.5 rounded font-bold tabular-nums">
                  {cartCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="top" className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-12">
        {/* Hero Split Section */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch bg-white border border-stone-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-900">
                <PureVegIcon className="w-4 h-4" />
                <span>{restaurantTagline}</span>
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-display font-bold text-emerald-950 leading-[1.12] text-balance">
                Heritage Vegetarian Dining, Served Fresh at Your Table
              </h1>

              <p className="text-base text-stone-600 leading-relaxed max-w-xl">
                Scan, customize, and order authentic South Indian tiffins, royal North Indian curries, sizzling Indo-Chinese, and Royal Maharaja Thalis with live kitchen updates.
              </p>
            </div>

            {/* Prominent Scannable Table QR + Scanner Bar */}
            <div className="pt-5 border-t border-stone-200 space-y-4">
              <div className="flex flex-col sm:flex-row gap-4 items-center bg-[#FAF9F6] border border-stone-200 rounded-xl p-4">
                {tableQr ? (
                  <button
                    type="button"
                    onClick={() => setQrModalOpen(true)}
                    className="shrink-0 bg-white p-2 rounded-xl border border-emerald-900/20 shadow-xs hover:border-emerald-800 transition-colors"
                    title="Tap to enlarge or print Table QR Code"
                  >
                    <img
                      src={tableQr.qrDataUrl}
                      alt={`Scan QR to order for ${tableQr.tableNumber}`}
                      className="w-28 h-28 object-contain"
                    />
                  </button>
                ) : (
                  <div className="w-32 h-32 rounded-xl bg-stone-200 animate-pulse shrink-0" />
                )}

                <div className="flex-1 min-w-0 space-y-2.5 text-center sm:text-left">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-900">
                      Scan to Open & Order · {selectedTable?.table_number || 'Select Table'}
                    </p>
                    <p className="text-xs text-stone-600 mt-0.5">
                      Scan this QR code with any phone camera to view the menu and place an order directly from this table.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                    <select
                      id="table-select"
                      aria-label="Active Dining Table"
                      value={selectedTable?.id || ''}
                      onChange={(e) => {
                        const t = tables.find((tbl) => tbl.id === Number(e.target.value));
                        if (t) {
                          setSelectedTable(t);
                          const url = new URL(window.location.href);
                          url.searchParams.set('table', t.qr_token);
                          window.history.replaceState({}, '', url.toString());
                        }
                      }}
                      className="px-3 py-2 rounded-lg border border-stone-300 bg-white text-xs font-semibold text-emerald-950 focus:outline-none focus:ring-2 focus:ring-emerald-800"
                    >
                      {tables.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.table_number} · {t.capacity} Seats ({t.status})
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      Scan QR
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        setAllQrOpen(true);
                        if (allTableQrs.length === 0) {
                          if (!staticMode) {
                            try {
                              const res = await apiFetch<{
                                tables: Array<{ id: number; tableNumber: string; capacity: number; menuUrl: string; qrDataUrl: string }>;
                              }>('/api/public/tables/qr-all');
                              setAllTableQrs(res.tables);
                              return;
                            } catch {
                              // fall through to client-side QR generation
                            }
                          }
                          const generated = await Promise.all(tables.map((t) => buildClientTableQr(t)));
                          setAllTableQrs(generated);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      All Table QRs
                    </button>

                    <a
                      href="#call-waiter"
                      className="px-3 py-2 rounded-lg border border-amber-600/40 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      Call Waiter
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 relative min-h-[260px] lg:min-h-full bg-stone-100">
            <img
              src="src/assets/images/hero_indraprastha_thali_1796213088390.jpg"
              alt="Indraprastha Hotel Royal Pure Vegetarian Maharaja Thali"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent flex items-end p-6">
              <div className="text-white">
                <p className="text-xs text-amber-300 font-medium">Signature Experience</p>
                <p className="text-lg font-display font-semibold">Indraprastha Royal Maharaja Thali</p>
              </div>
            </div>
          </div>
        </section>

        {/* Feedback Banner */}
        {feedbackMessage && (
          <div
            className={`p-4 rounded-xl border flex items-center justify-between gap-4 ${
              feedbackMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <div className="flex items-center gap-2.5 text-sm font-medium">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>{feedbackMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedbackMessage(null)}
              className="p-1 text-stone-500 hover:text-stone-900"
              aria-label="Dismiss message"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Digital Menu Section */}
        <section id="menu" className="space-y-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-wider text-amber-700 font-semibold">100% Pure Vegetarian Menu</p>
              <h2 className="text-2xl sm:text-3xl font-display font-bold text-emerald-950 mt-1">
                Explore Our Culinary Selection
              </h2>
            </div>

            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-3" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search dosa, paneer, thali, lassi..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-stone-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-800"
              />
            </div>
          </div>

          {/* Interactive Category Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-2 border-b border-stone-200">
            {['All', ...categories.map((c) => c.name)].map((catName) => {
              const active = activeCategory === catName;
              return (
                <button
                  key={catName}
                  type="button"
                  onClick={() => setActiveCategory(catName)}
                  className={`px-3.5 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-emerald-900 text-white'
                      : 'text-stone-600 hover:text-emerald-950 hover:bg-stone-100'
                  }`}
                >
                  {catName}
                </button>
              );
            })}
          </div>

          {/* Dish Grid */}
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div key={n} className="bg-white border border-stone-200 rounded-2xl h-80 animate-pulse" />
              ))}
            </div>
          ) : filteredDishes.length === 0 ? (
            <div className="bg-white border border-stone-200 rounded-2xl p-12 text-center">
              <p className="text-base font-medium text-stone-700">No vegetarian dishes match your search.</p>
              <button
                type="button"
                onClick={() => {
                  setActiveCategory('All');
                  setSearchQuery('');
                }}
                className="mt-4 px-4 py-2 rounded-lg bg-emerald-900 text-white text-sm font-medium"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredDishes.map((dish) => {
                const qty = getCartQuantity(dish.id);
                const hasDiscount = dish.discount_price !== null && dish.discount_price > 0 && dish.discount_price < dish.original_price;
                const displayPrice = hasDiscount ? dish.discount_price! : dish.original_price;
                const isUnavailable = dish.is_available !== 1;
                const showFallback = !dish.image_url || failedImages[dish.id];

                return (
                  <article
                    key={dish.id}
                    className={`bg-white border border-stone-200 rounded-2xl overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                      isUnavailable ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="aspect-[4/3] w-full bg-stone-100 relative overflow-hidden">
                      {showFallback ? (
                        <DishIllustrationFallback categoryName={dish.category_name} dishName={dish.name} />
                      ) : (
                        <img
                          src={resolveAssetUrl(dish.image_url)}
                          alt={dish.name}
                          referrerPolicy="no-referrer"
                          onError={() => setFailedImages((prev) => ({ ...prev, [dish.id]: true }))}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>

                    <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs text-stone-500">
                          <div className="flex items-center gap-1.5">
                            <PureVegIcon className="w-3.5 h-3.5 shrink-0" />
                            <span>{dish.category_name}</span>
                            <span aria-hidden="true">·</span>
                            <span>{dish.prep_time_mins} mins</span>
                          </div>
                          {dish.is_special === 1 && (
                            <span className="text-amber-700 font-semibold inline-flex items-center gap-1">
                              <Sparkles className="w-3 h-3" />
                              Chef’s Special
                            </span>
                          )}
                        </div>

                        <h3 className="text-lg font-display font-semibold text-stone-900 leading-snug">
                          {dish.name}
                        </h3>

                        <p className="text-sm text-stone-600 line-clamp-2 leading-relaxed">{dish.description}</p>
                      </div>

                      <div className="pt-3 border-t border-stone-100 flex items-center justify-between gap-3">
                        <div className="flex items-baseline gap-2">
                          <span className="text-lg font-mono font-bold text-emerald-950 tabular-nums">
                            {formatINR(displayPrice)}
                          </span>
                          {hasDiscount && (
                            <span className="text-xs font-mono text-stone-400 line-through tabular-nums">
                              {formatINR(dish.original_price)}
                            </span>
                          )}
                        </div>

                        {isUnavailable ? (
                          <span className="text-xs font-medium text-stone-500">Currently Unavailable</span>
                        ) : qty === 0 ? (
                          <button
                            type="button"
                            onClick={() => updateCart(dish, 1)}
                            className="px-4 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold transition-colors whitespace-nowrap"
                          >
                            + Add
                          </button>
                        ) : (
                          <div className="inline-flex items-center border border-emerald-800 rounded-lg overflow-hidden bg-emerald-50">
                            <button
                              type="button"
                              onClick={() => updateCart(dish, -1)}
                              className="p-2 text-emerald-950 hover:bg-emerald-100"
                              aria-label={`Decrease ${dish.name}`}
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-3 text-sm font-mono font-bold text-emerald-950 tabular-nums">{qty}</span>
                            <button
                              type="button"
                              onClick={() => updateCart(dish, 1)}
                              className="p-2 text-emerald-950 hover:bg-emerald-100"
                              aria-label={`Increase ${dish.name}`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Live Order Status Tracking */}
        <section id="order-status" className="bg-white border border-stone-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-wider text-amber-700 font-semibold">Live Kitchen Tracking</p>
              <h2 className="text-2xl font-display font-bold text-emerald-950">
                Active Orders — {selectedTable?.table_number || 'Select Table'}
              </h2>
              <p className="text-xs text-stone-500 mt-1">Updates automatically without refreshing</p>
            </div>
            {tableQr && (
              <button
                type="button"
                onClick={() => setQrModalOpen(true)}
                className="inline-flex items-center gap-3 px-4 py-2.5 rounded-xl border border-stone-200 bg-[#FAF9F6] hover:bg-emerald-50 text-left transition-colors shrink-0"
              >
                <img
                  src={tableQr.qrDataUrl}
                  alt={`QR Code for ${tableQr.tableNumber}`}
                  className="w-12 h-12 rounded-lg border border-stone-200 bg-white p-0.5"
                />
                <div>
                  <p className="text-xs font-semibold text-emerald-950 flex items-center gap-1">
                    <QrCode className="w-3.5 h-3.5" />
                    {tableQr.tableNumber} QR Code
                  </p>
                  <p className="text-[11px] text-stone-500">Tap to enlarge or share</p>
                </div>
              </button>
            )}
          </div>

          {tableOrders.length === 0 ? (
            <div className="py-8 text-center text-sm text-stone-500 border border-dashed border-stone-200 rounded-xl">
              No active orders on {selectedTable?.table_number || 'this table'} yet. Select dishes from the menu above to order.
            </div>
          ) : (
            <div className="space-y-5">
              {tableOrders.map((order) => {
                const currentIdx = orderSteps.indexOf(order.status === 'Completed' ? 'Served' : order.status);
                return (
                  <div key={order.id} className="border border-stone-200 rounded-xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-base font-mono font-bold text-emerald-950">{order.order_number}</p>
                        <p className="text-xs text-stone-500">
                          Status: <span className="font-semibold text-emerald-900">{order.status}</span> · Payment: {order.payment_status}
                        </p>
                      </div>
                      <p className="text-lg font-mono font-bold text-emerald-950 tabular-nums">
                        {formatINR(order.total_amount)}
                      </p>
                    </div>

                    {/* Stepper */}
                    <div className="grid grid-cols-5 gap-2 pt-1">
                      {orderSteps.map((step, idx) => {
                        const completed = idx <= (currentIdx === -1 ? 0 : currentIdx);
                        return (
                          <div key={step} className="space-y-1.5">
                            <div
                              className={`h-1.5 rounded-full transition-colors ${
                                completed ? 'bg-emerald-800' : 'bg-stone-200'
                              }`}
                            />
                            <p className={`text-[11px] font-medium truncate ${completed ? 'text-emerald-950' : 'text-stone-400'}`}>
                              {step}
                            </p>
                          </div>
                        );
                      })}
                    </div>

                    <div className="pt-2 border-t border-stone-100 divide-y divide-stone-100">
                      {order.items.map((item) => (
                        <div key={item.id} className="py-1.5 flex items-center justify-between text-sm">
                          <span>
                            <span className="font-mono font-semibold text-emerald-900 mr-2">{item.quantity}×</span>
                            {item.dish_name}
                            {item.special_instructions && (
                              <span className="text-xs text-stone-500 ml-2">({item.special_instructions})</span>
                            )}
                          </span>
                          <span className="font-mono text-stone-700 tabular-nums">
                            {formatINR(item.unit_price * item.quantity)}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="pt-2 flex justify-end">
                      <a
                        href={buildWhatsAppUrl(
                          order.customer_phone,
                          [
                            `*Indraprastha Hotel — Pure Vegetarian*`,
                            `Order: ${order.order_number} (${order.table_number})`,
                            ...order.items.map(
                              (i) => `• ${i.quantity}x ${i.dish_name} (${formatINR(i.unit_price * i.quantity)})`
                            ),
                            `Total: ${formatINR(order.total_amount)}`,
                            `Status: ${order.status}`,
                          ].join('\n')
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-700/30 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        Open in WhatsApp
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Call Waiter & Table Assistance System */}
        <section id="call-waiter" className="bg-white border border-stone-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div>
            <p className="text-xs uppercase tracking-wider text-amber-700 font-semibold">Instant Table Hospitality</p>
            <h2 className="text-2xl font-display font-bold text-emerald-950 mt-1">
              Call Waiter & Table Service Requests ({selectedTable?.table_number || 'Table'})
            </h2>
            <p className="text-sm text-stone-600 mt-1">
              Press any button below to alert your assigned waiter instantly.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'Call Waiter', icon: Bell },
              { label: 'Drinking Water', icon: Droplets },
              { label: 'Extra Plates or Spoons', icon: Utensils },
              { label: 'Napkins', icon: Sparkles },
              { label: 'Assistance', icon: HelpCircle },
              { label: 'Request Bill', icon: Receipt },
            ].map(({ label, icon: Icon }) => (
              <button
                key={label}
                type="button"
                disabled={sendingService !== null}
                onClick={() => handleServiceRequest(label)}
                className="flex flex-col items-center justify-center gap-2 p-4 rounded-xl border border-stone-200 bg-[#FAF9F6] hover:bg-emerald-900 hover:text-white hover:border-emerald-900 text-stone-800 transition-colors text-center min-h-[96px]"
              >
                <Icon className="w-5 h-5 shrink-0" />
                <span className="text-xs font-semibold leading-tight">{label}</span>
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (otherRequestNote.trim()) {
                handleServiceRequest('Other Service Request', otherRequestNote.trim());
              }
            }}
            className="flex flex-col sm:flex-row gap-3"
          >
            <input
              type="text"
              value={otherRequestNote}
              onChange={(e) => setOtherRequestNote(e.target.value)}
              placeholder="Other service request (e.g., Jain pickle, baby chair, warm water)..."
              className="flex-1 px-4 py-2.5 rounded-xl border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-800"
            />
            <button
              type="submit"
              disabled={!otherRequestNote.trim() || sendingService !== null}
              className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              Send Custom Request
            </button>
          </form>

          {tableServiceRequests.length > 0 && (
            <div className="pt-4 border-t border-stone-100">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-3">
                Recent Service Requests for {selectedTable?.table_number}
              </h3>
              <div className="divide-y divide-stone-100">
                {tableServiceRequests.slice(0, 5).map((sr) => (
                  <div key={sr.id} className="py-2 flex items-center justify-between text-sm">
                    <div>
                      <span className="font-medium text-stone-900">{sr.request_type}</span>
                      {sr.notes && <span className="text-xs text-stone-500 ml-2">— {sr.notes}</span>}
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        sr.status === 'Completed'
                          ? 'text-emerald-700'
                          : sr.status === 'Acknowledged'
                          ? 'text-amber-700'
                          : 'text-stone-600'
                      }`}
                    >
                      {sr.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-stone-200 bg-white mt-12 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-stone-500">
          <p>© {new Date().getFullYear()} Indraprastha Hotel — Pure Vegetarian Hotel. All rights reserved.</p>
          <button
            type="button"
            onClick={onOpenStaffPortal}
            className="text-emerald-900 font-semibold hover:underline"
          >
            Staff & Management Portal
          </button>
        </div>
      </footer>

      {/* Slide-over Cart & Checkout Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-stone-950/50 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white h-full flex flex-col shadow-2xl">
            <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-display font-bold text-emerald-950">Your Table Order</h3>
                <p className="text-xs text-stone-500">{selectedTable?.table_number || 'Select Table'}</p>
              </div>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                className="p-2 rounded-lg text-stone-500 hover:bg-stone-100"
                aria-label="Close cart"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handlePlaceOrder} className="flex-1 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto p-6 space-y-4">
                {cart.length === 0 ? (
                  <div className="py-16 text-center text-sm text-stone-500">
                    Your order bag is empty. Add pure vegetarian dishes from the menu.
                  </div>
                ) : (
                  <>
                    {cart.map((item) => {
                      const unit =
                        item.dish.discount_price && item.dish.discount_price > 0
                          ? item.dish.discount_price
                          : item.dish.original_price;
                      return (
                        <div key={item.dish.id} className="border border-stone-200 rounded-xl p-3.5 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2">
                              <PureVegIcon className="w-3.5 h-3.5 mt-1 shrink-0" />
                              <div>
                                <p className="text-sm font-semibold text-stone-900">{item.dish.name}</p>
                                <p className="text-xs font-mono text-stone-500 tabular-nums">
                                  {formatINR(unit)} each
                                </p>
                              </div>
                            </div>
                            <div className="inline-flex items-center border border-stone-300 rounded-lg">
                              <button
                                type="button"
                                onClick={() => updateCart(item.dish, -1)}
                                className="p-1.5 hover:bg-stone-100"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="px-2.5 text-xs font-mono font-bold tabular-nums">{item.quantity}</span>
                              <button
                                type="button"
                                onClick={() => updateCart(item.dish, 1)}
                                className="p-1.5 hover:bg-stone-100"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <input
                            type="text"
                            value={item.specialInstructions}
                            onChange={(e) => updateCartItemNote(item.dish.id, e.target.value)}
                            placeholder="Special instructions (e.g. less spicy, Jain, extra ghee)"
                            className="w-full px-3 py-1.5 rounded-lg border border-stone-200 text-xs focus:outline-none focus:ring-1 focus:ring-emerald-800"
                          />
                        </div>
                      );
                    })}

                    <div className="pt-3 border-t border-stone-200 space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Kitchen Instructions (Optional)
                        </label>
                        <textarea
                          rows={2}
                          value={orderNotes}
                          onChange={(e) => setOrderNotes(e.target.value)}
                          placeholder="Any overall cooking preferences or allergy notes..."
                          className="w-full px-3 py-2 rounded-lg border border-stone-300 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-800"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          WhatsApp Number for Digital Bill (Optional)
                        </label>
                        <input
                          type="tel"
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          placeholder="e.g. +91 9876543210"
                          className="w-full px-3 py-2 rounded-lg border border-stone-300 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-800"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              {cart.length > 0 && (
                <div className="p-6 border-t border-stone-200 bg-[#FAF9F6] space-y-4">
                  <div className="flex items-center justify-between text-base font-semibold">
                    <span>Order Subtotal</span>
                    <span className="font-mono text-lg text-emerald-950 tabular-nums">{formatINR(cartTotal)}</span>
                  </div>
                  <p className="text-[11px] text-stone-500 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    Taxes & final GST invoice are calculated at billing settlement.
                  </p>
                  {!qrOrderingEnabled && (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium">
                      Direct QR self-ordering is temporarily paused by management. Please use Call Waiter to place your order.
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={placingOrder || !selectedTable || !qrOrderingEnabled}
                    className="w-full py-3 px-4 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
                  >
                    {placingOrder ? 'Sending Order to Kitchen...' : `Place Order for ${selectedTable?.table_number}`}
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Table QR Code Modal */}
      {qrModalOpen && tableQr && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-6 text-center space-y-4">
            <div className="flex items-center justify-between no-print">
              <span className="text-xs font-semibold text-stone-500">Table QR Code</span>
              <button type="button" onClick={() => setQrModalOpen(false)} className="p-1 text-stone-500 hover:text-stone-900">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <h3 className="text-xl font-display font-bold text-emerald-950">Indraprastha Hotel</h3>
              <p className="text-xs text-stone-500">Pure Vegetarian Hotel · {tableQr.tableNumber}</p>
            </div>
            <img
              src={tableQr.qrDataUrl}
              alt={`QR code for ${tableQr.tableNumber}`}
              className="w-56 h-56 mx-auto border border-stone-200 rounded-xl p-2 bg-white"
            />
            <p className="text-[11px] font-mono text-stone-500 break-all">{tableQr.menuUrl}</p>
            <div className="flex gap-2 no-print">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(tableQr.menuUrl);
                  setCopiedQr(true);
                  setTimeout(() => setCopiedQr(false), 2000);
                }}
                className="flex-1 py-2.5 rounded-xl border border-stone-300 text-stone-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-stone-50"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedQr ? 'Link Copied' : 'Copy Link'}
              </button>
              <a
                href={buildWhatsAppUrl(
                  '',
                  `Indraprastha Hotel — Pure Vegetarian Menu (${tableQr.tableNumber}): ${tableQr.menuUrl}`
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 py-2.5 rounded-xl border border-emerald-700/30 bg-emerald-50 text-emerald-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-emerald-100"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp
              </a>
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 py-2.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-emerald-800"
              >
                <Printer className="w-3.5 h-3.5" />
                Print QR
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Camera QR Scanner Modal */}
      {scannerOpen && (
        <QrScannerModal
          tables={tables}
          onSelectTable={(t) => {
            setSelectedTable(t);
            const url = new URL(window.location.href);
            url.searchParams.set('table', t.qr_token);
            window.history.replaceState({}, '', url.toString());
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}

      {/* All Tables Printable QR Standees Modal */}
      {allQrOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between no-print">
              <div>
                <h3 className="text-lg font-display font-bold text-emerald-950">
                  Indraprastha Hotel — All Table QR Codes
                </h3>
                <p className="text-xs text-stone-500">Scan any QR code below with a phone camera or print for your tables</p>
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
                <button type="button" onClick={() => setAllQrOpen(false)} className="p-1.5 text-stone-500 hover:text-stone-900">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {allTableQrs.map((tq) => (
                <div
                  key={tq.id}
                  className="border border-stone-200 rounded-xl p-3 text-center bg-[#FAF9F6] space-y-2 flex flex-col items-center"
                >
                  <p className="text-sm font-display font-bold text-emerald-950">{tq.tableNumber}</p>
                  <img
                    src={tq.qrDataUrl}
                    alt={`QR for ${tq.tableNumber}`}
                    className="w-32 h-32 rounded-lg border border-stone-200 bg-white p-1"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const matched = tables.find((t) => t.id === tq.id);
                      if (matched) {
                        setSelectedTable(matched);
                        const url = new URL(window.location.href);
                        url.searchParams.set('table', matched.qr_token);
                        window.history.replaceState({}, '', url.toString());
                      }
                      setAllQrOpen(false);
                    }}
                    className="text-xs font-semibold text-emerald-900 hover:underline no-print"
                  >
                    Open {tq.tableNumber} Menu
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
