-- TrAIde.Online — PostgreSQL Initial Schema Migration (v1.2)
-- Uses NUMERIC(28,10) for all monetary, price, volume, margin, and P&L fields. Never FLOAT/DOUBLE.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. TENANT AND IDENTITY
-- ============================================================================
CREATE TABLE tenant_plans (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    max_accounts    INTEGER NOT NULL DEFAULT 1000,
    max_instruments INTEGER NOT NULL DEFAULT 200,
    ai_enabled      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE tenants (
    id              TEXT PRIMARY KEY,
    slug            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    plan_id         TEXT NOT NULL REFERENCES tenant_plans(id),
    status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'READ_ONLY', 'PROVISIONING')),
    operating_model TEXT NOT NULL DEFAULT 'SHARED_SAAS' CHECK (operating_model IN ('SHARED_SAAS', 'DEDICATED')),
    trading_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    email           TEXT NOT NULL,
    password_hash   TEXT NOT NULL,
    full_name       TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'LOCKED', 'DISABLED')),
    mfa_enabled     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, email)
);

CREATE TABLE roles (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL UNIQUE
);

CREATE TABLE permissions (
    id              TEXT PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    description     TEXT NOT NULL
);

CREATE TABLE user_role_assignments (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    user_id         TEXT NOT NULL REFERENCES users(id),
    role_id         TEXT NOT NULL REFERENCES roles(id),
    assigned_by     TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, user_id, role_id)
);

