import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { createApp } from './app.js';
import { verifyToken } from './middleware/auth.js';

const PORT = Number(process.env.API_SERVICE_PORT || 4000);
const { app, core } = createApp();
const server = http.createServer(app);

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws: WebSocket, req) => {
  try {
    const url = new URL(req.url || '', `http://localhost:${PORT}`);
    const token = url.searchParams.get('token');
    if (!token) {
      ws.close(4001, 'Missing auth token');
      return;
    }
    const auth = verifyToken(token);
    ws.send(
      JSON.stringify({
        type: 'connected',
        tenantId: auth.tenantId,
        executionMode: 'DEMO',
        marketDataMode: core.staleMarketMode ? 'STALE_SIMULATED' : 'SIMULATED',
        quotes: Array.from(core.quotes.values()),
      })
    );
  } catch {
    ws.close(4002, 'Invalid auth token');
  }
});

// Broadcast simulated market ticks every 1000ms
setInterval(() => {
  const quotes = core.tickMarketSimulator();
  const payload = JSON.stringify({
    type: 'market.quote_updated',
    executionMode: 'DEMO',
    marketDataMode: core.staleMarketMode ? 'STALE_SIMULATED' : 'SIMULATED',
    quotes,
  });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}, 1000);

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
