import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('/api/v1 Mobile-Ready & Desktop API Contract', () => {
  it('supports login, refresh, sessions, order preview, 202 order placement, partial close, statements & push token', async () => {
    const { app } = createApp();

    // 1. Login
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'trader@alpha-fx.demo', password: 'DemoPass123!', deviceName: 'Mobile iOS Test', platform: 'ios' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.access_token).toBeTruthy();
    expect(loginRes.body.refresh_token).toBeTruthy();
    expect(loginRes.body.execution_mode).toBe('DEMO');

    const token = loginRes.body.access_token as string;
    const refreshToken = loginRes.body.refresh_token as string;

    // 2. Refresh token rotation
    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refresh_token: refreshToken });
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.access_token).toBeTruthy();
    expect(refreshRes.body.refresh_token).not.toBe(refreshToken);

    // 3. Profile & sessions
    const meRes = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe('trader@alpha-fx.demo');

    const sessionsRes = await request(app)
      .get('/api/v1/sessions')
      .set('Authorization', `Bearer ${token}`);
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.body.sessions.length).toBeGreaterThanOrEqual(1);

    // 4. Instruments, quotes, candles
    const instRes = await request(app)
      .get('/api/v1/instruments')
      .set('Authorization', `Bearer ${token}`);
    expect(instRes.status).toBe(200);
    expect(instRes.body.instruments.length).toBeGreaterThan(0);

    const quotesRes = await request(app)
      .get('/api/v1/quotes?symbols=EURUSD,GBPUSD')
      .set('Authorization', `Bearer ${token}`);
    expect(quotesRes.status).toBe(200);
    expect(quotesRes.body.quotes.length).toBe(2);

    // 5. Order preview
    const previewRes = await request(app)
      .post('/api/v1/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ symbol: 'EURUSD', side: 'buy', type: 'market', volume: '0.10' });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.valid).toBe(true);
    expect(Number(previewRes.body.requiredMargin)).toBeGreaterThan(0);

    // 6. Place order (202 Accepted) with Idempotency-Key
    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-v1-test-001')
      .send({
        symbol: 'EURUSD',
        side: 'buy',
        type: 'market',
        volume: '0.20',
        max_slippage_points: 10,
        time_in_force: 'GTC',
      });
    expect(orderRes.status).toBe(202);
    expect(orderRes.body.order_id).toBeTruthy();
    expect(orderRes.body.status).toBe('filled');
    const posId = orderRes.body.position.id as string;

    // 7. Partial close position
    const partialRes = await request(app)
      .post(`/api/v1/positions/${posId}/close`)
      .set('Authorization', `Bearer ${token}`)
      .send({ volume: '0.10' });
    expect(partialRes.status).toBe(200);
    expect(partialRes.body.position.status).toBe('OPEN');
    expect(partialRes.body.position.volume).toBe('0.10');

    // 8. Full close remaining
    const closeRes = await request(app)
      .post(`/api/v1/positions/${posId}/close`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.position.status).toBe('CLOSED');

    // 9. Statements CSV & Push Token
    const csvRes = await request(app)
      .get('/api/v1/statements?format=csv')
      .set('Authorization', `Bearer ${token}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');

    const pushRes = await request(app)
      .post('/api/v1/devices/push-token')
      .set('Authorization', `Bearer ${token}`)
      .send({ token: 'fcm-demo-token-123', platform: 'android' });
    expect(pushRes.status).toBe(201);
  });
});
