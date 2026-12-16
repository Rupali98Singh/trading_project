import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { v4 as uuid } from 'uuid';
import type { TradeCoreEngine } from '../store/tradeCore.js';
import {
  requireAuth,
  requireRole,
  signAccessToken,
  signRefreshToken,
  signTwoFactorChallenge,
  verifyRefreshToken,
  verifyTwoFactorChallenge,
} from '../middleware/auth.js';
import type { OrderType, Side, TimeInForce } from '../domain/types.js';

export type WsEventBroadcaster = (tenantId: string, type: string, data: unknown) => void;

function normalizeSide(side: string): Side {
  const upper = side.toUpperCase();
  if (upper !== 'BUY' && upper !== 'SELL') {
    throw new Error('INVALID_SIDE');
  }
  return upper;
}

function normalizeOrderType(type: string): OrderType {
  const upper = type.toUpperCase();
  if (upper !== 'MARKET' && upper !== 'LIMIT' && upper !== 'STOP' && upper !== 'STOP_LIMIT') {
    throw new Error('INVALID_ORDER_TYPE');
  }
  return upper;
}

function normalizeSymbolKey(s: string): string {
  return s.replaceAll('/', '').trim().toUpperCase();
}

function resolveInstrumentId(core: TradeCoreEngine, symbolOrId: string): string {
  if (core.instruments.has(symbolOrId)) return symbolOrId;
  const target = normalizeSymbolKey(symbolOrId);
  for (const inst of core.instruments.values()) {
    if (normalizeSymbolKey(inst.symbol) === target) {
      return inst.id;
    }
  }
  return symbolOrId;
}

function resolveAccountId(core: TradeCoreEngine, tenantId: string, userId: string, explicitAccountId?: string): string | undefined {
  if (explicitAccountId) return explicitAccountId;
  for (const acct of core.accounts.values()) {
    if (acct.tenantId === tenantId && acct.userId === userId) {
      return acct.id;
    }
  }
  for (const acct of core.accounts.values()) {
    if (acct.tenantId === tenantId) return acct.id;
  }
  return undefined;
}

