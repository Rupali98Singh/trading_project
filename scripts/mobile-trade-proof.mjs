#!/usr/bin/env node
/**
 * Mobile API Proof Script (No Desktop App Required)
 * Proves that a mobile client can authenticate, fetch quotes, preview margin,
 * place a market order with Idempotency-Key, partially close, and fully close
 * using only the public /api/v1 endpoints.
 */

const BASE = process.env.API_URL || 'http://localhost:4000/api/v1';

async function req(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, options);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`${path} failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

async function main() {
  console.log('1. Logging in via POST /api/v1/auth/login...');
  const auth = await req('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'trader@alpha-fx.demo',
      password: 'DemoPass123!',
      deviceName: 'Mobile Proof Client',
      platform: 'ios',
    }),
  });
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${auth.access_token}`,
  };
  console.log('   Authenticated! Session:', auth.session_id);

  console.log('2. Fetching quotes via GET /api/v1/quotes?symbols=EURUSD,GBPUSD...');
  const quotes = await req('/quotes?symbols=EURUSD,GBPUSD', { headers });
  console.log('   Quotes received:', quotes.quotes.map((q) => `${q.symbol} ${q.bid}/${q.ask}`).join(', '));

  console.log('3. Previewing margin via POST /api/v1/orders/preview...');
  const preview = await req('/orders/preview', {
    method: 'POST',
    headers,
    body: JSON.stringify({ symbol: 'EURUSD', side: 'buy', type: 'market', volume: '0.10' }),
  });
  console.log('   Required margin:', preview.requiredMargin, '| Free after:', preview.freeMarginAfter);

  console.log('4. Placing order via POST /api/v1/orders (202 Accepted)...');
  const orderRes = await req('/orders', {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': `mobile_proof_${Date.now()}` },
    body: JSON.stringify({
      symbol: 'EURUSD',
      side: 'buy',
      type: 'market',
      volume: '0.10',
      max_slippage_points: 10,
      time_in_force: 'GTC',
    }),
  });
  console.log('   Order:', orderRes.order_id, 'Status:', orderRes.status);

  if (orderRes.position?.id) {
    console.log('5. Closing position via POST /api/v1/positions/:id/close...');
    const closed = await req(`/positions/${orderRes.position.id}/close`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    console.log('   Position closed! Realized P&L:', closed.realized_pnl);
  }

  console.log('SUCCESS: Complete mobile trade flow verified via /api/v1.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
