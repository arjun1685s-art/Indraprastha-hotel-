import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, LogOut, Volume2, VolumeX } from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { IndraprasthaLogo } from './components/BrandMark.tsx';
import { CustomerMenuView } from './components/CustomerMenuView.tsx';
import { KitchenDashboard } from './components/KitchenDashboard.tsx';
import { PosDashboard } from './components/PosDashboard.tsx';
import { StaffAlertOverlay } from './components/StaffAlertOverlay.tsx';
import { StaffAuthPortal } from './components/StaffAuthPortal.tsx';
import { WaiterDashboard } from './components/WaiterDashboard.tsx';
import type { AuthUser, SirenConfig, StaffAlert } from './types.ts';
import { apiFetch } from './utils/api.ts';
import { unlockStaffAudio } from './utils/siren.ts';

type StaffModule = 'waiter' | 'kitchen' | 'pos' | 'admin';

export default function App() {
  const [viewMode, setViewMode] = useState<'customer' | 'staff'>('customer');
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeModule, setActiveModule] = useState<StaffModule>('admin');

  const [alerts, setAlerts] = useState<StaffAlert[]>([]);
  const [sirenConfig, setSirenConfig] = useState<SirenConfig>({
    enabled: true,
    soundStyle: 'classic_siren',
    repeatSeconds: 12,
  });
  const [mutedLocally, setMutedLocally] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const loadActiveAlerts = useCallback(async (authToken: string) => {
    try {
      const res = await apiFetch<{
        alerts: Array<{
          id: number;
          event_type: string;
          table_number: string;
          message: string;
          created_at: string;
        }>;
        sirenConfig: SirenConfig;
      }>('/api/alerts/active', {}, authToken);
      setSirenConfig(res.sirenConfig);
      setAlerts(
        res.alerts.map((a) => ({
          alertId: a.id,
          eventType: a.event_type,
          tableNumber: a.table_number,
          title: a.event_type === 'service_request' ? `Waiter Call — ${a.table_number}` : `Order Alert — ${a.table_number}`,
          message: a.message,
          createdAt: a.created_at,
        }))
      );
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (viewMode !== 'staff' || !token || !user) return;

    loadActiveAlerts(token);

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'subscribe:staff', token }));
    };
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as { type: string; payload?: Record<string, unknown> };

        if (msg.type === 'alert:siren' && msg.payload) {
          const alertPayload = msg.payload as unknown as StaffAlert;
          if (user.role === 'waiter' || user.role === 'kitchen' || user.role === 'admin') {
            setAlerts((prev) => {
              if (prev.some((p) => p.alertId === alertPayload.alertId)) return prev;
              return [alertPayload, ...prev];
            });
          }
          setRefreshSignal((s) => s + 1);
        } else if (msg.type === 'alert:acknowledged' && msg.payload) {
          const ackId = Number(msg.payload.alertId);
          setAlerts((prev) => prev.filter((a) => a.alertId !== ackId));
          setRefreshSignal((s) => s + 1);
        } else if (msg.type === 'settings:updated' && msg.payload?.sirenConfig) {
          setSirenConfig(msg.payload.sirenConfig as SirenConfig);
        } else if (
          [
            'order:created',
            'order:updated',
            'kot:created',
            'kot:updated',
            'service:created',
            'service:updated',
            'table:updated',
            'bill:generated',
          ].includes(msg.type)
        ) {
          setRefreshSignal((s) => s + 1);
        }
      } catch {
        // ignore
      }
    };

    return () => ws.close();
  }, [viewMode, token, user, loadActiveAlerts]);

  const handleAuthenticated = (newToken: string, authUser: AuthUser) => {
    setToken(newToken);
    setUser(authUser);
    if (authUser.role === 'waiter') setActiveModule('waiter');
    else if (authUser.role === 'kitchen') setActiveModule('kitchen');
    else if (authUser.role === 'billing') setActiveModule('pos');
    else setActiveModule('admin');
  };

  const handleSignOut = () => {
    setToken(null);
    setUser(null);
    setAlerts([]);
  };

  const handleAcknowledgeAlert = async (alertId: number) => {
    if (!token) return;
    setAlerts((prev) => prev.filter((a) => a.alertId !== alertId));
    try {
      await apiFetch(`/api/alerts/${alertId}/acknowledge`, { method: 'POST' }, token);
    } catch {
      // ignore
    }
  };

  if (viewMode === 'customer') {
    return <CustomerMenuView onOpenStaffPortal={() => setViewMode('staff')} />;
  }

  if (!token || !user) {
    return (
      <StaffAuthPortal
        onAuthenticated={handleAuthenticated}
        onBackToMenu={() => setViewMode('customer')}
      />
    );
  }

  const allowedModules: Array<{ id: StaffModule; label: string }> =
    user.role === 'admin'
      ? [
          { id: 'admin', label: 'Admin Console' },
          { id: 'waiter', label: 'Waiter Floor' },
          { id: 'kitchen', label: 'Kitchen KOT' },
          { id: 'pos', label: 'POS & Billing' },
        ]
      : user.role === 'waiter'
      ? [{ id: 'waiter', label: 'Waiter Dashboard' }]
      : user.role === 'kitchen'
      ? [{ id: 'kitchen', label: 'Kitchen KOT' }]
      : [{ id: 'pos', label: 'POS & Billing' }];

  const canHearSiren = user.role === 'waiter' || user.role === 'kitchen' || user.role === 'admin';

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-stone-900 flex flex-col">
      {/* Staff Portal Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-stone-200 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <IndraprasthaLogo className="w-8 h-8" />
            <span className="text-lg font-display font-bold text-emerald-950">Indraprastha Hotel</span>
          </div>

          <nav className="flex items-center gap-5 overflow-x-auto text-sm font-medium text-stone-600">
            {allowedModules.map((mod) => (
              <button
                key={mod.id}
                type="button"
                onClick={() => {
                  unlockStaffAudio();
                  setActiveModule(mod.id);
                }}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  activeModule === mod.id
                    ? 'border-emerald-900 text-emerald-950 font-semibold'
                    : 'border-transparent hover:text-emerald-900'
                }`}
              >
                {mod.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setViewMode('customer')}
              className="py-1 border-b-2 border-transparent hover:text-emerald-900 whitespace-nowrap shrink-0"
            >
              Digital Menu
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {canHearSiren && (
              <button
                type="button"
                onClick={() => {
                  unlockStaffAudio();
                  setMutedLocally((m) => !m);
                }}
                className="p-2 rounded-lg border border-stone-200 text-stone-700 hover:bg-stone-50"
                title={mutedLocally ? 'Unmute Siren Alerts' : 'Mute Siren Alerts'}
              >
                {mutedLocally ? <VolumeX className="w-4 h-4 text-red-600" /> : <Volume2 className="w-4 h-4 text-emerald-800" />}
              </button>
            )}
            {canHearSiren && alerts.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 text-xs font-mono font-bold tabular-nums">
                <BellRing className="w-3.5 h-3.5" />
                {alerts.length}
              </span>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out ({user.username})
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {activeModule === 'waiter' && (user.role === 'waiter' || user.role === 'admin') && (
          <WaiterDashboard token={token} user={user} refreshSignal={refreshSignal} />
        )}
        {activeModule === 'kitchen' && (user.role === 'kitchen' || user.role === 'admin') && (
          <KitchenDashboard token={token} refreshSignal={refreshSignal} />
        )}
        {activeModule === 'pos' && (user.role === 'billing' || user.role === 'admin') && (
          <PosDashboard token={token} user={user} refreshSignal={refreshSignal} />
        )}
        {activeModule === 'admin' && user.role === 'admin' && (
          <AdminDashboard token={token} refreshSignal={refreshSignal} />
        )}
      </main>

      {/* Staff-Only Siren & Popup Alert System */}
      {canHearSiren && (
        <StaffAlertOverlay
          alerts={alerts}
          sirenConfig={sirenConfig}
          mutedLocally={mutedLocally}
          onToggleMute={() => setMutedLocally((m) => !m)}
          onAcknowledge={handleAcknowledgeAlert}
        />
      )}
    </div>
  );
}
