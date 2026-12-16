'use client';

import { useEffect, useMemo, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Activity,
  Bot,
  Download,
  LogOut,
  Search,
  Send,
  ShieldAlert,
  Star,
  TrendingUp,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { apiFetch, clearSession, getStoredUser, getToken, WS_URL } from '@/lib/api';
import { CandlestickChart, type Candle } from '@/components/CandlestickChart';

interface Quote {
  instrumentId: string;
  symbol: string;
  provider: string;
  sourceType: string;
  bid: string;
  ask: string;
  changePct: string;
  stale: boolean;
}

interface Instrument {
  id: string;
  symbol: string;
  displayName: string;
  assetClass: string;
  contractSize: string;
  pricePrecision: number;
  minVolume: string;
  maxVolume: string;
  volumeStep: string;
  enabled: boolean;
  quote?: Quote;
}

interface AccountSummary {
  account: { id: string; accountNumber: string; leverage: number; status: string; currency: string };
  balance: string;
  equity: string;
  usedMargin: string;
  freeMargin: string;
  marginLevel: string;
  openPnl: string;
}

interface Order {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT' | 'STOP' | 'STOP_LIMIT';
  volume: string;
  limitPrice?: string;
  stopPrice?: string;
  avgFillPrice?: string;
  status: string;
  rejectionCode?: string;
  rejectionReason?: string;
  createdAt: string;
}

interface Position {
  id: string;
  instrumentId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  volume: string;
  openPrice: string;
  stopLoss?: string;
  takeProfit?: string;
  commissionPaid: string;
  realizedPnl: string;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;
}

interface JournalEntry {
  id: string;
  sourceEvent: string;
  description: string;
  postedAt: string;
  lines: Array<{ ledgerAccountId: string; debit: string; credit: string; currency: string }>;
}

export default function TraderTerminalPage() {
  const router = useRouter();
  const [user, setUser] = useState<ReturnType<typeof getStoredUser>>(null);
  const [summary, setSummary] = useState<AccountSummary | null>(null);
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState('inst_eurusd');
  const [candles, setCandles] = useState<Candle[]>([]);
  const [timeframe, setTimeframe] = useState('M5');
  const [showSma, setShowSma] = useState(true);
  const [showEma, setShowEma] = useState(false);
  const [showRsi, setShowRsi] = useState(false);
  const [showMacd, setShowMacd] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [staleMode, setStaleMode] = useState(false);

  // Mobile / Tablet responsive view switcher
  const [mobileView, setMobileView] = useState<'markets' | 'chart' | 'order' | 'blotter' | 'ai'>('chart');

  // Market watch filters
  const [search, setSearch] = useState('');
  const [onlyWatchlist, setOnlyWatchlist] = useState(false);

  // Order ticket state
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT' | 'STOP' | 'STOP_LIMIT'>('MARKET');
  const [timeInForce, setTimeInForce] = useState<'GTC' | 'IOC' | 'FOK' | 'DAY'>('GTC');
  const [maxSlippagePoints, setMaxSlippagePoints] = useState('10');
  const [volume, setVolume] = useState('0.10');
  const [triggerPrice, setTriggerPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [previewInfo, setPreviewInfo] = useState<{ requiredMargin: string; freeMarginAfter: string; estimatedCommission: string } | null>(null);
  const [orderFeedback, setOrderFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Blotter state
  const [activeTab, setActiveTab] = useState<'positions' | 'pending' | 'orders' | 'ledger'>('positions');
  const [orders, setOrders] = useState<Order[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [journals, setJournals] = useState<JournalEntry[]>([]);

  // AI Copilot state
  const [aiOpen, setAiOpen] = useState(true);
  const [aiInput, setAiInput] = useState('');
  const [aiMessages, setAiMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string; blocked?: boolean }>>([
    {
      role: 'assistant',
      text: 'Hello! I am the **TrAIde AI Copilot** (Read-Only Advisory). Ask me to summarize your demo account, explain an order rejection, or draft a sandbox strategy.',
    },
  ]);
  const [aiLoading, setAiLoading] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [acctRes, instRes, wlRes, ordRes, posRes, jrnRes] = await Promise.all([
        apiFetch<{ accounts: AccountSummary[] }>('/v1/accounts'),
        apiFetch<{ instruments: Instrument[]; marketDataMode: string }>('/v1/instruments'),
        apiFetch<{ instrumentIds: string[] }>('/v1/watchlists'),
        apiFetch<{ orders: Order[] }>('/v1/orders'),
        apiFetch<{ positions: Position[] }>('/v1/positions'),
        apiFetch<{ journals: JournalEntry[] }>('/v1/transactions'),
      ]);
      if (acctRes.accounts[0]) setSummary(acctRes.accounts[0]);
      setInstruments(instRes.instruments);
      setStaleMode(instRes.marketDataMode === 'STALE_SIMULATED');
      setWatchlist(wlRes.instrumentIds);
      setOrders(ordRes.orders);
      setPositions(posRes.positions);
      setJournals(jrnRes.journals);
    } catch {
      router.push('/login');
    }
  }, [router]);

  useEffect(() => {
    const token = getToken();
    const u = getStoredUser();
    if (!token || !u) {
      router.push('/login');
      return;
    }
    setUser(u);
    loadAll();

    const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.quotes) {
          setStaleMode(msg.marketDataMode === 'STALE_SIMULATED');
          const quoteMap = new Map<string, Quote>(msg.quotes.map((q: Quote) => [q.instrumentId, q]));
          setInstruments((prev) =>
            prev.map((inst) => ({
              ...inst,
              quote: quoteMap.get(inst.id) ?? inst.quote,
            }))
          );
        }
      } catch {
        // ignore malformed frame
      }
    };

    const poll = setInterval(() => {
      apiFetch<{ accounts: AccountSummary[] }>('/v1/accounts')
        .then((r) => r.accounts[0] && setSummary(r.accounts[0]))
        .catch(() => {});
    }, 3000);

    return () => {
      ws.close();
      clearInterval(poll);
    };
  }, [router, loadAll]);

  useEffect(() => {
    if (!getToken()) return;
    apiFetch<{ candles: Candle[] }>(`/v1/instruments/${selectedId}/candles`)
      .then((r) => setCandles(r.candles))
      .catch(() => {});
  }, [selectedId, timeframe]);

  const selectedInst = useMemo(
    () => instruments.find((i) => i.id === selectedId) ?? instruments[0],
    [instruments, selectedId]
  );

  const filteredInstruments = useMemo(() => {
    return instruments.filter((i) => {
      if (!i.enabled) return false;
      if (onlyWatchlist && !watchlist.includes(i.id)) return false;
      if (search && !i.symbol.toLowerCase().includes(search.toLowerCase()) && !i.displayName.toLowerCase().includes(search.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [instruments, onlyWatchlist, watchlist, search]);

  const estimatedMargin = useMemo(() => {
    if (!selectedInst || !selectedInst.quote || !summary) return '0.00';
    const px = Number(side === 'BUY' ? selectedInst.quote.ask : selectedInst.quote.bid);
    const vol = Number(volume) || 0;
    const cs = Number(selectedInst.contractSize) || 1;
    return ((vol * cs * px) / (summary.account.leverage || 100)).toFixed(2);
  }, [selectedInst, side, volume, summary]);

  async function toggleFavorite(instId: string) {
    const next = watchlist.includes(instId) ? watchlist.filter((id) => id !== instId) : [...watchlist, instId];
    setWatchlist(next);
    await apiFetch('/v1/watchlists', { method: 'PUT', body: JSON.stringify({ instrumentIds: next }) }).catch(() => {});
  }

  async function handleSubmitOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!summary || !selectedInst) return;
    setSubmitting(true);
    setOrderFeedback(null);
    try {
      const idempotencyKey = `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await apiFetch<{ order_id: string; status: string }>('/api/v1/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          account_id: summary.account.id,
          symbol: selectedInst.symbol,
          side: side.toLowerCase(),
          type: orderType.toLowerCase(),
          volume,
          limit_price: orderType === 'LIMIT' || orderType === 'STOP_LIMIT' ? triggerPrice : undefined,
          stop_price: orderType === 'STOP' || orderType === 'STOP_LIMIT' ? triggerPrice : undefined,
          stop_loss: stopLoss || undefined,
          take_profit: takeProfit || undefined,
          time_in_force: timeInForce,
          max_slippage_points: Number(maxSlippagePoints) || 10,
        }),
      });
      setOrderFeedback({ type: 'ok', msg: `Order ${res.order_id.slice(0, 12)} → ${res.status}` });
      await loadAll();
    } catch (err) {
      const e = err as Error & { code?: string };
      setOrderFeedback({ type: 'err', msg: `${e.code || 'REJECTED'}: ${e.message}` });
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePreviewOrder() {
    if (!selectedInst || !summary) return;
    try {
      const res = await apiFetch<{ valid: boolean; requiredMargin: string; freeMarginAfter: string; estimatedCommission: string }>(
        '/api/v1/orders/preview',
        {
          method: 'POST',
          body: JSON.stringify({
            account_id: summary.account.id,
            symbol: selectedInst.symbol,
            side: side.toLowerCase(),
            type: orderType.toLowerCase(),
            volume,
            limit_price: orderType === 'LIMIT' || orderType === 'STOP_LIMIT' ? triggerPrice : undefined,
            stop_price: orderType === 'STOP' || orderType === 'STOP_LIMIT' ? triggerPrice : undefined,
          }),
        }
      );
      setPreviewInfo(res);
    } catch (err) {
      setOrderFeedback({ type: 'err', msg: (err as Error).message });
    }
  }

  async function handleClosePosition(posId: string, partialVolume?: string) {
    try {
      await apiFetch(`/api/v1/positions/${posId}/close`, {
        method: 'POST',
        body: JSON.stringify(partialVolume ? { volume: partialVolume } : {}),
      });
      await loadAll();
    } catch (err) {
      setOrderFeedback({ type: 'err', msg: (err as Error).message });
    }
  }

  async function handleCloseAllPositions() {
    try {
      await apiFetch('/api/v1/positions/close-all', { method: 'POST', body: JSON.stringify({}) });
      await loadAll();
    } catch (err) {
      setOrderFeedback({ type: 'err', msg: (err as Error).message });
    }
  }

  async function handleCancelOrder(orderId: string) {
    try {
      await apiFetch(`/v1/orders/${orderId}/cancel`, { method: 'POST' });
      await loadAll();
    } catch (err) {
      setOrderFeedback({ type: 'err', msg: (err as Error).message });
    }
  }

  function downloadStatementCsv() {
    const rows = ['JournalID,Event,Description,PostedAt,Account,Debit,Credit,Currency'];
    for (const j of journals) {
      for (const l of j.lines) {
        rows.push(`${j.id},${j.sourceEvent},"${j.description}",${j.postedAt},${l.ledgerAccountId},${l.debit},${l.credit},${l.currency}`);
      }
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `traide-demo-statement-${summary?.account.accountNumber || 'acct'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleAiSend(e: React.FormEvent) {
    e.preventDefault();
    if (!aiInput.trim()) return;
    const msg = aiInput.trim();
    setAiInput('');
    setAiMessages((prev) => [...prev, { role: 'user', text: msg }]);
    setAiLoading(true);
    try {
      const res = await apiFetch<{ reply: string; guardrailBlocked: boolean }>('/v1/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ message: msg, account_id: summary?.account.id }),
      });
      setAiMessages((prev) => [...prev, { role: 'assistant', text: res.reply, blocked: res.guardrailBlocked }]);
    } catch (err) {
      setAiMessages((prev) => [...prev, { role: 'assistant', text: `Error: ${(err as Error).message}` }]);
    } finally {
      setAiLoading(false);
    }
  }

  const openPositions = positions.filter((p) => p.status === 'OPEN');
  const pendingOrders = orders.filter((o) => o.status === 'ACKNOWLEDGED');

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#070B14] text-slate-100">
      {/* Top Account & Status Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#0E1525] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-cyan-500 text-slate-950 font-bold">
            T
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold tracking-tight">TrAIde Terminal</span>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 border border-amber-500/30">
                DEMO / SIMULATED
              </span>
              {staleMode && (
                <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300 border border-rose-500/40 animate-pulse">
                  STALE MARKET DATA
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-400">
              {user?.tenantName} • {summary?.account.accountNumber} (1:{summary?.account.leverage})
            </div>
          </div>
        </div>

        {/* Metrics */}
        {summary && (
          <div className="flex w-full lg:w-auto items-center justify-between lg:justify-start gap-4 overflow-x-auto py-1 text-xs tabular-nums">
            <div>
              <div className="text-[10px] uppercase text-slate-400">Balance</div>
              <div className="font-mono font-semibold text-white">${summary.balance}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">Equity</div>
              <div className="font-mono font-semibold text-white">${summary.equity}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">Used Margin</div>
              <div className="font-mono font-semibold text-slate-300">${summary.usedMargin}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">Free Margin</div>
              <div className="font-mono font-semibold text-emerald-400">${summary.freeMargin}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">Open P&L</div>
              <div
                className={`font-mono font-semibold ${
                  Number(summary.openPnl) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {Number(summary.openPnl) >= 0 ? '+' : ''}${summary.openPnl}
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <div
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] ${
              wsConnected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            {wsConnected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {wsConnected ? 'STREAM LIVE' : 'OFFLINE'}
          </div>

          <button
            onClick={() => setAiOpen(!aiOpen)}
            className={`hidden lg:flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              aiOpen
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                : 'border-slate-700 bg-[#131C31] text-slate-300 hover:border-slate-500'
            }`}
          >
            <Bot className="h-3.5 w-3.5" /> AI Copilot
          </button>

          <button
            onClick={() => {
              clearSession();
              router.push('/login');
            }}
            className="rounded-lg border border-slate-700 bg-[#131C31] p-1.5 text-slate-400 hover:text-white"
            title="Sign Out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex flex-1 flex-col lg:flex-row overflow-hidden">
        {/* Left: Market Watch */}
        <aside className={`${mobileView === 'markets' ? 'flex' : 'hidden'} lg:flex w-full lg:w-72 shrink-0 flex-1 lg:flex-initial flex-col border-r border-slate-800 bg-[#0B111E] overflow-hidden`}>
          <div className="border-b border-slate-800 p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">Market Watch</span>
              <button
                onClick={() => setOnlyWatchlist(!onlyWatchlist)}
                className={`flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium ${
                  onlyWatchlist ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-400'
                }`}
              >
                <Star className="h-3 w-3" /> Favorites
              </button>
            </div>
            <div className="relative">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search symbol..."
                className="w-full rounded-lg border border-slate-800 bg-[#131C31] py-1.5 pl-8 pr-2.5 text-xs text-white outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
            {filteredInstruments.map((inst) => {
              const active = inst.id === selectedInst?.id;
              const q = inst.quote;
              return (
                <div
                  key={inst.id}
                  onClick={() => {
                    setSelectedId(inst.id);
                    setMobileView('chart');
                  }}
                  className={`cursor-pointer px-3 py-2.5 transition ${
                    active ? 'bg-emerald-500/10 border-l-2 border-l-emerald-400' : 'hover:bg-[#131C31]/60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavorite(inst.id);
                        }}
                        className={watchlist.includes(inst.id) ? 'text-amber-400' : 'text-slate-600 hover:text-slate-400'}
                      >
                        <Star className="h-3 w-3 fill-current" />
                      </button>
                      <span className="text-xs font-bold text-white">{inst.symbol}</span>
                      <span className="rounded bg-slate-800 px-1 py-0.2 text-[9px] text-slate-400">
                        {inst.assetClass}
                      </span>
                    </div>
                    <span className={`text-[10px] font-mono ${q?.stale ? 'text-rose-400' : 'text-emerald-400'}`}>
                      {q?.stale ? 'STALE' : 'SIM'}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between font-mono text-xs tabular-nums">
                    <span className="text-rose-400">{q?.bid ?? '—'}</span>
                    <span className="text-[10px] text-slate-500">
                      {q ? (Number(q.ask) - Number(q.bid)).toFixed(inst.pricePrecision) : '—'}
                    </span>
                    <span className="text-emerald-400">{q?.ask ?? '—'}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Center: Chart + Bottom Blotter */}
        <main className={`${mobileView === 'chart' || mobileView === 'blotter' ? 'flex' : 'hidden'} lg:flex flex-1 flex-col overflow-hidden`}>
          {/* Chart Toolbar */}
          <div className={`${mobileView === 'chart' ? 'flex' : 'hidden'} lg:flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0E1525] px-4 py-2`}>
            <div className="flex items-center gap-2 sm:gap-3">
              <TrendingUp className="h-4 w-4 text-emerald-400" />
              <span className="text-sm font-bold text-white">{selectedInst?.symbol}</span>
              <span className="hidden sm:inline text-xs text-slate-400">{selectedInst?.displayName}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {['M1', 'M5', 'M15', 'H1', 'H4', 'D1'].map((tf) => (
                <button
                  key={tf}
                  onClick={() => setTimeframe(tf)}
                  className={`rounded px-2 py-0.5 text-xs font-medium ${
                    timeframe === tf ? 'bg-emerald-500 text-slate-950' : 'bg-[#131C31] text-slate-400 hover:text-white'
                  }`}
                >
                  {tf}
                </button>
              ))}
              <button
                onClick={() => setShowSma(!showSma)}
                className={`ml-2 rounded px-2 py-0.5 text-xs font-medium border ${
                  showSma ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300' : 'border-slate-700 text-slate-400'
                }`}
              >
                SMA(14)
              </button>
              <button
                onClick={() => setShowEma(!showEma)}
                className={`rounded px-2 py-0.5 text-xs font-medium border ${
                  showEma ? 'border-amber-500/50 bg-amber-500/15 text-amber-300' : 'border-slate-700 text-slate-400'
                }`}
              >
                EMA(20)
              </button>
              <button
                onClick={() => { setShowRsi(!showRsi); if (!showRsi) setShowMacd(false); }}
                className={`rounded px-2 py-0.5 text-xs font-medium border ${
                  showRsi ? 'border-purple-500/50 bg-purple-500/15 text-purple-300' : 'border-slate-700 text-slate-400'
                }`}
              >
                RSI
              </button>
              <button
                onClick={() => { setShowMacd(!showMacd); if (!showMacd) setShowRsi(false); }}
                className={`rounded px-2 py-0.5 text-xs font-medium border ${
                  showMacd ? 'border-sky-500/50 bg-sky-500/15 text-sky-300' : 'border-slate-700 text-slate-400'
                }`}
              >
                MACD
              </button>
            </div>
          </div>

          {/* Chart Canvas */}
          <div className={`${mobileView === 'chart' ? 'flex-1' : 'hidden'} lg:block lg:flex-none lg:h-[52%] min-h-[240px] border-b border-slate-800 bg-[#090E1A]`}>
            <CandlestickChart
              symbol={selectedInst?.symbol ?? 'EUR/USD'}
              candles={candles}
              bid={selectedInst?.quote?.bid}
              ask={selectedInst?.quote?.ask}
              precision={selectedInst?.pricePrecision ?? 5}
              showSma={showSma}
              showEma={showEma}
              showRsi={showRsi}
              showMacd={showMacd}
            />
          </div>

          {/* Mobile Quick Trade Bar under Chart */}
          {mobileView === 'chart' && (
            <div className="grid grid-cols-2 gap-2 border-b border-slate-800 bg-[#0E1525] p-2.5 lg:hidden">
              <button
                type="button"
                onClick={() => {
                  setSide('SELL');
                  setMobileView('order');
                }}
                className="rounded-lg border border-rose-500/40 bg-rose-500/15 py-2 text-center"
              >
                <div className="text-[10px] font-bold text-rose-300">SELL</div>
                <div className="font-mono text-sm font-bold text-white tabular-nums">{selectedInst?.quote?.bid ?? '—'}</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSide('BUY');
                  setMobileView('order');
                }}
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 py-2 text-center"
              >
                <div className="text-[10px] font-bold text-emerald-300">BUY</div>
                <div className="font-mono text-sm font-bold text-white tabular-nums">{selectedInst?.quote?.ask ?? '—'}</div>
              </button>
            </div>
          )}

          {/* Bottom Blotter */}
          <div className={`${mobileView === 'blotter' ? 'flex' : 'hidden'} lg:flex flex-1 flex-col overflow-hidden bg-[#0B111E]`}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 sm:px-4 py-2">
              <div className="flex flex-wrap gap-1.5 sm:gap-2">
                {[
                  { id: 'positions', label: `Open Positions (${openPositions.length})` },
                  { id: 'pending', label: `Pending Orders (${pendingOrders.length})` },
                  { id: 'orders', label: `Order History (${orders.length})` },
                  { id: 'ledger', label: `Ledger Journals (${journals.length})` },
                ].map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setActiveTab(t.id as typeof activeTab)}
                    className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                      activeTab === t.id
                        ? 'bg-[#131C31] text-emerald-400 border border-emerald-500/30'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <button
                onClick={downloadStatementCsv}
                className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#131C31] px-2.5 py-1 text-xs text-slate-300 hover:text-white"
              >
                <Download className="h-3.5 w-3.5" /> Statement CSV
              </button>
            </div>

            <div className="flex-1 overflow-auto p-3">
              {activeTab === 'positions' && (
                <table className="w-full min-w-[560px] text-left text-xs tabular-nums">
                  <thead className="text-[11px] uppercase text-slate-500 border-b border-slate-800">
                    <tr>
                      <th className="pb-2">Symbol</th>
                      <th className="pb-2">Side</th>
                      <th className="pb-2">Volume</th>
                      <th className="pb-2">Open Price</th>
                      <th className="pb-2">SL / TP</th>
                      <th className="pb-2">Commission</th>
                      <th className="pb-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50">
                    {openPositions.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          No open demo positions. Use the Order Ticket on the right to place a simulated trade.
                        </td>
                      </tr>
                    ) : (
                      openPositions.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2 font-semibold text-white">{p.symbol}</td>
                          <td className={`py-2 font-bold ${p.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {p.side}
                          </td>
                          <td className="py-2 font-mono">{p.volume}</td>
                          <td className="py-2 font-mono">{p.openPrice}</td>
                          <td className="py-2 font-mono text-slate-400">
                            {p.stopLoss || '—'} / {p.takeProfit || '—'}
                          </td>
                          <td className="py-2 font-mono text-slate-400">${p.commissionPaid}</td>
                          <td className="py-2 text-right space-x-1.5">
                            {Number(p.volume) >= 0.02 && (
                              <button
                                onClick={() => handleClosePosition(p.id, (Number(p.volume) / 2).toFixed(2))}
                                className="rounded bg-amber-500/20 px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/30"
                              >
                                Close 50%
                              </button>
                            )}
                            <button
                              onClick={() => handleClosePosition(p.id)}
                              className="rounded bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/30"
                            >
                              Close
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                    {openPositions.length > 1 && (
                      <tr>
                        <td colSpan={7} className="pt-2 text-right">
                          <button
                            onClick={handleCloseAllPositions}
                            className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20"
                          >
                            Close All ({openPositions.length})
                          </button>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}

              {activeTab === 'pending' && (
                <table className="w-full min-w-[560px] text-left text-xs tabular-nums">
                  <thead className="text-[11px] uppercase text-slate-500 border-b border-slate-800">
                    <tr>
                      <th className="pb-2">Symbol</th>
                      <th className="pb-2">Type</th>
                      <th className="pb-2">Side</th>
                      <th className="pb-2">Volume</th>
                      <th className="pb-2">Trigger</th>
                      <th className="pb-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50">
                    {pendingOrders.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500">No pending Limit or Stop orders.</td>
                      </tr>
                    ) : (
                      pendingOrders.map((o) => (
                        <tr key={o.id}>
                          <td className="py-2 font-semibold text-white">{o.symbol}</td>
                          <td className="py-2">{o.orderType}</td>
                          <td className={o.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>{o.side}</td>
                          <td className="py-2 font-mono">{o.volume}</td>
                          <td className="py-2 font-mono">{o.limitPrice || o.stopPrice}</td>
                          <td className="py-2 text-right">
                            <button
                              onClick={() => handleCancelOrder(o.id)}
                              className="rounded bg-slate-800 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                            >
                              Cancel
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}

              {activeTab === 'orders' && (
                <table className="w-full min-w-[560px] text-left text-xs tabular-nums">
                  <thead className="text-[11px] uppercase text-slate-500 border-b border-slate-800">
                    <tr>
                      <th className="pb-2">Symbol</th>
                      <th className="pb-2">Type</th>
                      <th className="pb-2">Side</th>
                      <th className="pb-2">Volume</th>
                      <th className="pb-2">Fill Price</th>
                      <th className="pb-2">Status</th>
                      <th className="pb-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50">
                    {orders.map((o) => (
                      <tr key={o.id}>
                        <td className="py-2 font-semibold text-white">{o.symbol}</td>
                        <td className="py-2">{o.orderType}</td>
                        <td className={o.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>{o.side}</td>
                        <td className="py-2 font-mono">{o.volume}</td>
                        <td className="py-2 font-mono">{o.avgFillPrice || '—'}</td>
                        <td className="py-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              o.status === 'FILLED'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : o.status === 'REJECTED'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {o.status}
                          </span>
                        </td>
                        <td className="py-2 text-slate-400">{o.rejectionCode || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {activeTab === 'ledger' && (
                <div className="space-y-2">
                  {journals.map((j) => (
                    <div key={j.id} className="rounded-lg border border-slate-800 bg-[#0E1525] p-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-emerald-400">{j.sourceEvent}</span>
                        <span className="font-mono text-[10px] text-slate-500">{j.postedAt}</span>
                      </div>
                      <div className="mt-0.5 text-slate-300">{j.description}</div>
                      <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px] text-slate-400">
                        {j.lines.map((l, idx) => (
                          <div key={idx} className="flex justify-between rounded bg-[#131C31] px-2 py-1">
                            <span>{l.ledgerAccountId}</span>
                            <span>
                              DR {l.debit} / CR {l.credit}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </main>

        {/* Right: Order Ticket */}
        <aside className={`${mobileView === 'order' ? 'flex' : 'hidden'} lg:flex w-full lg:w-80 shrink-0 flex-1 lg:flex-initial flex-col border-l border-slate-800 bg-[#0E1525] p-4 overflow-y-auto`}>
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300">Order Ticket</span>
            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
              DEMO
            </span>
          </div>

          {/* Buy/Sell Quote Boxes */}
          <div className="grid grid-cols-2 gap-2 mb-4">
            <button
              type="button"
              onClick={() => setSide('SELL')}
              className={`rounded-xl border p-2.5 text-left transition ${
                side === 'SELL'
                  ? 'border-rose-500 bg-rose-500/15 text-rose-300'
                  : 'border-slate-800 bg-[#131C31] text-slate-400 hover:border-slate-700'
              }`}
            >
              <div className="text-[10px] font-bold uppercase">SELL (BID)</div>
              <div className="mt-0.5 font-mono text-base font-bold text-white tabular-nums">
                {selectedInst?.quote?.bid ?? '—'}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setSide('BUY')}
              className={`rounded-xl border p-2.5 text-left transition ${
                side === 'BUY'
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-[#131C31] text-slate-400 hover:border-slate-700'
              }`}
            >
              <div className="text-[10px] font-bold uppercase">BUY (ASK)</div>
              <div className="mt-0.5 font-mono text-base font-bold text-white tabular-nums">
                {selectedInst?.quote?.ask ?? '—'}
              </div>
            </button>
          </div>

          <form onSubmit={handleSubmitOrder} className="space-y-3 text-xs">
            <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#131C31] p-1">
              {(['MARKET', 'LIMIT', 'STOP', 'STOP_LIMIT'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setOrderType(t)}
                  className={`rounded-md py-1.5 text-[10px] font-semibold transition ${
                    orderType === t ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t === 'STOP_LIMIT' ? 'STP-LMT' : t}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-slate-400">Time in Force</label>
                <select
                  value={timeInForce}
                  onChange={(e) => setTimeInForce(e.target.value as 'GTC' | 'IOC' | 'FOK' | 'DAY')}
                  className="w-full rounded-lg border border-slate-700 bg-[#131C31] px-2.5 py-1.5 font-mono text-white outline-none focus:border-emerald-500"
                >
                  <option value="GTC">GTC</option>
                  <option value="IOC">IOC</option>
                  <option value="FOK">FOK</option>
                  <option value="DAY">DAY</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Max Slippage (pts)</label>
                <input
                  type="number"
                  min={0}
                  value={maxSlippagePoints}
                  onChange={(e) => setMaxSlippagePoints(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#131C31] px-2.5 py-1.5 font-mono text-white outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-slate-400">Volume (Lots)</label>
              <input
                type="text"
                value={volume}
                onChange={(e) => setVolume(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#131C31] px-3 py-2 font-mono text-white outline-none focus:border-emerald-500"
              />
            </div>

            {orderType !== 'MARKET' && (
              <div>
                <label className="mb-1 block text-slate-400">{orderType} Price</label>
                <input
                  type="text"
                  value={triggerPrice}
                  onChange={(e) => setTriggerPrice(e.target.value)}
                  required
                  placeholder={selectedInst?.quote?.ask}
                  className="w-full rounded-lg border border-slate-700 bg-[#131C31] px-3 py-2 font-mono text-white outline-none focus:border-emerald-500"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-slate-400">Stop Loss</label>
                <input
                  type="text"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-lg border border-slate-700 bg-[#131C31] px-2.5 py-2 font-mono text-white outline-none focus:border-rose-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Take Profit</label>
                <input
                  type="text"
                  value={takeProfit}
                  onChange={(e) => setTakeProfit(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-lg border border-slate-700 bg-[#131C31] px-2.5 py-2 font-mono text-white outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#0B111E] p-2.5 space-y-1 text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-400">Est. Initial Margin</span>
                <span className="font-mono font-semibold text-white">${previewInfo?.requiredMargin ?? estimatedMargin}</span>
              </div>
              {previewInfo && (
                <>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Free Margin After</span>
                    <span className="font-mono text-slate-200">${previewInfo.freeMarginAfter}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Est. Commission</span>
                    <span className="font-mono text-slate-200">${previewInfo.estimatedCommission}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between">
                <span className="text-slate-400">Source Type</span>
                <span className="font-mono text-emerald-400">{selectedInst?.quote?.sourceType || 'SIMULATED'}</span>
              </div>
              <button
                type="button"
                onClick={handlePreviewOrder}
                className="mt-1 w-full rounded border border-slate-700 py-1 text-[10px] font-semibold text-cyan-300 hover:bg-slate-800"
              >
                Preview Margin & Cost
              </button>
            </div>

            {orderFeedback && (
              <div
                className={`rounded-lg border px-3 py-2 text-[11px] ${
                  orderFeedback.type === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                {orderFeedback.msg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className={`w-full rounded-xl py-3 text-xs font-bold uppercase tracking-wider text-slate-950 transition disabled:opacity-50 ${
                side === 'BUY' ? 'bg-emerald-500 hover:bg-emerald-400' : 'bg-rose-500 hover:bg-rose-400 text-white'
              }`}
            >
              {submitting ? 'Submitting...' : `Place Demo ${side} ${orderType}`}
            </button>
          </form>
        </aside>

        {/* Far Right: AI Trading Copilot Drawer */}
        <aside className={`${mobileView === 'ai' ? 'flex' : 'hidden'} ${aiOpen ? 'lg:flex' : 'lg:hidden'} w-full lg:w-80 shrink-0 flex-1 lg:flex-initial flex-col border-l border-slate-800 bg-[#0B111E] overflow-hidden`}>
            <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-cyan-400" />
                <span className="text-xs font-bold text-white">AI Trading Copilot</span>
              </div>
              <button onClick={() => setAiOpen(false)} className="text-slate-500 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="border-b border-cyan-500/20 bg-cyan-500/5 px-3 py-1.5 text-[10px] text-cyan-300 flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              Read-only mode • Data: SIMULATED • Cannot execute trades
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
              {aiMessages.map((m, i) => (
                <div
                  key={i}
                  className={`rounded-xl p-3 leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'ml-6 bg-emerald-500/15 border border-emerald-500/30 text-emerald-100'
                      : m.blocked
                      ? 'mr-4 bg-amber-500/10 border border-amber-500/30 text-amber-200'
                      : 'mr-4 bg-[#131C31] border border-slate-800 text-slate-200'
                  }`}
                >
                  {m.text}
                </div>
              ))}
              {aiLoading && <div className="text-[11px] text-cyan-400 animate-pulse">Analyzing authorized context...</div>}
            </div>

            <div className="border-t border-slate-800 p-2.5">
              <div className="mb-2 flex flex-wrap gap-1">
                {['Summarize my account', 'Explain INSUFFICIENT_MARGIN', 'Draft strategy'].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => setAiInput(prompt)}
                    className="rounded bg-[#131C31] px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-800"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
              <form onSubmit={handleAiSend} className="flex gap-1.5">
                <input
                  value={aiInput}
                  onChange={(e) => setAiInput(e.target.value)}
                  placeholder="Ask Copilot..."
                  className="flex-1 rounded-lg border border-slate-700 bg-[#131C31] px-2.5 py-1.5 text-xs text-white outline-none focus:border-cyan-500"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-cyan-500 p-2 text-slate-950 hover:bg-cyan-400"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          </aside>
      </div>

      {/* Mobile & Tablet Bottom Navigation Bar */}
      <nav className="grid grid-cols-5 border-t border-slate-800 bg-[#0E1525] lg:hidden">
        {[
          { id: 'markets', label: 'Markets', icon: Search },
          { id: 'chart', label: 'Chart', icon: TrendingUp },
          { id: 'order', label: 'Trade', icon: Activity },
          { id: 'blotter', label: `Pos (${openPositions.length})`, icon: Download },
          { id: 'ai', label: 'Copilot', icon: Bot },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = mobileView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileView(tab.id as typeof mobileView)}
              className={`flex flex-col items-center justify-center gap-1 py-2 text-[10px] font-semibold transition ${
                active ? 'text-emerald-400 bg-emerald-500/10' : 'text-slate-400'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
