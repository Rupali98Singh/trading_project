# Operational Runbooks (Demo & Production Readiness)

## 1. Emergency Kill Switch
- **Global Kill Switch**: `POST /v1/risk/kill-switch` with `{ "scope": "GLOBAL", "active": true, "reason": "..." }` (Super Admin / Risk Manager). Immediately rejects all new order submissions with `TRADING_HALTED`.
- **Tenant Kill Switch**: `POST /v1/risk/kill-switch` with `{ "scope": "TENANT", "active": true, "reason": "..." }`.

## 2. Stale Market Data Handling
- Pricing Engine monitors `now_utc - quote.source_timestamp`. If age exceeds `stale_quote_max_ms` (default 15,000 ms), the quote is flagged `STALE`, `market.source_stale` is emitted, and pre-trade validation rejects new market orders with `STALE_MARKET_DATA`.

## 3. Replacing Mock Connectors with Approved Live Adapters
1. Implement the Rust `ExecutionAdapter` trait (`capabilities`, `submit_order`, `cancel_order`, `query_order`, `stream_execution_reports`, `health`) in `backend/trade-core/src/adapters/`.
2. Register the connector in the Connector Control Plane with `environment = UAT | PRODUCTION` and a Secrets Manager reference (`vault://...`).
3. Run adapter contract tests and reconciliation checks before enabling routing profiles.
