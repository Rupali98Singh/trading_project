'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiFetch, setSession } from '@/lib/api';
import { Lock, Mail, ArrowRight, AlertCircle } from 'lucide-react';

const DEMO_PRESETS = [
  { label: 'Alex Mercer (VIP)', email: 'trader@alpha-fx.demo', tenant: 'Alpha FX • $100k' },
  { label: 'Rohit Sharma', email: 'rohit.trader@alpha-fx.demo', tenant: 'Alpha FX • $25k' },
  { label: 'Priya Nair', email: 'priya.trader@alpha-fx.demo', tenant: 'Alpha FX • $50k' },
  { label: 'Sofia Lindqvist', email: 'trader@prime-cfd.demo', tenant: 'Prime CFD • $50k' },
  { label: 'Vikram Mehta', email: 'vikram.trader@prime-cfd.demo', tenant: 'Prime CFD • $75k' },
];

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('trader@alpha-fx.demo');
  const [password, setPassword] = useState('DemoPass123!');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ access_token: string; user: unknown }>('/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setSession(res.access_token, res.user);
      router.push('/terminal');
    } catch (err) {
      setError((err as Error).message || 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#070B14] px-4 py-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0E1525] p-5 sm:p-8 shadow-2xl">
        <div className="mb-6 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-cyan-500 text-slate-950 font-bold">
              T
            </div>
            <span className="text-lg font-bold">
              Tr<span className="text-emerald-400">AI</span>de.Online
            </span>
          </Link>
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
            DEMO MODE
          </span>
        </div>

        <h1 className="text-2xl font-bold text-white">Trader Terminal Sign In</h1>
        <p className="mt-1 text-sm text-slate-400">Tenant-isolated simulated demo workspace.</p>

        {/* Quick Demo Presets */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {DEMO_PRESETS.map((p) => (
            <button
              key={p.email}
              type="button"
              onClick={() => {
                setEmail(p.email);
                setPassword('DemoPass123!');
              }}
              className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                email === p.email
                  ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-300'
                  : 'border-slate-800 bg-[#131C31] text-slate-300 hover:border-slate-700'
              }`}
            >
              <div className="font-semibold">{p.label}</div>
              <div className="text-[10px] text-slate-400">{p.tenant}</div>
            </button>
          ))}
        </div>

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">Email</label>
            <div className="relative">
              <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-700 bg-[#131C31] py-2 pl-9 pr-3 text-sm text-white outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">Password</label>
            <div className="relative">
              <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-700 bg-[#131C31] py-2 pl-9 pr-3 text-sm text-white outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {loading ? 'Signing in...' : 'Enter Trader Terminal'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="mt-6 border-t border-slate-800 pt-4 text-center text-xs text-slate-500">
          Looking for Broker, Dealer, Risk, or Super Admin?{' '}
          <a href={process.env.NEXT_PUBLIC_ADMIN_URL || 'http://localhost:3001/login'} className="text-cyan-400 hover:underline">
            Go to Admin Panel
          </a>
        </div>
      </div>
    </div>
  );
}
