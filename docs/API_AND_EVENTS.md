# API Contracts, Domain Events & AI Copilot Safety Policy

## 1. REST API Endpoints (`/v1/*`)
- **Auth**: `POST /v1/auth/login`, `POST /v1/auth/refresh`, `POST /v1/auth/logout`, `GET /v1/auth/me`
- **Accounts**: `GET /v1/accounts`, `GET /v1/accounts/{accountId}`, `GET /v1/accounts/{accountId}/summary`
- **Instruments & Watchlists**: `GET /v1/instruments`, `GET /v1/instruments/{instrumentId}`, `GET/POST /v1/watchlists`
- **Orders**: `POST /v1/orders` (requires `Idempotency-Key`), `GET /v1/orders`, `GET /v1/orders/{orderId}`, `POST /v1/orders/{orderId}/cancel`
- **Positions**: `GET /v1/positions`, `POST /v1/positions/{positionId}/close`, `PATCH /v1/positions/{positionId}`
- **History & Ledger**: `GET /v1/executions`, `GET /v1/transactions`, `GET /v1/statements`
- **Broker Admin**: `GET/PUT /v1/broker/config`, `GET/POST /v1/broker/users`, `GET/POST /v1/broker/accounts`, `GET/PUT /v1/broker/instruments`
- **Risk & Dealer**: `GET /v1/risk/exposure`, `GET/PUT /v1/risk/profiles`, `POST /v1/risk/kill-switch`, `GET /v1/dealer/blotter`, `POST /v1/dealer/exceptions/{id}/resolve`
- **Super Admin**: `GET/POST /v1/super-admin/tenants`, `GET /v1/super-admin/health`, `GET/POST /v1/connectors/{id}/test`
- **Partner / IB**: `GET /v1/partner/summary`, `GET /v1/partner/clients`, `GET /v1/partner/commissions`
- **AI Copilot**: `POST /v1/ai/chat`, `GET /v1/ai/conversations`, `POST /v1/ai/feedback`

## 2. Domain Events (NATS JetStream / WebSocket)
Every event carries: `event_id`, `event_type`, `schema_version`, `tenant_id`, `aggregate_id`, `occurred_at`, `correlation_id`, `causation_id`, `payload`.
- `order.created`, `order.accepted`, `order.rejected`, `order.routed`, `order.acknowledged`, `order.partially_filled`, `order.filled`, `order.cancelled`
- `execution.received`, `position.opened`, `position.updated`, `position.closed`
- `account.margin_warning`, `account.margin_call`, `account.restricted`
- `market.quote_updated`, `market.source_stale`, `connector.disconnected`, `connector.recovered`
- `ledger.journal_posted`, `reconciliation.exception_created`, `broker.configuration_changed`, `audit.privileged_action`

## 3. AI Copilot Guardrails
- **Allowed**: Explain terminology, summarize user's own authorized positions/exposure/history, explain order rejection codes, draft strategy configs, run sandbox backtests.
- **Prohibited**: Placing/amending/cancelling orders, modifying balances/ledger/risk rules, accessing arbitrary SQL/shell/secrets, bypassing tenant isolation, presenting simulated data as live executable LP prices, promising returns.
