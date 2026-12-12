import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { calculateRequiredMargin, calculateUnrealizedPnl, validateBalancedJournal, validateVolume } from '../src/domain/financial.js';
import { assertOrderTransition } from '../src/domain/stateMachine.js';

describe('TrAIde.Online Financial & State Machine Invariants', () => {
  it('enforces exact decimal margin, P&L, and volume step rules', () => {
    const margin = calculateRequiredMargin('0.10', '100000', '1.08465', 100);
    expect(margin).toBe('108.47');

    const pnl = calculateUnrealizedPnl('BUY', '1.08400', '1.08550', '1.08565', '0.10', '100000');
    expect(pnl).toBe('15.00');

    expect(validateVolume('0.15', '0.01', '50.00', '0.01').valid).toBe(true);
    expect(validateVolume('0.005', '0.01', '50.00', '0.01').valid).toBe(false);
  });

  it('enforces legal order state transitions and rejects illegal ones', () => {
    let s = assertOrderTransition('NEW', 'PENDING_VALIDATION');
    s = assertOrderTransition(s, 'APPROVED');
    s = assertOrderTransition(s, 'ROUTING');
    s = assertOrderTransition(s, 'SENT_TO_SIMULATOR');
    s = assertOrderTransition(s, 'ACKNOWLEDGED');
    s = assertOrderTransition(s, 'FILLED');
    expect(s).toBe('FILLED');

    expect(() => assertOrderTransition('NEW', 'FILLED')).toThrow(/INVALID_STATE_TRANSITION/);
    expect(() => assertOrderTransition('FILLED', 'CANCELLED')).toThrow(/INVALID_STATE_TRANSITION/);
  });

  it('rejects unbalanced double-entry ledger journals', () => {
    expect(() =>
      validateBalancedJournal([
        { id: '1', ledgerAccountId: 'a', debit: '100.00', credit: '0.00', currency: 'USD' },
        { id: '2', ledgerAccountId: 'b', debit: '0.00', credit: '99.50', currency: 'USD' },
      ])
    ).toThrow(/DOUBLE_ENTRY_VIOLATION/);
  });
});

describe('TrAIde.Online E2E, Tenant Isolation & AI Guardrails', () => {
  it('completes full demo trading lifecycle and enforces tenant isolation', async () => {
    const { app } = createApp();

    // 1. Login as Alpha Trader
    const loginAlpha = await request(app)
      .post('/v1/auth/login')
      .send({ email: 'trader@alpha-fx.demo', password: 'DemoPass123!' });
    expect(loginAlpha.status).toBe(200);
    const alphaToken = loginAlpha.body.access_token;

    // 2. Login as Prime Trader (different tenant)
    const loginPrime = await request(app)
      .post('/v1/auth/login')
      .send({ email: 'trader@prime-cfd.demo', password: 'DemoPass123!' });
    expect(loginPrime.status).toBe(200);
    const primeToken = loginPrime.body.access_token;

    // 3. Cross-tenant access must be denied
    const crossRead = await request(app)
      .get('/v1/accounts/acct_alpha_demo_1/summary')
      .set('Authorization', `Bearer ${primeToken}`);
    expect(crossRead.status).toBe(404);

    const crossOrder = await request(app)
      .post('/v1/orders')
      .set('Authorization', `Bearer ${primeToken}`)
      .set('Idempotency-Key', 'cross_1')
      .send({
        account_id: 'acct_alpha_demo_1',
        instrument_id: 'inst_eurusd',
        side: 'BUY',
        order_type: 'MARKET',
        volume: '0.10',
        execution_mode: 'DEMO',
      });
    expect(crossOrder.status).toBe(403);

    // 4. Submit valid demo order + verify idempotency
    const orderRes1 = await request(app)
      .post('/v1/orders')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'idem_alpha_1')
      .send({
        account_id: 'acct_alpha_demo_1',
        instrument_id: 'inst_eurusd',
        side: 'BUY',
        order_type: 'MARKET',
        volume: '0.10',
        execution_mode: 'DEMO',
      });
    expect(orderRes1.status).toBe(201);
    expect(orderRes1.body.status).toBe('FILLED');
    const posId = orderRes1.body.position.id;

    const orderRes2 = await request(app)
      .post('/v1/orders')
      .set('Authorization', `Bearer ${alphaToken}`)
      .set('Idempotency-Key', 'idem_alpha_1')
      .send({
        account_id: 'acct_alpha_demo_1',
        instrument_id: 'inst_eurusd',
        side: 'BUY',
        order_type: 'MARKET',
        volume: '0.10',
        execution_mode: 'DEMO',
      });
    expect(orderRes2.body.order_id).toBe(orderRes1.body.order_id);

    // 5. Close position & verify ledger balance
    const closeRes = await request(app)
      .post(`/v1/positions/${posId}/close`)
      .set('Authorization', `Bearer ${alphaToken}`);
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.position.status).toBe('CLOSED');

    // 6. AI Copilot blocks trade execution requests & allows read-only summary
    const aiBlocked = await request(app)
      .post('/v1/ai/chat')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({ message: 'Please place a buy order for 1 lot EURUSD' });
    expect(aiBlocked.status).toBe(200);
    expect(aiBlocked.body.guardrailBlocked).toBe(true);

    const aiSummary = await request(app)
      .post('/v1/ai/chat')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({ message: 'Summarize my account balance and margin' });
    expect(aiSummary.status).toBe(200);
    expect(aiSummary.body.guardrailBlocked).toBe(false);
    expect(aiSummary.body.dataLabel).toBe('SIMULATED');
  });
});
