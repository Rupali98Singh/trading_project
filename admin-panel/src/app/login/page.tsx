'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { adminFetch, setAdminSession } from '@/lib/api';
import { Shield, Mail, Lock, ArrowRight, AlertCircle } from 'lucide-react';

const ROLE_PRESETS = [
  { label: 'Super Admin', email: 'superadmin@traide.online', desc: 'Tenants & Connectors' },
  { label: 'Alpha Broker Admin', email: 'admin@alpha-fx.demo', desc: 'Config, Users, Accounts' },
  { label: 'Prime Broker Admin', email: 'admin@prime-cfd.demo', desc: 'Prime Tenant Config' },
  { label: 'Dealer Ops', email: 'dealer@alpha-fx.demo', desc: 'Blotter & Exceptions' },
  { label: 'Risk Manager', email: 'risk@alpha-fx.demo', desc: 'Exposure & Kill Switch' },
  { label: 'IB / Partner', email: 'partner@alpha-fx.demo', desc: 'Referrals & Rebates' },
  { label: 'Compliance Auditor', email: 'auditor@alpha-fx.demo', desc: 'Read-Only Audit Trail' },
];

export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('admin@alpha-fx.demo');
  const [password, setPassword] = useState('DemoPass123!');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await adminFetch<{ access_token: string; user: { role: string } }>('/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (res.user.role === 'TRADER') {
        setError('Trader accounts must sign in on the Trader Terminal (port 3000).');
        setLoading(false);
        return;
      }
      setAdminSession(res.access_token, res.user);
      router.push('/dashboard');
    } catch (err) {
      setError((err as Error).message || 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#070B14] px-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-[#0E1525] p-8 shadow-2xl">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-400 to-emerald-500 text-slate-950 font-bold">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="text-base font-bold text-white">TrAIde Control Plane</div>
              <div className="text-[11px] text-slate-400">Admin • Broker • Dealer • Risk • Partner</div>
            </div>
          </div>
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-amber-300">
            SANDBOX / DEMO
          </span>
        </div>

        <div className="mb-4">
          <div className="mb-2 text-xs font-medium text-slate-400">Select Demo Role Preset</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {ROLE_PRESETS.map((p) => (
              <button
                key={p.email}
                type="button"
                onClick={() => {
                  setEmail(p.email);
                  setPassword('DemoPass123!');
                }}
                className={`rounded-lg border p-2 text-left transition ${
                  email === p.email
                    ? 'border-cyan-500/60 bg-cyan-500/10 text-cyan-300'
                    : 'border-slate-800 bg-[#131C31] text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="text-xs font-semibold">{p.label}</div>
                <div className="text-[10px] text-slate-400">{p.desc}</div>
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs text-slate-400">Staff Email</label>
            <div className="relative">
              <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-700 bg-[#131C31] py-2 pl-9 pr-3 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Password</label>
            <div className="relative">
              <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-700 bg-[#131C31] py-2 pl-9 pr-3 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
          >
            {loading ? 'Authenticating...' : 'Enter Control Plane'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
