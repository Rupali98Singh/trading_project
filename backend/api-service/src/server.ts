import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { createApp } from './app.js';
import { verifyToken } from './middleware/auth.js';
import { TradeCoreEngine } from './store/tradeCore.js';

interface ClientState {
  tenantId: string;
  symbols: Set<string> | null;
  rateMs: number;
  lastSentAt: number;
}

const PORT = Number(process.env.API_SERVICE_PORT || 4000);
const core = new TradeCoreEngine();
const clientStates = new Map<WebSocket, ClientState>();

const wss = new WebSocketServer({ noServer: true });

function broadcastTenantEvent(tenantId: string, type: string, data: unknown): void {
  const envelope = core.recordWsEvent(tenantId, type, data);
  const payload = JSON.stringify({
    type: envelope.type,
    seq: envelope.seq,
    ts: envelope.ts,
    data: envelope.data,
  });
  for (const client of wss.clients) {
    const state = clientStates.get(client);
    if (client.readyState === WebSocket.OPEN && state?.tenantId === tenantId) {
      client.send(payload);
    }
  }
}

const { app } = createApp(core, broadcastTenantEvent);
const server = http.createServer(app);

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '', `http://localhost:${PORT}`);
  if (url.pathname === '/ws' || url.pathname === '/api/v1/ws') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws: WebSocket, req) => {
  try {
    const url = new URL(req.url || '', `http://localhost:${PORT}`);
    const token = url.searchParams.get('token');
    if (!token) {
      ws.close(4001, 'Missing auth token');
      return;
    }
    const auth = verifyToken(token);
    clientStates.set(ws, {
      tenantId: auth.tenantId,
      symbols: null,
      rateMs: 500,
      lastSentAt: 0,
    });

    const lastSeqParam = Number(url.searchParams.get('last_seq') || 0);
    if (lastSeqParam > 0) {
      const missed = core.wsEvents.filter((e) => e.tenantId === auth.tenantId && e.seq > lastSeqParam);
      for (const ev of missed) {
        ws.send(JSON.stringify({ type: ev.type, seq: ev.seq, ts: ev.ts, data: ev.data }));
      }
    }

    ws.send(
      JSON.stringify({
        type: 'connected',
        seq: core.wsSeq,
        ts: new Date().toISOString(),
        tenantId: auth.tenantId,
        executionMode: 'DEMO',
        marketDataMode: core.staleMarketMode ? 'STALE_SIMULATED' : 'SIMULATED',
        quotes: Array.from(core.quotes.values()),
      })
    );

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          action?: string;
          symbols?: string[];
          rate_ms?: number;
          last_seq?: number;
        };
        const state = clientStates.get(ws);
        if (!state) return;

        if (msg.action === 'subscribe') {
          if (Array.isArray(msg.symbols) && msg.symbols.length > 0) {
            state.symbols = new Set(msg.symbols.map((s) => s.toUpperCase()));
          } else {
            state.symbols = null;
          }
          if (typeof msg.rate_ms === 'number' && msg.rate_ms >= 100) {
            state.rateMs = msg.rate_ms;
          }
          if (typeof msg.last_seq === 'number' && msg.last_seq > 0) {
            const missed = core.wsEvents.filter((e) => e.tenantId === state.tenantId && e.seq > msg.last_seq!);
            for (const ev of missed) {
              ws.send(JSON.stringify({ type: ev.type, seq: ev.seq, ts: ev.ts, data: ev.data }));
            }
          }
        }
      } catch {
        // Ignore malformed client control frames
      }
    });

    ws.on('close', () => {
      clientStates.delete(ws);
    });
  } catch {
    ws.close(4002, 'Invalid auth token');
  }
});

// Broadcast simulated market ticks every 500ms (respecting per-client rate_ms & symbol filter)
setInterval(() => {
  const quotes = core.tickMarketSimulator();
  const nowMs = Date.now();
  const ts = new Date(nowMs).toISOString();
  core.wsSeq += 1;
  const seq = core.wsSeq;

  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    const state = clientStates.get(client);
    if (!state) continue;
    if (nowMs - state.lastSentAt < state.rateMs) continue;

    state.lastSentAt = nowMs;
    const filteredQuotes = state.symbols
      ? quotes.filter((q) => state.symbols!.has(q.symbol.toUpperCase()))
      : quotes;

    client.send(
      JSON.stringify({
        type: 'market.quote_updated',
        seq,
        ts,
        executionMode: 'DEMO',
        marketDataMode: core.staleMarketMode ? 'STALE_SIMULATED' : 'SIMULATED',
        quotes: filteredQuotes,
      })
    );
  }
}, 500);

server.listen(PORT, () => {
  console.log(
    JSON.stringify({
      level: 'info',
      service: 'traide-api-service',
      port: PORT,
      execution_mode: 'DEMO',
      market_data_mode: 'SIMULATED',
      message: `TrAIde.Online API & WebSocket Gateway listening on http://localhost:${PORT}`,
    })
  );
});
