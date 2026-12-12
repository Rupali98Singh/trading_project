# TrAIde.Online — Architecture, Trust Boundaries & ERD

## 1. Logical Architecture

```mermaid
flowchart TD
    Users["Trader / Broker Admin / Dealer / Risk / Partner / Super Admin"]
    Gateway["API Gateway + RBAC + Tenant Context + Rate Limiter"]
    Web["Frontend (port 3000) & Admin Panel (port 3001)"]
    Api["TS API & WebSocket Gateway + AI Copilot Orchestrator (port 4000)"]
    Core["Rust Authoritative Trade Core Engine (port 8080)"]
    Adapters["Connector Control Plane: SimulatorAdapter | MockLpAdapter | FIX Boundary"]
    Data["PostgreSQL (Authoritative + RLS) | Redis (Ephemeral) | NATS JetStream | ClickHouse | S3/MinIO"]

    Users --> Web
    Web --> Gateway
    Gateway --> Api
    Api -->|"Read-only AI tools"| Core
    Api -->|"Authorized Commands/Queries"| Core
    Core --> Adapters
    Core --> Data
```

## 2. Trust Boundaries
1. **Browser -> API Gateway**: Untrusted client input. `tenant_id` is NEVER trusted from request payloads; it is derived exclusively from the verified JWT/session context.
2. **AI Copilot -> Trade Core**: AI Copilot is strictly constrained to an allowlist of **read-only** tools (`get_account_summary`, `get_open_positions`, `get_order_status`, `get_instrument_specification`, `get_market_snapshot`, `explain_rejection_code`, `draft_strategy_config`, `run_demo_backtest`). It cannot mutate balances, place orders, or bypass risk checks.
3. **Trade Core -> External Providers**: All external liquidity or market-data calls pass through normalized `ExecutionAdapter` / `MarketDataAdapter` traits inside the Connector Control Plane. Raw credentials are referenced via secret URIs (`vault://...`) and never stored in plaintext or logged.

## 3. Database ERD (Core Domains)
```mermaid
erDiagram
    TENANTS ||--o{ USERS : owns
    TENANTS ||--o{ TRADING_ACCOUNTS : scopes
    TENANTS ||--o{ BROKER_PROFILES : configures
    USERS ||--o{ TRADING_ACCOUNTS : holds
    TRADING_ACCOUNTS ||--o{ ORDERS : places
    TRADING_ACCOUNTS ||--o{ POSITIONS : holds
    ORDERS ||--o{ ORDER_EVENTS : transitions
    ORDERS ||--o{ EXECUTIONS : fills
    TRADING_ACCOUNTS ||--o{ LEDGER_ACCOUNTS : maps
    JOURNAL_ENTRIES ||--|{ JOURNAL_LINES : balances
    LEDGER_ACCOUNTS ||--o{ JOURNAL_LINES : records
```