CREATE TABLE sessions (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    user_id         TEXT NOT NULL REFERENCES users(id),
    refresh_token_hash TEXT NOT NULL,
    user_agent      TEXT,
    ip_address      TEXT,
    revoked_at      TIMESTAMPTZ,
    expires_at      TIMESTAMPTZ NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. BROKER CONFIGURATION
-- ============================================================================
CREATE TABLE broker_profiles (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL UNIQUE REFERENCES tenants(id),
    brand_name      TEXT NOT NULL,
    primary_color   TEXT NOT NULL DEFAULT '#10b981',
    base_currency   TEXT NOT NULL DEFAULT 'USD',
    locale          TEXT NOT NULL DEFAULT 'en-US',
    default_leverage INTEGER NOT NULL DEFAULT 100,
    execution_model TEXT NOT NULL DEFAULT 'SIMULATED' CHECK (execution_model IN ('SIMULATED', 'A_BOOK', 'B_BOOK', 'HYBRID')),
    b_book_approved BOOLEAN NOT NULL DEFAULT FALSE,
    version         INTEGER NOT NULL DEFAULT 1,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE account_groups (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    name            TEXT NOT NULL,
    max_leverage    INTEGER NOT NULL DEFAULT 100,
    margin_call_pct NUMERIC(10, 4) NOT NULL DEFAULT 100.0000,
    stop_out_pct    NUMERIC(10, 4) NOT NULL DEFAULT 50.0000,
    markup_bps      NUMERIC(12, 4) NOT NULL DEFAULT 0.0000,
    commission_per_lot NUMERIC(18, 6) NOT NULL DEFAULT 3.500000,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE risk_profiles (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    name            TEXT NOT NULL,
    max_order_volume NUMERIC(28, 10) NOT NULL DEFAULT 50.0,
    max_net_exposure_usd NUMERIC(28, 10) NOT NULL DEFAULT 1000000.0,
    max_open_positions INTEGER NOT NULL DEFAULT 100,
    stale_quote_max_ms INTEGER NOT NULL DEFAULT 15000,
    kill_switch_active BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 3. TRADING ACCOUNTS
-- ============================================================================
CREATE TABLE trading_accounts (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    user_id         TEXT NOT NULL REFERENCES users(id),
    group_id        TEXT NOT NULL REFERENCES account_groups(id),
    account_number  TEXT NOT NULL,
    currency        TEXT NOT NULL DEFAULT 'USD',
    execution_mode  TEXT NOT NULL DEFAULT 'DEMO' CHECK (execution_mode IN ('DEMO')),
    leverage        INTEGER NOT NULL DEFAULT 100,
    status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RESTRICTED', 'READ_ONLY', 'CLOSED')),
    partner_id      TEXT REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, account_number)
);

-- ============================================================================
-- 4. CANONICAL INSTRUMENTS & SESSIONS
-- ============================================================================
CREATE TABLE instruments (
    id              TEXT PRIMARY KEY, -- Canonical ID e.g. inst_eurusd
    symbol          TEXT NOT NULL UNIQUE,
    display_name    TEXT NOT NULL,
    asset_class     TEXT NOT NULL CHECK (asset_class IN ('FOREX', 'METALS', 'INDICES', 'COMMODITIES', 'CFD', 'CRYPTO')),
    base_currency   TEXT NOT NULL,
    quote_currency  TEXT NOT NULL,
    contract_size   NUMERIC(28, 10) NOT NULL,
    tick_size       NUMERIC(28, 10) NOT NULL,
    tick_value      NUMERIC(28, 10) NOT NULL,
    price_precision INTEGER NOT NULL,
    volume_precision INTEGER NOT NULL,
    min_volume      NUMERIC(28, 10) NOT NULL,
    max_volume      NUMERIC(28, 10) NOT NULL,
    volume_step     NUMERIC(28, 10) NOT NULL,
    margin_rate     NUMERIC(10, 6) NOT NULL DEFAULT 0.010000,
    swap_long       NUMERIC(18, 6) NOT NULL DEFAULT -2.500000,
    swap_short      NUMERIC(18, 6) NOT NULL DEFAULT 0.800000,
    approval_status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (approval_status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ARCHIVED')),
    version         INTEGER NOT NULL DEFAULT 1,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE broker_symbol_aliases (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    instrument_id   TEXT NOT NULL REFERENCES instruments(id),
    broker_alias    TEXT NOT NULL,
    enabled         BOOLEAN NOT NULL DEFAULT TRUE,
    markup_pips     NUMERIC(18, 6) NOT NULL DEFAULT 0,
    UNIQUE (tenant_id, instrument_id)
);

-- ============================================================================
-- 5. ORDERS, EXECUTIONS & POSITIONS
-- ============================================================================
CREATE TABLE orders (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    account_id      TEXT NOT NULL REFERENCES trading_accounts(id),
    instrument_id   TEXT NOT NULL REFERENCES instruments(id),
    idempotency_key TEXT NOT NULL,
    correlation_id  TEXT NOT NULL,
    side            TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
    order_type      TEXT NOT NULL CHECK (order_type IN ('MARKET', 'LIMIT', 'STOP')),
    volume          NUMERIC(28, 10) NOT NULL,
    filled_volume   NUMERIC(28, 10) NOT NULL DEFAULT 0,
    limit_price     NUMERIC(28, 10),
    stop_price      NUMERIC(28, 10),
    stop_loss       NUMERIC(28, 10),
    take_profit     NUMERIC(28, 10),
    avg_fill_price  NUMERIC(28, 10),
    status          TEXT NOT NULL CHECK (status IN (
        'NEW', 'PENDING_VALIDATION', 'REJECTED', 'APPROVED',
        'ROUTING', 'SENT_TO_SIMULATOR', 'SENT_TO_LP', 'ACKNOWLEDGED',
        'PARTIALLY_FILLED', 'FILLED', 'CANCEL_PENDING', 'CANCELLED', 'EXPIRED'
    )),
    rejection_code  TEXT,
    rejection_reason TEXT,
    execution_mode  TEXT NOT NULL DEFAULT 'DEMO' CHECK (execution_mode IN ('DEMO')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, account_id, idempotency_key)
);

CREATE TABLE order_events (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    order_id        TEXT NOT NULL REFERENCES orders(id),
    from_status     TEXT,
    to_status       TEXT NOT NULL,
    actor_id        TEXT NOT NULL,
    reason_code     TEXT,
    correlation_id  TEXT NOT NULL,
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE executions (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    order_id        TEXT NOT NULL REFERENCES orders(id),
    account_id      TEXT NOT NULL REFERENCES trading_accounts(id),
    instrument_id   TEXT NOT NULL REFERENCES instruments(id),
    side            TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
    fill_volume     NUMERIC(28, 10) NOT NULL,
    fill_price      NUMERIC(28, 10) NOT NULL,
    commission      NUMERIC(28, 10) NOT NULL DEFAULT 0,
    source_adapter  TEXT NOT NULL,
    external_exec_id TEXT,
    executed_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE positions (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    account_id      TEXT NOT NULL REFERENCES trading_accounts(id),
    instrument_id   TEXT NOT NULL REFERENCES instruments(id),
    side            TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
    volume          NUMERIC(28, 10) NOT NULL,
    open_price      NUMERIC(28, 10) NOT NULL,
    stop_loss       NUMERIC(28, 10),
    take_profit     NUMERIC(28, 10),
    swap_accrued    NUMERIC(28, 10) NOT NULL DEFAULT 0,
    commission_paid NUMERIC(28, 10) NOT NULL DEFAULT 0,
    realized_pnl    NUMERIC(28, 10) NOT NULL DEFAULT 0,
    status          TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
    opened_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at       TIMESTAMPTZ
);

-- ============================================================================
-- 6. DOUBLE-ENTRY LEDGER (IMMUTABLE)
-- ============================================================================
CREATE TABLE ledger_accounts (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    trading_account_id TEXT REFERENCES trading_accounts(id),
    code            TEXT NOT NULL,
    name            TEXT NOT NULL,
    account_type    TEXT NOT NULL CHECK (account_type IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE')),
    currency        TEXT NOT NULL DEFAULT 'USD',
    UNIQUE (tenant_id, code)
);

CREATE TABLE journal_entries (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    trading_account_id TEXT REFERENCES trading_accounts(id),
    idempotency_key TEXT NOT NULL,
    source_event    TEXT NOT NULL,
    description     TEXT NOT NULL,
    actor_id        TEXT NOT NULL,
    correlation_id  TEXT NOT NULL,
    currency        TEXT NOT NULL DEFAULT 'USD',
    posted_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, idempotency_key)
);

CREATE TABLE journal_lines (
    id              TEXT PRIMARY KEY,
    journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    ledger_account_id TEXT NOT NULL REFERENCES ledger_accounts(id),
    debit           NUMERIC(28, 10) NOT NULL DEFAULT 0 CHECK (debit >= 0),
    credit          NUMERIC(28, 10) NOT NULL DEFAULT 0 CHECK (credit >= 0),
    currency        TEXT NOT NULL DEFAULT 'USD'
);

-- ============================================================================
-- 7. CONNECTORS, AI COPILOT & GOVERNANCE
-- ============================================================================
CREATE TABLE connectors (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    category        TEXT NOT NULL,
    environment     TEXT NOT NULL DEFAULT 'SANDBOX' CHECK (environment IN ('SANDBOX', 'UAT', 'PRODUCTION')),
    status          TEXT NOT NULL DEFAULT 'HEALTHY' CHECK (status IN ('HEALTHY', 'DEGRADED', 'DISCONNECTED', 'DISABLED')),
    capabilities    JSONB NOT NULL DEFAULT '[]'::jsonb,
    credentials_ref TEXT NOT NULL,
    last_heartbeat  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE ai_conversations (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    user_id         TEXT NOT NULL REFERENCES users(id),
    account_id      TEXT REFERENCES trading_accounts(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE ai_messages (
    id              TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES ai_conversations(id),
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    role            TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
    content         TEXT NOT NULL,
    provider        TEXT,
    model           TEXT,
    tool_calls      JSONB,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_events (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id),
    actor_id        TEXT NOT NULL,
    action          TEXT NOT NULL,
    resource_type   TEXT NOT NULL,
    resource_id     TEXT NOT NULL,
    reason          TEXT,
    correlation_id  TEXT NOT NULL,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE outbox_events (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL,
    event_type      TEXT NOT NULL,
    aggregate_id    TEXT NOT NULL,
    correlation_id  TEXT NOT NULL,
    payload         JSONB NOT NULL,
    published_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for tenant-scoped queries
CREATE INDEX idx_orders_tenant_account ON orders (tenant_id, account_id, created_at DESC);
CREATE INDEX idx_positions_tenant_account ON positions (tenant_id, account_id, status);
CREATE INDEX idx_journal_lines_ledger ON journal_lines (tenant_id, ledger_account_id);
CREATE INDEX idx_audit_events_tenant ON audit_events (tenant_id, occurred_at DESC);

-- Row-Level Security (defense-in-depth)
ALTER TABLE trading_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_accounts ON trading_accounts
    USING (tenant_id = current_setting('app.current_tenant_id', true));
CREATE POLICY tenant_isolation_orders ON orders
    USING (tenant_id = current_setting('app.current_tenant_id', true));
CREATE POLICY tenant_isolation_positions ON positions
    USING (tenant_id = current_setting('app.current_tenant_id', true));
CREATE POLICY tenant_isolation_journals ON journal_entries
    USING (tenant_id = current_setting('app.current_tenant_id', true));
CREATE POLICY tenant_isolation_audit ON audit_events
    USING (tenant_id = current_setting('app.current_tenant_id', true));
