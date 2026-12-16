'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cpu,
  FileText,
  LogOut,
  Menu,
  Power,
  ShieldAlert,
  Sliders,
  Users,
  X,
} from 'lucide-react';
import { adminFetch, clearAdminSession, getAdminToken, getAdminUser } from '@/lib/api';

type SectionId = 'tenants' | 'connectors' | 'broker' | 'accounts' | 'dealer' | 'risk' | 'partner' | 'audit';

export default function AdminDashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<ReturnType<typeof getAdminUser>>(null);
  const [section, setSection] = useState<SectionId>('broker');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Data states
  const [tenants, setTenants] = useState<Array<{ id: string; slug: string; name: string; status: string; operatingModel: string }>>([]);
  const [connectors, setConnectors] = useState<Array<{ id: string; name: string; category: string; environment: string; status: string; latencyMs: number; capabilities: string[] }>>([]);
  const [brokerCfg, setBrokerCfg] = useState<{ brandName: string; defaultLeverage: number; commissionPerLot: string; markupBps: string; executionModel: string; version: number } | null>(null);
  const [accounts, setAccounts] = useState<Array<{ account: { id: string; accountNumber: string; leverage: number; status: string }; balance: string; equity: string }>>([]);
  const [instruments, setInstruments] = useState<Array<{ id: string; symbol: string; assetClass: string; enabled: boolean }>>([]);
  const [blotter, setBlotter] = useState<{ orders: Array<{ id: string; symbol: string; side: string; orderType: string; volume: string; status: string; correlationId: string }>; exceptions: Array<{ id: string; type: string; message: string; status: string }> }>({ orders: [], exceptions: [] });
  const [riskData, setRiskData] = useState<{ exposure: Array<{ symbol: string; buyLots: string; sellLots: string; netLots: string }>; globalKillSwitch: boolean; staleMarketMode: boolean; riskProfile?: { killSwitchActive: boolean; maxOrderVolume: string } } | null>(null);
  const [reconciliation, setReconciliation] = useState<{ ordersCount: number; executionsCount: number; openPositionsCount: number; unbalancedJournals: number; totalCommission: string; realizedPnlTotal: string; status: string } | null>(null);
  const [partnerData, setPartnerData] = useState<{ referralCode: string; referralLink: string; attributedClientsCount: number; totalVolumeLots: string; earnedCommissionUsd: string; clients: Array<{ accountNumber: string; status: string }> } | null>(null);
  const [auditEvents, setAuditEvents] = useState<Array<{ id: string; action: string; resourceType: string; resourceId: string; reason?: string; occurredAt: string }>>([]);

  // Forms
  const [newTenantName, setNewTenantName] = useState('');
  const [newTenantSlug, setNewTenantSlug] = useState('');
  const [newAcctEmail, setNewAcctEmail] = useState('');
  const [newAcctName, setNewAcctName] = useState('');
  const [newAcctBal, setNewAcctBal] = useState('50000.00');

  const loadForRole = useCallback(async (role: string) => {
    try {
      if (role === 'SUPER_ADMIN') {
        const [tRes, cRes] = await Promise.all([
          adminFetch<{ tenants: typeof tenants }>('/v1/super-admin/tenants'),
          adminFetch<{ connectors: typeof connectors }>('/v1/connectors'),
        ]);
        setTenants(tRes.tenants);
        setConnectors(cRes.connectors);
      }
      if (['BROKER_ADMIN', 'SUPER_ADMIN'].includes(role)) {
        const [cfgRes, acctRes, instRes] = await Promise.all([
          adminFetch<{ config: typeof brokerCfg }>('/v1/broker/config'),
          adminFetch<{ accounts: typeof accounts }>('/v1/accounts'),
          adminFetch<{ instruments: typeof instruments }>('/v1/instruments'),
        ]);
        setBrokerCfg(cfgRes.config);
        setAccounts(acctRes.accounts);
        setInstruments(instRes.instruments);
      }
      if (['DEALER', 'BROKER_ADMIN', 'RISK_MANAGER', 'SUPER_ADMIN'].includes(role)) {
        const [bRes, rRes, recRes] = await Promise.all([
          adminFetch<typeof blotter>('/v1/dealer/blotter'),
          adminFetch<NonNullable<typeof riskData>>('/v1/risk/exposure'),
          adminFetch<NonNullable<typeof reconciliation>>('/api/v1/reconciliation'),
        ]);
        setBlotter(bRes);
        setRiskData(rRes);
        setReconciliation(recRes);
      }
      if (['PARTNER', 'BROKER_ADMIN', 'SUPER_ADMIN'].includes(role)) {
        const pRes = await adminFetch<NonNullable<typeof partnerData>>('/v1/partner/summary');
        setPartnerData(pRes);
      }
      if (['BROKER_ADMIN', 'SUPER_ADMIN', 'RISK_MANAGER', 'AUDITOR'].includes(role)) {
        const aRes = await adminFetch<{ events: typeof auditEvents }>('/v1/audit');
        setAuditEvents(aRes.events);
      }
    } catch {
      // ignore role-restricted endpoints
    }
  }, []);

  useEffect(() => {
    const token = getAdminToken();
    const u = getAdminUser();
    if (!token || !u) {
      router.push('/login');
      return;
    }
    setUser(u);
    if (u.role === 'SUPER_ADMIN') setSection('tenants');
    else if (u.role === 'DEALER') setSection('dealer');
    else if (u.role === 'RISK_MANAGER') setSection('risk');
    else if (u.role === 'PARTNER') setSection('partner');
    else if (u.role === 'AUDITOR') setSection('audit');
    else setSection('broker');
    loadForRole(u.role);
  }, [router, loadForRole]);

  async function handleProvisionTenant(e: React.FormEvent) {
    e.preventDefault();
    await adminFetch('/v1/super-admin/tenants', {
      method: 'POST',
      body: JSON.stringify({ name: newTenantName, slug: newTenantSlug }),
    });
    setNewTenantName('');
    setNewTenantSlug('');
    setStatusMsg('Tenant provisioned successfully.');
    if (user) loadForRole(user.role);
  }

  async function handleTestConnector(id: string) {
    const res = await adminFetch<{ testResult: string; connector: { latencyMs: number } }>(`/v1/connectors/${id}/test`, {
      method: 'POST',
    });
    setStatusMsg(`Connector ${id}: ${res.testResult} (${res.connector.latencyMs}ms)`);
    if (user) loadForRole(user.role);
  }

  async function handleSaveBrokerConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!brokerCfg) return;
    await adminFetch('/v1/broker/config', {
      method: 'PUT',
      body: JSON.stringify(brokerCfg),
    });
    setStatusMsg('Broker configuration saved and audited.');
    if (user) loadForRole(user.role);
  }

  async function handleCreateDemoAccount(e: React.FormEvent) {
    e.preventDefault();
    await adminFetch('/v1/broker/accounts', {
      method: 'POST',
      body: JSON.stringify({ email: newAcctEmail, fullName: newAcctName, initialBalance: newAcctBal }),
    });
    setNewAcctEmail('');
    setNewAcctName('');
    setStatusMsg('Demo trading account provisioned & funded via double-entry ledger.');
    if (user) loadForRole(user.role);
  }

  async function handleToggleInstrument(id: string, enabled: boolean) {
    await adminFetch(`/v1/broker/instruments/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled: !enabled }),
    });
    setStatusMsg(`Instrument ${id} ${!enabled ? 'enabled' : 'disabled'}.`);
    if (user) loadForRole(user.role);
  }

  async function handleKillSwitch(scope: 'TENANT' | 'GLOBAL', active: boolean) {
    await adminFetch('/v1/risk/kill-switch', {
      method: 'POST',
      body: JSON.stringify({ scope, active, reason: 'Operator toggled kill switch from Control Plane' }),
    });
    setStatusMsg(`${scope} kill switch ${active ? 'ACTIVATED' : 'DEACTIVATED'}.`);
    if (user) loadForRole(user.role);
  }

  async function handleStaleToggle(active: boolean) {
    await adminFetch('/v1/risk/stale-mode', {
      method: 'POST',
      body: JSON.stringify({ active }),
    });
    setStatusMsg(`Market data stale mode ${active ? 'ENABLED' : 'DISABLED'}.`);
    if (user) loadForRole(user.role);
  }

  async function handleResolveException(id: string) {
    await adminFetch(`/v1/dealer/exceptions/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Reviewed and cleared by Dealer Operations' }),
    });
    setStatusMsg('Dealer exception resolved.');
    if (user) loadForRole(user.role);
  }

  const navItems: Array<{ id: SectionId; label: string; icon: typeof Building2; roles: string[] }> = [
    { id: 'tenants', label: 'Tenant Provisioning', icon: Building2, roles: ['SUPER_ADMIN'] },
    { id: 'connectors', label: 'Connector Control Plane', icon: Cpu, roles: ['SUPER_ADMIN', 'BROKER_ADMIN'] },
    { id: 'broker', label: 'Broker Config & Symbols', icon: Sliders, roles: ['BROKER_ADMIN'] },
    { id: 'accounts', label: 'Users & Demo Accounts', icon: Users, roles: ['BROKER_ADMIN'] },
    { id: 'dealer', label: 'Dealer Blotter & Queue', icon: Activity, roles: ['DEALER', 'BROKER_ADMIN', 'RISK_MANAGER', 'SUPER_ADMIN'] },
    { id: 'risk', label: 'Risk & Kill Switches', icon: ShieldAlert, roles: ['RISK_MANAGER', 'BROKER_ADMIN', 'SUPER_ADMIN'] },
    { id: 'partner', label: 'IB / Partner Portal', icon: CheckCircle2, roles: ['PARTNER'] },
    { id: 'audit', label: 'Immutable Audit Trail', icon: FileText, roles: ['BROKER_ADMIN', 'SUPER_ADMIN', 'RISK_MANAGER', 'AUDITOR'] },
  ];

  return (
    <div className="flex min-h-screen flex-col md:flex-row bg-[#070B14] text-slate-100">
      {/* Mobile / Tablet Top Header */}
      <header className="flex items-center justify-between border-b border-slate-800 bg-[#0E1525] px-4 py-3 md:hidden">
        <div>
          <div className="text-sm font-bold text-white">TrAIde Control Plane</div>
          <div className="text-[11px] font-semibold text-cyan-400">{user?.role} • {user?.tenantName}</div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="rounded-lg border border-slate-700 bg-[#131C31] p-2 text-slate-200"
          aria-label="Toggle Menu"
        >
          {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>

      {/* Sidebar (Desktop fixed, Mobile/Tablet toggleable) */}
      <aside className={`${mobileMenuOpen ? 'flex' : 'hidden'} md:flex w-full md:w-64 shrink-0 flex-col border-b md:border-b-0 md:border-r border-slate-800 bg-[#0E1525]`}>
        <div className="hidden md:block border-b border-slate-800 p-4">
          <div className="text-sm font-bold text-white">TrAIde Control Plane</div>
          <div className="mt-1 text-[11px] text-cyan-400 font-semibold">{user?.role}</div>
          <div className="text-[11px] text-slate-400 truncate">{user?.tenantName}</div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems
            .filter((item) => !user || item.roles.includes(user.role))
            .map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  setSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition ${
                  section === item.id
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                    : 'text-slate-400 hover:bg-[#131C31] hover:text-white'
                }`}
              >
                <item.icon className="h-4 w-4" />
                {item.label}
              </button>
            ))}
        </nav>

        <div className="border-t border-slate-800 p-3">
          <button
            onClick={() => {
              clearAdminSession();
              router.push('/login');
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#131C31] py-2 text-xs text-slate-300 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-6">
        {statusMsg && (
          <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
            {statusMsg}
          </div>
        )}

        {section === 'tenants' && (
          <div className="space-y-6">
            <h1 className="text-xl font-bold">Super Admin — Broker Tenant Provisioning</h1>
            <form onSubmit={handleProvisionTenant} className="grid gap-3 rounded-xl border border-slate-800 bg-[#0E1525] p-4 sm:grid-cols-3">
              <input
                value={newTenantName}
                onChange={(e) => setNewTenantName(e.target.value)}
                placeholder="Brokerage Name (e.g. Zenith Markets)"
                required
                className="rounded-lg border border-slate-700 bg-[#131C31] px-3 py-2 text-xs text-white"
              />
              <input
                value={newTenantSlug}
                onChange={(e) => setNewTenantSlug(e.target.value)}
                placeholder="Tenant Slug (e.g. zenith-fx)"
                required
                className="rounded-lg border border-slate-700 bg-[#131C31] px-3 py-2 text-xs text-white"
              />
              <button type="submit" className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400">
                Provision Tenant
              </button>
            </form>

            <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="pb-2">Tenant ID</th>
                    <th className="pb-2">Name</th>
                    <th className="pb-2">Model</th>
                    <th className="pb-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {tenants.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 font-mono text-cyan-300">{t.id}</td>
                      <td className="py-2.5 font-medium">{t.name}</td>
                      <td className="py-2.5">{t.operatingModel}</td>
                      <td className="py-2.5">
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">{t.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {section === 'connectors' && (
          <div className="space-y-4">
            <h1 className="text-xl font-bold">Connector Control Plane (Sandbox)</h1>
            <div className="grid gap-4 md:grid-cols-2">
              {connectors.map((c) => (
                <div key={c.id} className="rounded-xl border border-slate-800 bg-[#0E1525] p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">{c.name}</span>
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">{c.status}</span>
                  </div>
                  <div className="text-xs text-slate-400">
                    Category: {c.category} • Env: {c.environment} • Latency: {c.latencyMs}ms
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {c.capabilities.map((cap) => (
                      <span key={cap} className="rounded bg-[#131C31] px-2 py-0.5 text-[10px] text-cyan-300">
                        {cap}
                      </span>
                    ))}
                  </div>
                  <button
                    onClick={() => handleTestConnector(c.id)}
                    className="mt-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
                  >
                    Run Health & Contract Test
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {section === 'broker' && brokerCfg && (
          <div className="space-y-6">
            <h1 className="text-xl font-bold">Broker Configuration & Instrument Master</h1>
            <form onSubmit={handleSaveBrokerConfig} className="grid gap-4 rounded-xl border border-slate-800 bg-[#0E1525] p-5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-slate-400">Brand Name (v{brokerCfg.version})</label>
                <input
                  value={brokerCfg.brandName}
                  onChange={(e) => setBrokerCfg({ ...brokerCfg, brandName: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-[#131C31] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Default Leverage</label>
                <input
                  type="number"
                  value={brokerCfg.defaultLeverage}
                  onChange={(e) => setBrokerCfg({ ...brokerCfg, defaultLeverage: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-700 bg-[#131C31] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Commission / Lot (USD)</label>
                <input
                  value={brokerCfg.commissionPerLot}
                  onChange={(e) => setBrokerCfg({ ...brokerCfg, commissionPerLot: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-[#131C31] px-3 py-2 text-xs text-white font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Execution Model</label>
                <input
                  value={brokerCfg.executionModel}
                  disabled
                  className="w-full rounded-lg border border-slate-800 bg-[#0B111E] px-3 py-2 text-xs text-amber-300"
                />
              </div>
              <div className="sm:col-span-2">
                <button type="submit" className="rounded-lg bg-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400">
                  Save Versioned Configuration
                </button>
              </div>
            </form>

            <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
              <h2 className="mb-3 text-sm font-semibold">Tenant Instrument Enable / Disable</h2>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {instruments.map((inst) => (
                  <div key={inst.id} className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#131C31] p-3 text-xs">
                    <div>
                      <div className="font-bold text-white">{inst.symbol}</div>
                      <div className="text-[10px] text-slate-400">{inst.assetClass}</div>
                    </div>
                    <button
                      onClick={() => handleToggleInstrument(inst.id, inst.enabled)}
                      className={`rounded px-2.5 py-1 text-[10px] font-semibold ${
                        inst.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {inst.enabled ? 'ENABLED' : 'DISABLED'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {section === 'accounts' && (
          <div className="space-y-6">
            <h1 className="text-xl font-bold">Users & Demo Trading Accounts</h1>
            <form onSubmit={handleCreateDemoAccount} className="grid gap-3 rounded-xl border border-slate-800 bg-[#0E1525] p-4 sm:grid-cols-4">
              <input
                value={newAcctName}
                onChange={(e) => setNewAcctName(e.target.value)}
                placeholder="Trader Full Name"
                required
                className="rounded-lg border border-slate-700 bg-[#131C31] px-3 py-2 text-xs text-white"
              />
              <input
                type="email"
                value={newAcctEmail}
                onChange={(e) => setNewAcctEmail(e.target.value)}
                placeholder="Trader Email"
                required
                className="rounded-lg border border-slate-700 bg-[#131C31] px-3 py-2 text-xs text-white"
              />
              <input
                value={newAcctBal}
                onChange={(e) => setNewAcctBal(e.target.value)}
                placeholder="Demo Balance USD"
                className="rounded-lg border border-slate-700 bg-[#131C31] px-3 py-2 text-xs font-mono text-white"
              />
              <button type="submit" className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400">
                Create Demo Account
              </button>
            </form>

            <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="pb-2">Account #</th>
                    <th className="pb-2">Leverage</th>
                    <th className="pb-2">Balance</th>
                    <th className="pb-2">Equity</th>
                    <th className="pb-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {accounts.map((a) => (
                    <tr key={a.account.id}>
                      <td className="py-2.5 font-mono text-white">{a.account.accountNumber}</td>
                      <td className="py-2.5">1:{a.account.leverage}</td>
                      <td className="py-2.5 font-mono">${a.balance}</td>
                      <td className="py-2.5 font-mono text-emerald-400">${a.equity}</td>
                      <td className="py-2.5">{a.account.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {section === 'dealer' && (
          <div className="space-y-6">
            <h1 className="text-xl font-bold">Dealer Operations — Order Blotter & Exception Queue</h1>
            <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
              <h2 className="mb-3 text-sm font-semibold text-amber-300 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4" /> Exception Queue ({blotter.exceptions.filter((e) => e.status === 'OPEN').length} Open)
              </h2>
              <div className="space-y-2">
                {blotter.exceptions.length === 0 ? (
                  <div className="text-xs text-slate-500">No dealer exceptions queued.</div>
                ) : (
                  blotter.exceptions.map((exc) => (
                    <div key={exc.id} className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#131C31] p-3 text-xs">
                      <div>
                        <span className="font-bold text-rose-300">{exc.type}</span> — {exc.message}
                      </div>
                      {exc.status === 'OPEN' ? (
                        <button
                          onClick={() => handleResolveException(exc.id)}
                          className="rounded bg-cyan-500/20 px-3 py-1 text-cyan-300 hover:bg-cyan-500/30"
                        >
                          Acknowledge & Resolve
                        </button>
                      ) : (
                        <span className="text-emerald-400">RESOLVED</span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {reconciliation && (
              <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-semibold text-white">Daily Reconciliation Summary</span>
                  <span className={`rounded px-2 py-0.5 text-xs font-bold ${reconciliation.status === 'MATCHED' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
                    {reconciliation.status}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-6">
                  <div><div className="text-slate-400">Orders</div><div className="font-mono text-white">{reconciliation.ordersCount}</div></div>
                  <div><div className="text-slate-400">Executions</div><div className="font-mono text-white">{reconciliation.executionsCount}</div></div>
                  <div><div className="text-slate-400">Open Pos</div><div className="font-mono text-white">{reconciliation.openPositionsCount}</div></div>
                  <div><div className="text-slate-400">Unbalanced</div><div className="font-mono text-white">{reconciliation.unbalancedJournals}</div></div>
                  <div><div className="text-slate-400">Commission</div><div className="font-mono text-white">${reconciliation.totalCommission}</div></div>
                  <div><div className="text-slate-400">Realized P&L</div><div className="font-mono text-white">${reconciliation.realizedPnlTotal}</div></div>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
              <h2 className="mb-3 text-sm font-semibold">Live Demo Order Blotter</h2>
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="pb-2">Symbol</th>
                    <th className="pb-2">Side</th>
                    <th className="pb-2">Type</th>
                    <th className="pb-2">Volume</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2">Correlation ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {blotter.orders.map((o) => (
                    <tr key={o.id}>
                      <td className="py-2 font-semibold">{o.symbol}</td>
                      <td className={o.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>{o.side}</td>
                      <td className="py-2">{o.orderType}</td>
                      <td className="py-2 font-mono">{o.volume}</td>
                      <td className="py-2">{o.status}</td>
                      <td className="py-2 font-mono text-[10px] text-slate-500">{o.correlationId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {section === 'risk' && riskData && (
          <div className="space-y-6">
            <h1 className="text-xl font-bold">Risk Management — Exposure & Operational Controls</h1>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
                <div className="text-xs text-slate-400">Tenant Kill Switch</div>
                <div className="mt-2 flex items-center justify-between">
                  <span className={`font-bold ${riskData.riskProfile?.killSwitchActive ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {riskData.riskProfile?.killSwitchActive ? 'HALTED' : 'ACTIVE'}
                  </span>
                  <button
                    onClick={() => handleKillSwitch('TENANT', !riskData.riskProfile?.killSwitchActive)}
                    className="flex items-center gap-1 rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/30"
                  >
                    <Power className="h-3.5 w-3.5" /> Toggle
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
                <div className="text-xs text-slate-400">Global Kill Switch</div>
                <div className="mt-2 flex items-center justify-between">
                  <span className={`font-bold ${riskData.globalKillSwitch ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {riskData.globalKillSwitch ? 'HALTED' : 'ACTIVE'}
                  </span>
                  <button
                    onClick={() => handleKillSwitch('GLOBAL', !riskData.globalKillSwitch)}
                    className="flex items-center gap-1 rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/30"
                  >
                    <Power className="h-3.5 w-3.5" /> Toggle
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
                <div className="text-xs text-slate-400">Market Data Stale Mode</div>
                <div className="mt-2 flex items-center justify-between">
                  <span className={`font-bold ${riskData.staleMarketMode ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {riskData.staleMarketMode ? 'STALE SIMULATED' : 'FRESH'}
                  </span>
                  <button
                    onClick={() => handleStaleToggle(!riskData.staleMarketMode)}
                    className="rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/30"
                  >
                    Simulate Stale
                  </button>
                </div>
              </div>
            </div>

            {reconciliation && (
              <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-semibold text-white">Daily Reconciliation Summary</span>
                  <span className={`rounded px-2 py-0.5 text-xs font-bold ${reconciliation.status === 'MATCHED' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
                    {reconciliation.status}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-6">
                  <div><div className="text-slate-400">Orders</div><div className="font-mono text-white">{reconciliation.ordersCount}</div></div>
                  <div><div className="text-slate-400">Executions</div><div className="font-mono text-white">{reconciliation.executionsCount}</div></div>
                  <div><div className="text-slate-400">Open Pos</div><div className="font-mono text-white">{reconciliation.openPositionsCount}</div></div>
                  <div><div className="text-slate-400">Unbalanced</div><div className="font-mono text-white">{reconciliation.unbalancedJournals}</div></div>
                  <div><div className="text-slate-400">Commission</div><div className="font-mono text-white">${reconciliation.totalCommission}</div></div>
                  <div><div className="text-slate-400">Realized P&L</div><div className="font-mono text-white">${reconciliation.realizedPnlTotal}</div></div>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
              <h2 className="mb-3 text-sm font-semibold">Net Exposure by Instrument</h2>
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="pb-2">Symbol</th>
                    <th className="pb-2">Buy Lots</th>
                    <th className="pb-2">Sell Lots</th>
                    <th className="pb-2">Net Lots</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {riskData.exposure.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-500">No open exposure.</td>
                    </tr>
                  ) : (
                    riskData.exposure.map((e) => (
                      <tr key={e.symbol}>
                        <td className="py-2 font-semibold">{e.symbol}</td>
                        <td className="py-2 font-mono text-emerald-400">{e.buyLots}</td>
                        <td className="py-2 font-mono text-rose-400">{e.sellLots}</td>
                        <td className="py-2 font-mono text-white">{e.netLots}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {section === 'partner' && partnerData && (
          <div className="space-y-6">
            <h1 className="text-xl font-bold">Introducing Broker (IB) / Partner Portal</h1>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
                <div className="text-xs text-slate-400">Attributed Demo Clients</div>
                <div className="mt-1 text-2xl font-bold text-white">{partnerData.attributedClientsCount}</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
                <div className="text-xs text-slate-400">Traded Volume (Lots)</div>
                <div className="mt-1 text-2xl font-bold font-mono text-cyan-400">{partnerData.totalVolumeLots}</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4">
                <div className="text-xs text-slate-400">Earned Commission Rebate</div>
                <div className="mt-1 text-2xl font-bold font-mono text-emerald-400">${partnerData.earnedCommissionUsd}</div>
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4 text-xs">
              <div className="text-slate-400 mb-1">Your Referral Link</div>
              <div className="font-mono text-cyan-300 bg-[#131C31] p-2.5 rounded-lg">{partnerData.referralLink}</div>
            </div>
          </div>
        )}

        {section === 'audit' && (
          <div className="space-y-4">
            <h1 className="text-xl font-bold">Immutable Audit Trail</h1>
            <div className="rounded-xl border border-slate-800 bg-[#0E1525] p-4 space-y-2">
              {auditEvents.length === 0 ? (
                <div className="text-xs text-slate-500">No privileged actions recorded yet.</div>
              ) : (
                auditEvents.map((ev) => (
                  <div key={ev.id} className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#131C31] p-3 text-xs">
                    <div>
                      <span className="font-bold text-cyan-300">{ev.action}</span> on{' '}
                      <span className="font-mono text-slate-300">{ev.resourceType}:{ev.resourceId}</span>
                      {ev.reason && <div className="text-slate-400 mt-0.5">Reason: {ev.reason}</div>}
                    </div>
                    <span className="font-mono text-[10px] text-slate-500">{ev.occurredAt}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
