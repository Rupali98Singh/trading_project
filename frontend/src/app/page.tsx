import Link from 'next/link';
import { Activity, ShieldCheck, Cpu, Layers, ArrowRight, Globe, Lock } from 'lucide-react';

const ADMIN_URL = process.env.NEXT_PUBLIC_ADMIN_URL || 'http://localhost:3001/login';

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100">
      {/* Top Demo Banner */}
      <div className="border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-center text-xs font-medium text-amber-300">
        SIMULATED DEMO ENVIRONMENT — No live liquidity providers, real-money deposits, or live execution are enabled.
      </div>

      {/* Navbar */}
      <header className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-cyan-500 text-slate-950 font-bold shadow-lg shadow-emerald-500/20">
            T
          </div>
          <span className="text-lg sm:text-xl font-bold tracking-tight">
            Tr<span className="text-emerald-400">AI</span>de.Online
          </span>
        </div>

        <nav className="flex items-center gap-2 sm:gap-4">
          <a
            href={ADMIN_URL}
            className="rounded-lg border border-slate-700 bg-[#0E1525] px-3 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:bg-[#131C31]"
          >
            Admin Portal
          </a>
          <Link
            href="/login"
            className="flex items-center gap-1.5 sm:gap-2 rounded-lg bg-emerald-500 px-3 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            Terminal <ArrowRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </Link>
        </nav>
      </header>

      {/* Hero */}
      <main className="mx-auto max-w-7xl px-6 pb-24 pt-16">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-medium text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            Multi-Broker Trading Infrastructure • Rust Trade Core • AI Copilot
          </div>
          <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-6xl">
            Broker-Grade Trading,{' '}
            <span className="bg-gradient-to-r from-emerald-400 to-cyan-400 bg-clip-text text-transparent">
              Provider-Agnostic
            </span>{' '}
            by Design.
          </h1>
          <p className="mt-6 text-lg leading-relaxed text-slate-400">
            Built with strict tenant isolation, decimal-safe financial accounting, double-entry ledger invariants,
            normalized LP/simulator adapters, and a read-only AI Trading Copilot.
          </p>

          <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
            <Link
              href="/login"
              className="flex items-center gap-2 rounded-xl bg-emerald-500 px-6 py-3.5 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400"
            >
              Open Trader Terminal <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href={ADMIN_URL}
              className="flex items-center gap-2 rounded-xl border border-slate-700 bg-[#0E1525] px-6 py-3.5 text-sm font-semibold text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-300"
            >
              Open Broker & Risk Admin
            </a>
          </div>
        </div>

        {/* Architecture Grid */}
        <div className="mt-20 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[
            {
              icon: Layers,
              title: 'Authoritative Trade Core',
              desc: 'Explicit order state machine, pre-trade margin & risk checks, idempotency keys, and immutable double-entry ledger journals.',
              color: 'text-emerald-400',
            },
            {
              icon: ShieldCheck,
              title: 'Strict Multi-Tenancy & RBAC',
              desc: 'Tenant scope derived from verified JWT context, PostgreSQL RLS, and 7 role-scoped portals across Trader, Broker, Dealer, Risk & IB.',
              color: 'text-cyan-400',
            },
            {
              icon: Cpu,
              title: 'Read-Only AI Trading Copilot',
              desc: 'Explains rejections, summarizes exposure, drafts strategy configs, and runs sandbox backtests without ever bypassing trade controls.',
              color: 'text-amber-400',
            },
            {
              icon: Globe,
              title: 'Connector Control Plane',
              desc: 'Normalized ExecutionAdapter trait supporting deterministic demo simulator, mock LP, and future certified FIX/REST liquidity providers.',
              color: 'text-emerald-400',
            },
            {
              icon: Activity,
              title: 'Real-Time Streaming Gateway',
              desc: 'Authenticated WebSocket feed with source-labelled quotes (EXECUTABLE, INDICATIVE, SIMULATED) and stale-price circuit breakers.',
              color: 'text-cyan-400',
            },
            {
              icon: Lock,
              title: 'Decimal-Safe Precision',
              desc: 'Zero binary floating-point arithmetic for balances, margins, prices, or P&L — powered by rust_decimal and decimal.js.',
              color: 'text-rose-400',
            },
          ].map((card) => (
            <div
              key={card.title}
              className="rounded-2xl border border-slate-800 bg-[#0E1525]/80 p-6 transition hover:border-slate-700"
            >
              <card.icon className={`h-6 w-6 ${card.color}`} />
              <h3 className="mt-4 text-lg font-semibold text-white">{card.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">{card.desc}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