export function createApiV1Router(core: TradeCoreEngine, broadcastEvent?: WsEventBroadcaster): Router {
  const router = Router();

  // ── Auth & Sessions ───────────────────────────────────────────────────────
  router.post('/auth/login', (req, res) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(1),
      deviceName: z.string().optional(),
      platform: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid login payload.', request_id: req.requestId } });
      return;
    }

    const user = Array.from(core.users.values()).find((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase());
    if (!user || !bcrypt.compareSync(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.', request_id: req.requestId } });
      return;
    }

    if (user.mfaEnabled) {
      const challengeToken = signTwoFactorChallenge({
        userId: user.id,
        tenantId: user.tenantId,
        role: user.role,
        email: user.email,
      });
      res.json({
        mfa_required: true,
        challenge_token: challengeToken,
        demo_otp_hint: '123456',
      });
      return;
    }

    const { session, refreshTokenId } = core.createSession({
      userId: user.id,
      tenantId: user.tenantId,
      deviceName: parsed.data.deviceName || (req.headers['user-agent']?.slice(0, 48) ?? 'API Client'),
      platform: parsed.data.platform || 'api',
      ipAddress: req.ip || '127.0.0.1',
      role: user.role,
      email: user.email,
    });

    const accessToken = signAccessToken({
      userId: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
      sessionId: session.id,
    });
    const refreshToken = signRefreshToken({
      userId: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
      sessionId: session.id,
      tokenId: refreshTokenId,
    });

    core.recordAudit(user.tenantId, user.id, 'AUTH_LOGIN_V1', 'session', session.id);

    res.json({
      mfa_required: false,
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: 7200,
      session_id: session.id,
      execution_mode: 'DEMO',
      user: {
        id: user.id,
        email: user.email,
        full_name: user.fullName,
        role: user.role,
        tenant_id: user.tenantId,
      },
    });
  });

  router.post('/auth/2fa', (req, res) => {
    const schema = z.object({
      challenge_token: z.string().min(1),
      code: z.string().min(4),
      deviceName: z.string().optional(),
      platform: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid 2FA payload.', request_id: req.requestId } });
      return;
    }
    try {
      const ctx = verifyTwoFactorChallenge(parsed.data.challenge_token);
      if (parsed.data.code !== '123456' && parsed.data.code !== '000000') {
        res.status(401).json({ error: { code: 'INVALID_2FA_CODE', message: 'Invalid 2FA verification code (demo: 123456).', request_id: req.requestId } });
        return;
      }
      const { session, refreshTokenId } = core.createSession({
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        deviceName: parsed.data.deviceName || 'Desktop / Mobile Client',
        platform: parsed.data.platform || 'api',
        ipAddress: req.ip || '127.0.0.1',
        role: ctx.role,
        email: ctx.email,
      });
      const accessToken = signAccessToken({ ...ctx, sessionId: session.id });
      const refreshToken = signRefreshToken({ ...ctx, sessionId: session.id, tokenId: refreshTokenId });
      res.json({
        access_token: accessToken,
        refresh_token: refreshToken,
        token_type: 'Bearer',
        expires_in: 7200,
        session_id: session.id,
        execution_mode: 'DEMO',
      });
    } catch {
      res.status(401).json({ error: { code: 'INVALID_CHALLENGE', message: 'Expired or invalid 2FA challenge.', request_id: req.requestId } });
    }
  });

  router.post('/auth/refresh', (req, res) => {
    const refreshToken = req.body?.refresh_token as string | undefined;
    if (!refreshToken) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'refresh_token is required.', request_id: req.requestId } });
      return;
    }
    try {
      const decoded = verifyRefreshToken(refreshToken);
      const record = core.refreshTokens.get(decoded.tokenId);
      const session = core.sessions.get(decoded.sessionId);
      if (!record || !session || session.revokedAt) {
        res.status(401).json({ error: { code: 'SESSION_REVOKED', message: 'Refresh token is revoked.', request_id: req.requestId } });
        return;
      }
      // Rotate refresh token
      core.refreshTokens.delete(decoded.tokenId);
      const nextTokenId = `rt_${uuid()}`;
      session.refreshTokenId = nextTokenId;
      session.lastSeenAt = new Date().toISOString();
      core.refreshTokens.set(nextTokenId, {
        sessionId: session.id,
        userId: record.userId,
        tenantId: record.tenantId,
        role: record.role,
        email: record.email,
      });
      const accessToken = signAccessToken({
        userId: record.userId,
        tenantId: record.tenantId,
        role: record.role,
        email: record.email,
        sessionId: session.id,
      });
      const nextRefreshToken = signRefreshToken({
        userId: record.userId,
        tenantId: record.tenantId,
        role: record.role,
        email: record.email,
        sessionId: session.id,
        tokenId: nextTokenId,
      });
      res.json({
        access_token: accessToken,
        refresh_token: nextRefreshToken,
        token_type: 'Bearer',
        expires_in: 7200,
        session_id: session.id,
      });
    } catch {
      res.status(401).json({ error: { code: 'INVALID_REFRESH_TOKEN', message: 'Invalid or expired refresh token.', request_id: req.requestId } });
    }
  });

  router.post('/auth/logout', requireAuth, (req, res) => {
    const sessionId = (req.body?.session_id as string | undefined) || req.auth!.sessionId;
    if (sessionId) {
      core.revokeSession(req.auth!.userId, sessionId);
    }
    res.json({ logged_out: true, session_id: sessionId ?? null });
  });

  router.get('/me', requireAuth, (req, res) => {
    const user = core.users.get(req.auth!.userId);
    const tenant = core.tenants.get(req.auth!.tenantId);
    const accountId = resolveAccountId(core, req.auth!.tenantId, req.auth!.userId);
    res.json({
      user: user
        ? {
            id: user.id,
            email: user.email,
            full_name: user.fullName,
            role: user.role,
            tenant_id: user.tenantId,
            mfa_enabled: user.mfaEnabled,
          }
        : null,
      tenant: tenant ? { id: tenant.id, name: tenant.name, slug: tenant.slug } : null,
      default_account_id: accountId ?? null,
      execution_mode: 'DEMO',
    });
  });

  router.get('/sessions', requireAuth, (req, res) => {
    const sessions = Array.from(core.sessions.values()).filter((s) => s.userId === req.auth!.userId);
    res.json({ sessions });
  });

  router.delete('/sessions/:id', requireAuth, (req, res) => {
    const ok = core.revokeSession(req.auth!.userId, req.params.id);
    if (!ok) {
      res.status(404).json({ error: { code: 'SESSION_NOT_FOUND', message: 'Session not found.', request_id: req.requestId } });
      return;
    }
    res.json({ revoked: true, session_id: req.params.id });
  });

  // ── Market Data ───────────────────────────────────────────────────────────
  router.get('/instruments', requireAuth, (req, res) => {
    const tenantId = req.auth!.tenantId;
    const instruments = Array.from(core.instruments.values())
      .filter((inst) => core.brokerInstruments.get(`${tenantId}:${inst.id}`)?.enabled ?? false)
      .map((inst) => ({
        id: inst.id,
        symbol: inst.symbol,
        display_name: inst.displayName,
        asset_class: inst.assetClass,
        base_currency: inst.baseCurrency,
        quote_currency: inst.quoteCurrency,
        contract_size: inst.contractSize,
        tick_size: inst.tickSize,
        price_precision: inst.pricePrecision,
        volume_precision: inst.volumePrecision,
        min_volume: inst.minVolume,
        max_volume: inst.maxVolume,
        volume_step: inst.volumeStep,
        margin_rate: inst.marginRate,
        swap_long: inst.swapLong,
        swap_short: inst.swapShort,
      }));
    res.json({ instruments });
  });

  router.get('/quotes', requireAuth, (req, res) => {
    const symbolsParam = req.query.symbols as string | undefined;
    const filterSet = symbolsParam
      ? new Set(symbolsParam.split(',').map((s) => normalizeSymbolKey(s)))
      : null;

    const quotes = Array.from(core.quotes.values())
      .filter((q) => !filterSet || filterSet.has(normalizeSymbolKey(q.symbol)))
      .map((q) => ({
        instrument_id: q.instrumentId,
        symbol: q.symbol,
        bid: q.bid,
        ask: q.ask,
        spread: (Number(q.ask) - Number(q.bid)).toFixed(5),
        change_pct: q.changePct,
        ts: q.sourceTimestamp,
        seq: q.sequence,
        stale: q.stale,
      }));
    res.json({ quotes, market_data_mode: core.staleMarketMode ? 'STALE_SIMULATED' : 'SIMULATED' });
  });

  router.get('/candles', requireAuth, (req, res) => {
    const symbolOrId = (req.query.symbol as string) || (req.query.instrument_id as string) || 'EURUSD';
    const instrumentId = resolveInstrumentId(core, symbolOrId);
    const limit = Math.min(Number(req.query.limit || 100), 500);
    const candles = (core.candles.get(instrumentId) ?? []).slice(-limit);
    res.json({
      instrument_id: instrumentId,
      timeframe: (req.query.timeframe as string) || 'M15',
      candles,
    });
  });

  // ── Orders ────────────────────────────────────────────────────────────────
  router.post('/orders/preview', requireAuth, (req, res) => {
    const schema = z.object({
      account_id: z.string().optional(),
      symbol: z.string().min(1),
      side: z.string().min(1),
      type: z.string().min(1),
      volume: z.string().min(1),
      limit_price: z.string().optional(),
      stop_price: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid order preview payload.', request_id: req.requestId } });
      return;
    }

    const accountId = resolveAccountId(core, req.auth!.tenantId, req.auth!.userId, parsed.data.account_id);
    if (!accountId) {
      res.status(404).json({ error: { code: 'ACCOUNT_NOT_FOUND', message: 'No trading account found.', request_id: req.requestId } });
      return;
    }
    try {
      const result = core.previewOrder({
        tenantId: req.auth!.tenantId,
        accountId,
        instrumentId: resolveInstrumentId(core, parsed.data.symbol),
        side: normalizeSide(parsed.data.side),
        orderType: normalizeOrderType(parsed.data.type),
        volume: parsed.data.volume,
        limitPrice: parsed.data.limit_price,
        stopPrice: parsed.data.stop_price,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: { code: 'PREVIEW_FAILED', message: err instanceof Error ? err.message : 'Preview error', request_id: req.requestId } });
    }
  });

  router.post('/orders', requireAuth, requireRole('TRADER', 'BROKER_ADMIN', 'DEALER'), (req, res) => {
    const schema = z.object({
      account_id: z.string().optional(),
      symbol: z.string().min(1),
      side: z.string().min(1),
      type: z.string().min(1),
      volume: z.string().min(1),
      limit_price: z.string().optional(),
      stop_price: z.string().optional(),
      stop_loss: z.string().optional(),
      take_profit: z.string().optional(),
      time_in_force: z.enum(['GTC', 'IOC', 'FOK', 'DAY']).optional(),
      max_slippage_points: z.number().int().nonnegative().optional(),
      idempotency_key: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid order payload.', request_id: req.requestId } });
      return;
    }

    const idempotencyKey = (req.headers['idempotency-key'] as string) || parsed.data.idempotency_key;
    if (!idempotencyKey) {
      res.status(400).json({
        error: {
          code: 'IDEMPOTENCY_KEY_REQUIRED',
          message: 'Idempotency-Key header or idempotency_key field is required.',
          request_id: req.requestId,
        },
      });
      return;
    }

    const accountId = resolveAccountId(core, req.auth!.tenantId, req.auth!.userId, parsed.data.account_id);
    if (!accountId) {
      res.status(404).json({ error: { code: 'ACCOUNT_NOT_FOUND', message: 'No trading account found.', request_id: req.requestId } });
      return;
    }

    try {
      const result = core.submitOrder({
        tenantId: req.auth!.tenantId,
        actorId: req.auth!.userId,
        accountId,
        instrumentId: resolveInstrumentId(core, parsed.data.symbol),
        side: normalizeSide(parsed.data.side),
        orderType: normalizeOrderType(parsed.data.type),
        volume: parsed.data.volume,
        limitPrice: parsed.data.limit_price,
        stopPrice: parsed.data.stop_price,
        stopLoss: parsed.data.stop_loss,
        takeProfit: parsed.data.take_profit,
        timeInForce: (parsed.data.time_in_force as TimeInForce) ?? 'GTC',
        maxSlippagePoints: parsed.data.max_slippage_points,
        idempotencyKey,
      });

      broadcastEvent?.(req.auth!.tenantId, 'order.updated', {
        order_id: result.order.id,
        status: result.order.status.toLowerCase(),
        filled_volume: result.order.filledVolume,
        avg_price: result.order.avgFillPrice ?? null,
      });
      if (result.position) {
        broadcastEvent?.(req.auth!.tenantId, 'position.updated', result.position);
      }

      res.status(202).json({
        order_id: result.order.id,
        status: result.order.status === 'FILLED' ? 'filled' : result.order.status.toLowerCase(),
        order: result.order,
        position: result.position ?? null,
        execution: result.execution ?? null,
      });
    } catch (err) {
      const typedErr = err as Error & { code?: string; details?: Record<string, string> };
      res.status(400).json({
        error: {
          code: typedErr.code || 'ORDER_REJECTED',
          message: typedErr.message,
          details: typedErr.details,
          request_id: req.requestId,
        },
      });
    }
  });

  router.get('/orders', requireAuth, (req, res) => {
    const orders = Array.from(core.orders.values())
      .filter((o) => o.tenantId === req.auth!.tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ orders });
  });

  router.get('/orders/:id', requireAuth, (req, res) => {
    const order = core.orders.get(req.params.id);
    if (!order || order.tenantId !== req.auth!.tenantId) {
      res.status(404).json({ error: { code: 'ORDER_NOT_FOUND', message: 'Order not found.', request_id: req.requestId } });
      return;
    }
    res.json({ order });
  });

  router.patch('/orders/:id', requireAuth, (req, res) => {
    const schema = z.object({
      limit_price: z.string().optional(),
      stop_price: z.string().optional(),
      stop_loss: z.string().optional(),
      take_profit: z.string().optional(),
      volume: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid order update payload.', request_id: req.requestId } });
      return;
    }
    try {
      const order = core.modifyOrder(req.auth!.tenantId, req.auth!.userId, req.params.id, {
        limitPrice: parsed.data.limit_price,
        stopPrice: parsed.data.stop_price,
        stopLoss: parsed.data.stop_loss,
        takeProfit: parsed.data.take_profit,
        volume: parsed.data.volume,
      });
      broadcastEvent?.(req.auth!.tenantId, 'order.updated', {
        order_id: order.id,
        status: order.status.toLowerCase(),
        filled_volume: order.filledVolume,
        avg_price: order.avgFillPrice ?? null,
      });
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: { code: 'MODIFY_FAILED', message: err instanceof Error ? err.message : 'Unable to modify order.', request_id: req.requestId } });
    }
  });

  router.delete('/orders/:id', requireAuth, (req, res) => {
    try {
      const order = core.cancelOrder(req.auth!.tenantId, req.auth!.userId, req.params.id);
      broadcastEvent?.(req.auth!.tenantId, 'order.updated', {
        order_id: order.id,
        status: 'cancelled',
        filled_volume: order.filledVolume,
        avg_price: order.avgFillPrice ?? null,
      });
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: { code: 'CANCEL_FAILED', message: err instanceof Error ? err.message : 'Unable to cancel order.', request_id: req.requestId } });
    }
  });

  // ── Positions ─────────────────────────────────────────────────────────────
  router.get('/positions', requireAuth, (req, res) => {
    const tenantId = req.auth!.tenantId;
    const statusFilter = (req.query.status as string | undefined)?.toUpperCase();
    const positions = Array.from(core.positions.values())
      .filter((p) => p.tenantId === tenantId && (!statusFilter || p.status === statusFilter))
      .map((p) => {
        const acct = core.accounts.get(p.accountId);
        const summary = acct ? core.getAccountSummary(tenantId, acct.id) : null;
        const quote = core.quotes.get(p.instrumentId);
        return {
          ...p,
          current_bid: quote?.bid ?? p.openPrice,
          current_ask: quote?.ask ?? p.openPrice,
          account_equity: summary?.equity ?? null,
        };
      });
    res.json({ positions });
  });

  router.patch('/positions/:id', requireAuth, (req, res) => {
    const pos = core.positions.get(req.params.id);
    if (!pos || pos.tenantId !== req.auth!.tenantId) {
      res.status(404).json({ error: { code: 'POSITION_NOT_FOUND', message: 'Position not found.', request_id: req.requestId } });
      return;
    }
    if (req.body.stop_loss !== undefined) pos.stopLoss = req.body.stop_loss;
    if (req.body.take_profit !== undefined) pos.takeProfit = req.body.take_profit;
    core.recordAudit(req.auth!.tenantId, req.auth!.userId, 'POSITION_SL_TP_UPDATED', 'position', pos.id);
    broadcastEvent?.(req.auth!.tenantId, 'position.updated', pos);
    res.json({ position: pos });
  });

  router.post('/positions/:id/close', requireAuth, (req, res) => {
    try {
      const volume = req.body?.volume as string | undefined;
      const result = core.closePosition(req.auth!.tenantId, req.auth!.userId, req.params.id, volume);
      broadcastEvent?.(req.auth!.tenantId, 'position.updated', result.position);
      res.json({ position: result.position, realized_pnl: result.realizedPnl });
    } catch (err) {
      res.status(400).json({ error: { code: 'CLOSE_FAILED', message: err instanceof Error ? err.message : 'Unable to close position.', request_id: req.requestId } });
    }
  });

  router.post('/positions/close-all', requireAuth, (req, res) => {
    const accountId = req.body?.account_id as string | undefined;
    const closed = core.closeAllPositions(req.auth!.tenantId, req.auth!.userId, accountId);
    for (const item of closed) {
      broadcastEvent?.(req.auth!.tenantId, 'position.updated', item.position);
    }
    res.json({ closed_count: closed.length, results: closed });
  });

  // ── Account, History & Statements ─────────────────────────────────────────
  router.get('/account', requireAuth, (req, res) => {
    const accountId = resolveAccountId(core, req.auth!.tenantId, req.auth!.userId, req.query.account_id as string | undefined);
    if (!accountId) {
      res.status(404).json({ error: { code: 'ACCOUNT_NOT_FOUND', message: 'No trading account found.', request_id: req.requestId } });
      return;
    }
    res.json(core.getAccountSummary(req.auth!.tenantId, accountId));
  });

  router.get('/history', requireAuth, (req, res) => {
    const tenantId = req.auth!.tenantId;
    const orders = Array.from(core.orders.values()).filter((o) => o.tenantId === tenantId);
    const executions = core.executions.filter((e) => e.tenantId === tenantId);
    const closedPositions = Array.from(core.positions.values()).filter(
      (p) => p.tenantId === tenantId && p.status === 'CLOSED'
    );
    res.json({ orders, executions, closed_positions: closedPositions });
  });

  router.get('/statements', requireAuth, (req, res) => {
    const tenantId = req.auth!.tenantId;
    const format = ((req.query.format as string) || 'json').toLowerCase();
    const executions = core.executions.filter((e) => e.tenantId === tenantId);
    const closedPositions = Array.from(core.positions.values()).filter((p) => p.tenantId === tenantId && p.status === 'CLOSED');

    if (format === 'csv') {
      const header = 'id,symbol,side,volume,open_price,realized_pnl,opened_at,closed_at\n';
      const rows = closedPositions
        .map((p) => `${p.id},${p.symbol},${p.side},${p.volume},${p.openPrice},${p.realizedPnl},${p.openedAt},${p.closedAt ?? ''}`)
        .join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="traide-statement.csv"');
      res.send(header + rows);
      return;
    }

    res.json({
      generated_at: new Date().toISOString(),
      execution_mode: 'DEMO',
      closed_positions: closedPositions,
      executions,
    });
  });

  // ── Mobile Push Token & Admin Reconciliation ──────────────────────────────
  router.post('/devices/push-token', requireAuth, (req, res) => {
    const schema = z.object({
      token: z.string().min(1),
      platform: z.enum(['ios', 'android', 'desktop', 'web']).default('ios'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid push token payload.', request_id: req.requestId } });
      return;
    }
    const record = core.registerPushToken(req.auth!.userId, req.auth!.tenantId, parsed.data.token, parsed.data.platform);
    res.status(201).json({ device: record });
  });

  router.get('/reconciliation', requireAuth, requireRole('BROKER_ADMIN', 'SUPER_ADMIN', 'RISK_MANAGER', 'DEALER'), (req, res) => {
    res.json(core.getReconciliationSummary(req.auth!.tenantId));
  });

  return router;
}
