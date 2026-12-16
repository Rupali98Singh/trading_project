# TrAIde.Online WebSocket Protocol (`/api/v1/ws` & `/ws`)

## Connection
Connect with a short-lived Bearer access token as a query parameter:
```text
ws://localhost:4000/api/v1/ws?token=<access_token>&last_seq=0
```

## Message Envelope
Every server message includes a monotonically increasing `seq` and UTC ISO 8601 `ts`:
```json
{
  "type": "order.updated",
  "seq": 48213,
  "ts": "2026-12-16T16:00:00.123Z",
  "data": {
    "order_id": "ord_1001",
    "status": "filled",
    "filled_volume": "0.10",
    "avg_price": "1.08452"
  }
}
```

## Client Control Messages (`subscribe`)
Clients (especially mobile) can choose specific symbols and quote update rate (`rate_ms`), and request replay from `last_seq` on reconnect:
```json
{
  "action": "subscribe",
  "symbols": ["EURUSD", "GBPUSD"],
  "rate_ms": 1000,
  "last_seq": 48210
}
```

## Server Event Types
- `connected`: Initial snapshot with `quotes` array and current `seq`.
- `market.quote_updated`: Batched quote updates filtered by client `symbols` and `rate_ms`.
- `order.updated`: Emitted on order placement, fill, modification, or cancellation.
- `position.updated`: Emitted on position open, SL/TP update, partial close, or full close.
