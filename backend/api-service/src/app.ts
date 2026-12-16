import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { v4 as uuid } from 'uuid';
import { TradeCoreEngine } from './store/tradeCore.js';
import { AiCopilotService } from './ai/copilot.js';
import { requireAuth, requireRole, requestIdMiddleware, signAccessToken } from './middleware/auth.js';
import { d } from './domain/financial.js';
import { createApiV1Router, type WsEventBroadcaster } from './routes/apiV1.js';

export function createApp(core = new TradeCoreEngine(), broadcastEvent?: WsEventBroadcaster) {
  const app = express();
  const ai = new AiCopilotService(core);

  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(requestIdMiddleware);

  // Health
  app.get('/health', (_req, res) => {
    res.json({
      status: 'healthy',
      service: 'traide-api-service',
      execution_mode: 'DEMO',
      market_data_mode: core.staleMarketMode ? 'STALE_SIMULATED' : 'SIMULATED',
      global_kill_switch: core.globalKillSwitch,
    });
  });

  // --------------------------------------------------------------------------
  // AUTHENTICATION
  // --------------------------------------------------------------------------
  app.post('/v1/auth/login', (req, res) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid login payload.', request_id: req.requestId } });
      return;
    }

    const user = Array.from(core.users.values()).find(
      (u) => u.email.toLowerCase() === parsed.data.email.toLowerCase()
    );
    if (!user || !bcrypt.compareSync(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.', request_id: req.requestId } });
      return;
    }

    const token = signAccessToken({
      userId: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
    });

    const tenant = core.tenants.get(user.tenantId);
    res.json({
      access_token: token,
      token_type: 'Bearer',
      user: {
        id: user.id,
        tenantId: user.tenantId,
        tenantName: tenant?.name ?? user.tenantId,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        referralCode: user.referralCode,
      },
    });
  });

  app.get('/v1/auth/me', requireAuth, (req, res) => {
    const user = core.users.get(req.auth!.userId);
    const tenant = core.tenants.get(req.auth!.tenantId);
    res.json({
      user: user
        ? {
            id: user.id,
            tenantId: user.tenantId,
            tenantName: tenant?.name ?? user.tenantId,
            email: user.email,
            fullName: user.fullName,
            role: user.role,
            referralCode: user.referralCode,
          }
        : null,
    });
  });

  // --------------------------------------------------------------------------
  // ACCOUNTS (Strictly tenant-scoped from JWT)
  // --------------------------------------------------------------------------
  app.get('/v1/accounts', requireAuth, (req, res) => {
    const { tenantId, userId, role } = req.auth!;
    const accts = Array.from(core.accounts.values()).filter((a) => {
      if (a.tenantId !== tenantId) return false;
      if (role === 'TRADER') return a.userId === userId;
      return true;
    });
    res.json({ accounts: accts.map((a) => core.getAccountSummary(tenantId, a.id)) });
  });

  app.get('/v1/accounts/:accountId/summary', requireAuth, (req, res) => {
    const { tenantId, userId, role } = req.auth!;
    const acct = core.accounts.get(req.params.accountId);
    if (!acct || acct.tenantId !== tenantId || (role === 'TRADER' && acct.userId !== userId)) {
      res.status(404).json({ error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found in tenant scope.', request_id: req.requestId } });
      return;
    }
    res.json(core.getAccountSummary(tenantId, acct.id));
  });

  // --------------------------------------------------------------------------
  // INSTRUMENTS, QUOTES, CANDLES & WATCHLISTS
  // --------------------------------------------------------------------------
  app.get('/v1/instruments', requireAuth, (req, res) => {
    const { tenantId } = req.auth!;
    const items = Array.from(core.instruments.values()).map((inst) => {
      const override = core.brokerInstruments.get(`${tenantId}:${inst.id}`);
      const quote = core.quotes.get(inst.id);
      return {
        ...inst,
        brokerAlias: override?.brokerAlias ?? inst.symbol,
        enabled: override?.enabled ?? true,
        quote,
      };
    });
    res.json({ instruments: items, marketDataMode: core.staleMarketMode ? 'STALE_SIMULATED' : 'SIMULATED' });
  });

  app.get('/v1/instruments/:instrumentId/candles', requireAuth, (req, res) => {
    const candles = core.candles.get(req.params.instrumentId);
    if (!candles) {
      res.status(404).json({ error: { code: 'INSTRUMENT_NOT_FOUND', message: 'Instrument not found.', request_id: req.requestId } });
      return;
    }
    res.json({ instrumentId: req.params.instrumentId, sourceType: 'SIMULATED', candles });
  });

  app.get('/v1/watchlists', requireAuth, (req, res) => {
    const list = core.watchlists.get(req.auth!.userId) ?? ['inst_eurusd', 'inst_xauusd'];
    res.json({ instrumentIds: list });
  });

  app.put('/v1/watchlists', requireAuth, (req, res) => {
    const schema = z.object({ instrumentIds: z.array(z.string()) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid watchlist.', request_id: req.requestId } });
      return;
    }
    core.watchlists.set(req.auth!.userId, parsed.data.instrumentIds);
    res.json({ instrumentIds: parsed.data.instrumentIds });
  });

  // --------------------------------------------------------------------------
  // ORDERS & POSITIONS
  // --------------------------------------------------------------------------
  app.post('/v1/orders', requireAuth, requireRole('TRADER', 'BROKER_ADMIN', 'DEALER'), (req, res) => {
    const idempotencyKey = (req.headers['idempotency-key'] as string) || '';
    if (!idempotencyKey) {
      res.status(400).json({ error: { code: 'MISSING_IDEMPOTENCY_KEY', message: 'Idempotency-Key header is required.', request_id: req.requestId } });
      return;
    }
    const schema = z.object({
      account_id: z.string(),
      instrument_id: z.string(),
      side: z.enum(['BUY', 'SELL']),
      order_type: z.enum(['MARKET', 'LIMIT', 'STOP']),
      volume: z.string(),
      limit_price: z.string().optional(),
      stop_price: z.string().optional(),
      stop_loss: z.string().optional(),
      take_profit: z.string().optional(),
      execution_mode: z.literal('DEMO').default('DEMO'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message, request_id: req.requestId } });
      return;
    }

    const { tenantId, userId, role } = req.auth!;
    const acct = core.accounts.get(parsed.data.account_id);
    if (!acct || acct.tenantId !== tenantId || (role === 'TRADER' && acct.userId !== userId)) {
      res.status(403).json({ error: { code: 'TENANT_ACCESS_DENIED', message: 'Account access denied.', request_id: req.requestId } });
      return;
    }

    try {
      const result = core.submitOrder({
        tenantId,
        actorId: userId,
        accountId: parsed.data.account_id,
        instrumentId: parsed.data.instrument_id,
        side: parsed.data.side,
        orderType: parsed.data.order_type,
        volume: parsed.data.volume,
        limitPrice: parsed.data.limit_price,
        stopPrice: parsed.data.stop_price,
        stopLoss: parsed.data.stop_loss,
        takeProfit: parsed.data.take_profit,
        idempotencyKey,
      });

      res.status(201).json({
        order_id: result.order.id,
        status: result.order.status,
        tenant_id: result.order.tenantId,
        account_id: result.order.accountId,
        instrument_id: result.order.instrumentId,
        execution_mode: result.order.executionMode,
        created_at: result.order.createdAt,
        correlation_id: result.order.correlationId,
        order: result.order,
        position: result.position,
      });
    } catch (err) {
      const e = err as Error & { code?: string; details?: Record<string, string> };
      res.status(422).json({
        error: {
          code: e.code || 'ORDER_REJECTED',
          message: e.message,
          details: e.details,
          request_id: req.requestId,
        },
      });
    }
  });

  app.get('/v1/orders', requireAuth, (req, res) => {
    const { tenantId, userId, role } = req.auth!;
    const list = Array.from(core.orders.values())
      .filter((o) => {
        if (o.tenantId !== tenantId) return false;
        if (role === 'TRADER') {
          const acct = core.accounts.get(o.accountId);
          return acct?.userId === userId;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ orders: list });
  });

  app.post('/v1/orders/:orderId/cancel', requireAuth, (req, res) => {
    try {
      const order = core.cancelOrder(req.auth!.tenantId, req.auth!.userId, req.params.orderId);
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: { code: 'CANCEL_FAILED', message: (err as Error).message, request_id: req.requestId } });
    }
  });

  app.get('/v1/positions', requireAuth, (req, res) => {
    const { tenantId, userId, role } = req.auth!;
    const list = Array.from(core.positions.values())
      .filter((p) => {
        if (p.tenantId !== tenantId) return false;
        if (role === 'TRADER') {
          const acct = core.accounts.get(p.accountId);
          return acct?.userId === userId;
        }
        return true;
      })
      .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
    res.json({ positions: list });
  });

  app.post('/v1/positions/:positionId/close', requireAuth, (req, res) => {
    try {
      const result = core.closePosition(req.auth!.tenantId, req.auth!.userId, req.params.positionId);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: { code: 'CLOSE_FAILED', message: (err as Error).message, request_id: req.requestId } });
    }
  });

  app.patch('/v1/positions/:positionId', requireAuth, (req, res) => {
    const pos = core.positions.get(req.params.positionId);
    if (!pos || pos.tenantId !== req.auth!.tenantId || pos.status !== 'OPEN') {
      res.status(404).json({ error: { code: 'POSITION_NOT_FOUND', message: 'Open position not found.', request_id: req.requestId } });
      return;
    }
    const schema = z.object({
      stop_loss: z.string().optional(),
      take_profit: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid SL/TP payload.', request_id: req.requestId } });
      return;
    }
    if (parsed.data.stop_loss !== undefined) pos.stopLoss = parsed.data.stop_loss || undefined;
    if (parsed.data.take_profit !== undefined) pos.takeProfit = parsed.data.take_profit || undefined;
    res.json({ position: pos });
  });

  // --------------------------------------------------------------------------
  // HISTORY, EXECUTIONS & DOUBLE-ENTRY LEDGER STATEMENTS
  // --------------------------------------------------------------------------
  app.get('/v1/executions', requireAuth, (req, res) => {
    const { tenantId } = req.auth!;
    res.json({ executions: core.executions.filter((e) => e.tenantId === tenantId).reverse() });
  });

  app.get('/v1/transactions', requireAuth, (req, res) => {
    const { tenantId } = req.auth!;
    res.json({ journals: core.journalEntries.filter((j) => j.tenantId === tenantId).reverse() });
  });

  // --------------------------------------------------------------------------
  // AI TRADING COPILOT (Read-only, permission-checked)
  // --------------------------------------------------------------------------
  app.post('/v1/ai/chat', requireAuth, async (req, res) => {
    const schema = z.object({
      message: z.string().min(1).max(2000),
      account_id: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid AI chat prompt.', request_id: req.requestId } });
      return;
    }
    const response = await ai.handleChat({
      tenantId: req.auth!.tenantId,
      userId: req.auth!.userId,
      role: req.auth!.role,
      accountId: parsed.data.account_id,
      message: parsed.data.message,
    });
    res.json(response);
  });

  // --------------------------------------------------------------------------
  // BROKER ADMIN
  // --------------------------------------------------------------------------
  app.get('/v1/broker/config', requireAuth, requireRole('BROKER_ADMIN', 'SUPER_ADMIN', 'RISK_MANAGER', 'DEALER'), (req, res) => {
    const cfg = core.brokerConfigs.get(req.auth!.tenantId);
    res.json({ config: cfg });
  });

  app.put('/v1/broker/config', requireAuth, requireRole('BROKER_ADMIN', 'SUPER_ADMIN'), (req, res) => {
    const cfg = core.brokerConfigs.get(req.auth!.tenantId);
    if (!cfg) {
      res.status(404).json({ error: { code: 'CONFIG_NOT_FOUND', message: 'Broker config not found.', request_id: req.requestId } });
      return;
    }
    const updated = {
      ...cfg,
      ...req.body,
      tenantId: cfg.tenantId,
      version: cfg.version + 1,
      updatedAt: new Date().toISOString(),
    };
    core.brokerConfigs.set(cfg.tenantId, updated);
    core.recordAudit(cfg.tenantId, req.auth!.userId, 'BROKER_CONFIG_UPDATED', 'broker_config', cfg.tenantId, 'Broker settings updated');
    res.json({ config: updated });
  });

  app.get('/v1/broker/users', requireAuth, requireRole('BROKER_ADMIN', 'SUPER_ADMIN'), (req, res) => {
    const users = Array.from(core.users.values())
      .filter((u) => u.tenantId === req.auth!.tenantId)
      .map(({ passwordHash: _ph, ...u }) => u);
    res.json({ users });
  });

  app.post('/v1/broker/accounts', requireAuth, requireRole('BROKER_ADMIN', 'SUPER_ADMIN'), (req, res) => {
    const schema = z.object({
      email: z.string().email(),
      fullName: z.string().min(2),
      initialBalance: z.string().default('50000.00'),
      leverage: z.number().int().min(1).max(500).default(100),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid account creation payload.', request_id: req.requestId } });
      return;
    }
    const tenantId = req.auth!.tenantId;
    const userId = `usr_${uuid().slice(0, 8)}`;
    const acctId = `acct_${uuid().slice(0, 8)}`;
    const acctNum = `TRD-${Math.floor(100000 + Math.random() * 899999)}`;
    const now = new Date().toISOString();

    core.users.set(userId, {
      id: userId,
      tenantId,
      email: parsed.data.email,
      passwordHash: bcrypt.hashSync('DemoPass123!', 8),
      fullName: parsed.data.fullName,
      role: 'TRADER',
      status: 'ACTIVE',
      mfaEnabled: false,
      createdAt: now,
    });
    core.accounts.set(acctId, {
      id: acctId,
      tenantId,
      userId,
      accountNumber: acctNum,
      currency: 'USD',
      executionMode: 'DEMO',
      leverage: parsed.data.leverage,
      status: 'ACTIVE',
      createdAt: now,
    });
    core.postJournal({
      tenantId,
      tradingAccountId: acctId,
      idempotencyKey: `fund_${acctId}`,
      sourceEvent: 'account.demo_funded',
      description: `Broker provisioned demo account ${acctNum}`,
      actorId: req.auth!.userId,
      correlationId: `corr_${uuid()}`,
      currency: 'USD',
      lines: [
        { id: uuid(), ledgerAccountId: `demo_treasury_${tenantId}`, debit: d(parsed.data.initialBalance).toFixed(2), credit: '0.00', currency: 'USD' },
        { id: uuid(), ledgerAccountId: `cash_${acctId}`, debit: '0.00', credit: d(parsed.data.initialBalance).toFixed(2), currency: 'USD' },
      ],
    });
    core.recordAudit(tenantId, req.auth!.userId, 'DEMO_ACCOUNT_CREATED', 'trading_account', acctId, `Provisioned ${acctNum}`);
    res.status(201).json({ account: core.getAccountSummary(tenantId, acctId) });
  });

  app.put('/v1/broker/instruments/:instrumentId', requireAuth, requireRole('BROKER_ADMIN', 'SUPER_ADMIN'), (req, res) => {
    const key = `${req.auth!.tenantId}:${req.params.instrumentId}`;
    const existing = core.brokerInstruments.get(key);
    if (!existing) {
      res.status(404).json({ error: { code: 'INSTRUMENT_NOT_FOUND', message: 'Instrument not found.', request_id: req.requestId } });
      return;
    }
    const updated = { ...existing, ...req.body, tenantId: req.auth!.tenantId, instrumentId: req.params.instrumentId };
    core.brokerInstruments.set(key, updated);
    core.recordAudit(req.auth!.tenantId, req.auth!.userId, 'INSTRUMENT_OVERRIDE_UPDATED', 'instrument', req.params.instrumentId);
    res.json({ instrumentOverride: updated });
  });

  // --------------------------------------------------------------------------
  // DEALER & RISK WORKSPACES
  // --------------------------------------------------------------------------
  app.get('/v1/dealer/blotter', requireAuth, requireRole('DEALER', 'BROKER_ADMIN', 'RISK_MANAGER', 'SUPER_ADMIN'), (req, res) => {
    const { tenantId, role } = req.auth!;
    const orders = Array.from(core.orders.values())
      .filter((o) => role === 'SUPER_ADMIN' || o.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const exceptions = core.dealerExceptions.filter((e) => role === 'SUPER_ADMIN' || e.tenantId === tenantId);
    res.json({ orders, exceptions });
  });

  app.post('/v1/dealer/exceptions/:id/resolve', requireAuth, requireRole('DEALER', 'BROKER_ADMIN', 'RISK_MANAGER'), (req, res) => {
    const exc = core.dealerExceptions.find((e) => e.id === req.params.id && e.tenantId === req.auth!.tenantId);
    if (!exc) {
      res.status(404).json({ error: { code: 'EXCEPTION_NOT_FOUND', message: 'Exception not found.', request_id: req.requestId } });
      return;
    }
    exc.status = 'RESOLVED';
    exc.resolutionReason = req.body.reason || 'Reviewed and acknowledged by dealer';
    exc.resolvedBy = req.auth!.userId;
    core.recordAudit(req.auth!.tenantId, req.auth!.userId, 'DEALER_EXCEPTION_RESOLVED', 'dealer_exception', exc.id, exc.resolutionReason);
    res.json({ exception: exc });
  });

  app.get('/v1/risk/exposure', requireAuth, requireRole('RISK_MANAGER', 'BROKER_ADMIN', 'DEALER', 'SUPER_ADMIN'), (req, res) => {
    const { tenantId, role } = req.auth!;
    const openPositions = Array.from(core.positions.values()).filter(
      (p) => p.status === 'OPEN' && (role === 'SUPER_ADMIN' || p.tenantId === tenantId)
    );
    const bySymbol: Record<string, { symbol: string; buyLots: string; sellLots: string; netLots: string }> = {};
    for (const p of openPositions) {
      if (!bySymbol[p.symbol]) {
        bySymbol[p.symbol] = { symbol: p.symbol, buyLots: '0.00', sellLots: '0.00', netLots: '0.00' };
      }
      if (p.side === 'BUY') {
        bySymbol[p.symbol].buyLots = d(bySymbol[p.symbol].buyLots).plus(d(p.volume)).toFixed(2);
      } else {
        bySymbol[p.symbol].sellLots = d(bySymbol[p.symbol].sellLots).plus(d(p.volume)).toFixed(2);
      }
      bySymbol[p.symbol].netLots = d(bySymbol[p.symbol].buyLots).minus(d(bySymbol[p.symbol].sellLots)).toFixed(2);
    }
    const riskProfile = core.riskProfiles.get(tenantId);
    res.json({
      exposure: Object.values(bySymbol),
      riskProfile,
      globalKillSwitch: core.globalKillSwitch,
      staleMarketMode: core.staleMarketMode,
    });
  });

  app.post('/v1/risk/kill-switch', requireAuth, requireRole('RISK_MANAGER', 'BROKER_ADMIN', 'SUPER_ADMIN'), (req, res) => {
    const schema = z.object({
      scope: z.enum(['TENANT', 'GLOBAL']),
      active: z.boolean(),
      reason: z.string().min(3),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Reason is required for kill switch.', request_id: req.requestId } });
      return;
    }
    if (parsed.data.scope === 'GLOBAL') {
      if (req.auth!.role !== 'SUPER_ADMIN' && req.auth!.role !== 'RISK_MANAGER') {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Only Super Admin or Risk Manager can toggle global kill switch.', request_id: req.requestId } });
        return;
      }
      core.globalKillSwitch = parsed.data.active;
    } else {
      const rp = core.riskProfiles.get(req.auth!.tenantId);
      if (rp) rp.killSwitchActive = parsed.data.active;
    }
    core.recordAudit(req.auth!.tenantId, req.auth!.userId, 'KILL_SWITCH_TOGGLED', 'risk', parsed.data.scope, parsed.data.reason);
    res.json({ globalKillSwitch: core.globalKillSwitch, tenantRiskProfile: core.riskProfiles.get(req.auth!.tenantId) });
  });

  app.post('/v1/risk/stale-mode', requireAuth, requireRole('RISK_MANAGER', 'SUPER_ADMIN', 'DEALER'), (req, res) => {
    core.staleMarketMode = Boolean(req.body.active);
    core.tickMarketSimulator();
    core.recordAudit(req.auth!.tenantId, req.auth!.userId, 'STALE_MARKET_MODE_TOGGLED', 'market_data', 'simulator', `stale=${core.staleMarketMode}`);
    res.json({ staleMarketMode: core.staleMarketMode });
  });

  // --------------------------------------------------------------------------
  // SUPER ADMIN & CONNECTORS
  // --------------------------------------------------------------------------
  app.get('/v1/super-admin/tenants', requireAuth, requireRole('SUPER_ADMIN'), (_req, res) => {
    res.json({ tenants: Array.from(core.tenants.values()) });
  });

  app.post('/v1/super-admin/tenants', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
    const schema = z.object({
      slug: z.string().min(2),
      name: z.string().min(2),
      planId: z.string().default('plan_growth'),
      operatingModel: z.enum(['SHARED_SAAS', 'DEDICATED']).default('SHARED_SAAS'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid tenant payload.', request_id: req.requestId } });
      return;
    }
    const id = `tenant_${parsed.data.slug.replace(/[^a-z0-9]/gi, '_').toLowerCase()}`;
    const now = new Date().toISOString();
    const tenant = {
      id,
      slug: parsed.data.slug,
      name: parsed.data.name,
      planId: parsed.data.planId,
      status: 'ACTIVE' as const,
      operatingModel: parsed.data.operatingModel,
      tradingEnabled: true,
      createdAt: now,
    };
    core.tenants.set(id, tenant);
    core.brokerConfigs.set(id, {
      tenantId: id,
      brandName: `${parsed.data.name} (DEMO)`,
      primaryColor: '#10b981',
      baseCurrency: 'USD',
      locale: 'en-US',
      defaultLeverage: 100,
      executionModel: 'SIMULATED',
      bBookApproved: false,
      commissionPerLot: '3.50',
      markupBps: '0.50',
      marginCallPct: '100.00',
      stopOutPct: '50.00',
      version: 1,
      updatedAt: now,
    });
    core.recordAudit('tenant_platform', req.auth!.userId, 'TENANT_PROVISIONED', 'tenant', id, `Provisioned ${parsed.data.name}`);
    res.status(201).json({ tenant });
  });

  app.get('/v1/connectors', requireAuth, requireRole('SUPER_ADMIN', 'BROKER_ADMIN', 'RISK_MANAGER', 'DEALER'), (_req, res) => {
    res.json({ connectors: Array.from(core.connectors.values()) });
  });

  app.post('/v1/connectors/:id/test', requireAuth, requireRole('SUPER_ADMIN', 'BROKER_ADMIN'), (req, res) => {
    const conn = core.connectors.get(req.params.id);
    if (!conn) {
      res.status(404).json({ error: { code: 'CONNECTOR_NOT_FOUND', message: 'Connector not found.', request_id: req.requestId } });
      return;
    }
    conn.lastHeartbeat = new Date().toISOString();
    conn.latencyMs = Math.floor(3 + Math.random() * 15);
    res.json({ connector: conn, testResult: 'PASS', executionMode: 'SANDBOX' });
  });

  // --------------------------------------------------------------------------
  // PARTNER / IB PORTAL (Strictly scoped to partner's attributed clients)
  // --------------------------------------------------------------------------
  app.get('/v1/partner/summary', requireAuth, requireRole('PARTNER', 'BROKER_ADMIN', 'SUPER_ADMIN'), (req, res) => {
    const { tenantId, userId } = req.auth!;
    const user = core.users.get(userId);
    const attributedAccounts = Array.from(core.accounts.values()).filter(
      (a) => a.tenantId === tenantId && a.partnerId === userId
    );
    const acctIds = new Set(attributedAccounts.map((a) => a.id));
    const attributedExecs = core.executions.filter((e) => e.tenantId === tenantId && acctIds.has(e.accountId));
    const totalLots = attributedExecs.reduce((acc, e) => acc.plus(d(e.fillVolume)), d(0));
    const rebatePerLot = d('1.25');
    const totalRebate = totalLots.mul(rebatePerLot);

    res.json({
      referralCode: user?.referralCode ?? 'ALPHA-IB-77',
      referralLink: `https://client.traide.online/register?ref=${user?.referralCode ?? 'ALPHA-IB-77'}`,
      attributedClientsCount: attributedAccounts.length,
      totalVolumeLots: totalLots.toFixed(2),
      rebatePerLot: rebatePerLot.toFixed(2),
      earnedCommissionUsd: totalRebate.toFixed(2),
      clients: attributedAccounts.map((a) => ({
        accountNumber: a.accountNumber,
        status: a.status,
        createdAt: a.createdAt,
      })),
    });
  });

  // --------------------------------------------------------------------------
  // AUDIT TRAIL
  // --------------------------------------------------------------------------
  app.get('/v1/audit', requireAuth, requireRole('BROKER_ADMIN', 'SUPER_ADMIN', 'RISK_MANAGER', 'AUDITOR'), (req, res) => {
    const { tenantId, role } = req.auth!;
    const events = core.auditEvents.filter((e) => role === 'SUPER_ADMIN' || e.tenantId === tenantId);
    res.json({ events });
  });

  // Public, versioned, mobile-ready API (/api/v1)
  app.use('/api/v1', createApiV1Router(core, broadcastEvent));

  return { app, core };
}
