import React, { useEffect } from 'react';
import { BellRing, CheckCircle2, Volume2, VolumeX } from 'lucide-react';
import type { SirenConfig, StaffAlert } from '../types.ts';
import { playStaffSiren, unlockStaffAudio } from '../utils/siren.ts';

interface StaffAlertOverlayProps {
  alerts: StaffAlert[];
  sirenConfig: SirenConfig;
  mutedLocally: boolean;
  onToggleMute: () => void;
  onAcknowledge: (alertId: number) => void;
}

export function StaffAlertOverlay({
  alerts,
  sirenConfig,
  mutedLocally,
  onToggleMute,
  onAcknowledge,
}: StaffAlertOverlayProps) {
  useEffect(() => {
    if (alerts.length === 0 || !sirenConfig.enabled || mutedLocally) {
      return;
    }

    unlockStaffAudio();
    playStaffSiren(sirenConfig.soundStyle);

    const intervalMs = Math.max(4, sirenConfig.repeatSeconds || 12) * 1000;
    const timer = window.setInterval(() => {
      playStaffSiren(sirenConfig.soundStyle);
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [alerts.length, sirenConfig.enabled, sirenConfig.soundStyle, sirenConfig.repeatSeconds, mutedLocally]);

  if (alerts.length === 0) return null;

  const latest = alerts[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/70 backdrop-blur-sm p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="staff-alert-title"
    >
      <div className="w-full max-w-lg bg-white border-2 border-amber-500 rounded-2xl shadow-2xl overflow-hidden">
        <div className="bg-emerald-950 text-white px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-stone-950 flex items-center justify-center">
              <BellRing className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs uppercase tracking-wider text-amber-300 font-semibold">
                Active Staff Alert · {alerts.length} Pending
              </p>
              <h3 id="staff-alert-title" className="text-lg font-display font-semibold text-white">
                {latest.title}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleMute}
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
            title={mutedLocally ? 'Unmute local siren' : 'Mute local siren'}
          >
            {mutedLocally ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
            <div>
              <p className="text-xs text-amber-800 font-medium">Table Number</p>
              <p className="text-3xl font-display font-bold text-emerald-950 tabular-nums">{latest.tableNumber}</p>
            </div>
            <div className="text-right">
              {latest.kotNumber && (
                <p className="text-sm font-mono font-semibold text-emerald-900">{latest.kotNumber}</p>
              )}
              {latest.orderNumber && (
                <p className="text-xs font-mono text-stone-500">{latest.orderNumber}</p>
              )}
            </div>
          </div>

          <div className="bg-stone-50 border border-stone-200 rounded-xl p-4">
            <p className="text-xs font-medium text-stone-500 mb-1.5">Order / Service Request Details</p>
            {latest.items && latest.items.length > 0 ? (
              <ul className="space-y-1.5">
                {latest.items.map((item, idx) => (
                  <li key={idx} className="flex items-center justify-between text-sm font-medium text-stone-900">
                    <span>{item.name}</span>
                    <span className="font-mono font-semibold text-emerald-900 tabular-nums">× {item.quantity}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-base font-medium text-stone-900">{latest.message}</p>
            )}
          </div>

          {alerts.length > 1 && (
            <p className="text-xs text-stone-500">
              + {alerts.length - 1} additional alert{alerts.length - 1 > 1 ? 's' : ''} queued after this one.
            </p>
          )}

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                unlockStaffAudio();
                onAcknowledge(latest.alertId);
              }}
              className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white font-semibold text-sm transition-colors whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              Acknowledge & Stop Siren
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
