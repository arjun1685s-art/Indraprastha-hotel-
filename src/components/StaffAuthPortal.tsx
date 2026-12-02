import React, { useEffect, useState } from 'react';
import { ArrowLeft, KeyRound, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import type { AuthUser } from '../types.ts';
import { apiFetch } from '../utils/api.ts';
import { unlockStaffAudio } from '../utils/siren.ts';
import { IndraprasthaLogo } from './BrandMark.tsx';

interface StaffAuthPortalProps {
  onAuthenticated: (token: string, user: AuthUser) => void;
  onBackToMenu: () => void;
}

export function StaffAuthPortal({ onAuthenticated, onBackToMenu }: StaffAuthPortalProps) {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [initialized, setInitialized] = useState(true);
  const [backendUnavailable, setBackendUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Login state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // First-run admin claim state
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminFullName, setAdminFullName] = useState('Indraprastha Manager');
  const [adminPassword, setAdminPassword] = useState('');
  const [createStarterStaff, setCreateStarterStaff] = useState(true);
  const [starterStaffPassword, setStarterStaffPassword] = useState('');

  useEffect(() => {
    apiFetch<{ initialized: boolean }>('/api/auth/status')
      .then((res) => {
        setInitialized(res.initialized);
        setBackendUnavailable(false);
      })
      .catch(() => {
        setInitialized(true);
        setBackendUnavailable(true);
      })
      .finally(() => setLoadingStatus(false));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    unlockStaffAudio();
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (createStarterStaff && starterStaffPassword.length < 6) {
      setError('Starter staff password must be at least 6 characters.');
      return;
    }
    setSubmitting(true);
    unlockStaffAudio();
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/bootstrap-admin', {
        method: 'POST',
        body: JSON.stringify({
          username: adminUsername,
          full_name: adminFullName,
          password: adminPassword,
          create_starter_staff: createStarterStaff,
          staff_password: starterStaffPassword,
        }),
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF9F6] flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-md">
        <button
          type="button"
          onClick={onBackToMenu}
          className="inline-flex items-center gap-2 text-sm font-medium text-stone-600 hover:text-emerald-900 mb-6 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Customer Digital Menu
        </button>

        <div className="bg-white border border-stone-200 rounded-2xl shadow-sm p-8">
          <div className="flex items-center gap-3.5 mb-6">
            <IndraprasthaLogo className="w-11 h-11 shrink-0" />
            <div>
              <h1 className="text-2xl font-display font-bold text-emerald-950">Indraprastha Hotel</h1>
              <p className="text-xs text-stone-500">Staff Operations & Management Portal</p>
            </div>
          </div>

          {loadingStatus ? (
            <div className="py-12 text-center text-sm text-stone-500">Verifying staff access configuration...</div>
          ) : !initialized ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
                <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm mb-1">
                  <ShieldCheck className="w-4 h-4" />
                  First-Run Administrator Setup
                </div>
                <p className="text-xs text-emerald-800 leading-relaxed">
                  Create your restaurant administrator credentials to unlock the Admin, Waiter, Kitchen KOT, and POS dashboards.
                </p>
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">{error}</div>
              )}

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Admin Username</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-800"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Administrator Full Name</label>
                <input
                  type="text"
                  required
                  value={adminFullName}
                  onChange={(e) => setAdminFullName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-800"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Admin Password (min 6 chars)</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Enter a strong password"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-800"
                />
              </div>

              <div className="pt-2 border-t border-stone-200">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createStarterStaff}
                    onChange={(e) => setCreateStarterStaff(e.target.checked)}
                    className="mt-0.5 rounded border-stone-300 text-emerald-800 focus:ring-emerald-800"
                  />
                  <span className="text-xs text-stone-700">
                    Also provision starter Waiter (<span className="font-mono">waiter1</span>), Kitchen (<span className="font-mono">kitchen1</span>), and POS Billing (<span className="font-mono">billing1</span>) accounts
                  </span>
                </label>
                {createStarterStaff && (
                  <div className="mt-3">
                    <label className="block text-xs font-medium text-stone-700 mb-1">Initial Staff Password (min 6 chars)</label>
                    <input
                      type="password"
                      required={createStarterStaff}
                      minLength={6}
                      value={starterStaffPassword}
                      onChange={(e) => setStarterStaffPassword(e.target.value)}
                      placeholder="Set password for waiter1, kitchen1, billing1"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-800"
                    />
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-4 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {submitting ? 'Setting up Indraprastha Hotel...' : 'Complete Administrator Setup'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              {backendUnavailable && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                  <strong>Static Preview Detected:</strong> Live Staff Login, Kitchen KOT, Waiter Sirens, and POS Billing require the Node.js backend (<span className="font-mono">npm start</span>). Customer Digital Menu &amp; Table QR Codes remain active.
                </div>
              )}
              <div className="flex items-center gap-2 text-sm font-medium text-stone-700 pb-2 border-b border-stone-100">
                <Lock className="w-4 h-4 text-emerald-800" />
                <span>Sign in with your Waiter, Kitchen, Billing, or Admin ID</span>
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">{error}</div>
              )}

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Staff Username</label>
                <div className="relative">
                  <UserCheck className="w-4 h-4 text-stone-400 absolute left-3.5 top-3" />
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. admin, waiter1, kitchen1, billing1"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Password</label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-stone-400 absolute left-3.5 top-3" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-800"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-4 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {submitting ? 'Signing in...' : 'Sign In to Dashboard'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
