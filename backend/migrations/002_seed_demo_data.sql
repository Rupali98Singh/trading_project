-- TrAIde.Online — Seed Demo Data (Simulated / Demo Mode Only)
INSERT INTO tenant_plans (id, name, max_accounts, max_instruments, ai_enabled) VALUES
    ('plan_enterprise', 'Enterprise Multi-Broker', 10000, 500, TRUE),
    ('plan_growth', 'Growth Broker SaaS', 2000, 150, TRUE)
ON CONFLICT DO NOTHING;

INSERT INTO tenants (id, slug, name, plan_id, status, operating_model) VALUES
    ('tenant_platform', 'traide-platform', 'TrAIde Platform Operations', 'plan_enterprise', 'ACTIVE', 'DEDICATED'),
    ('tenant_alpha', 'alpha-fx', 'Alpha FX Demo Brokerage', 'plan_enterprise', 'ACTIVE', 'SHARED_SAAS'),
    ('tenant_prime', 'prime-cfd', 'Prime CFD Demo Markets', 'plan_growth', 'ACTIVE', 'SHARED_SAAS')
ON CONFLICT DO NOTHING;

INSERT INTO roles (id, name) VALUES
    ('role_trader', 'Trader'),
    ('role_broker_admin', 'Broker Admin'),
    ('role_dealer', 'Dealer'),
    ('role_risk_manager', 'Risk Manager'),
    ('role_partner', 'IB / Partner'),
    ('role_super_admin', 'TrAIde Super Admin'),
    ('role_auditor', 'Auditor / Read-only')
ON CONFLICT DO NOTHING;

INSERT INTO instruments (
    id, symbol, display_name, asset_class, base_currency, quote_currency,
    contract_size, tick_size, tick_value, price_precision, volume_precision,
    min_volume, max_volume, volume_step, margin_rate, swap_long, swap_short
) VALUES
    ('inst_eurusd', 'EUR/USD', 'Euro vs US Dollar', 'FOREX', 'EUR', 'USD', 100000, 0.00001, 1.0, 5, 2, 0.01, 50.0, 0.01, 0.01, -3.20, 0.90),
    ('inst_gbpusd', 'GBP/USD', 'British Pound vs US Dollar', 'FOREX', 'GBP', 'USD', 100000, 0.00001, 1.0, 5, 2, 0.01, 50.0, 0.01, 0.01, -2.80, 0.60),
    ('inst_usdjpy', 'USD/JPY', 'US Dollar vs Japanese Yen', 'FOREX', 'USD', 'JPY', 100000, 0.001, 0.67, 3, 2, 0.01, 50.0, 0.01, 0.01, 1.40, -4.10),
    ('inst_xauusd', 'XAU/USD', 'Gold Spot vs US Dollar', 'METALS', 'XAU', 'USD', 100, 0.01, 1.0, 2, 2, 0.01, 20.0, 0.01, 0.02, -6.50, 1.20),
    ('inst_xagusd', 'XAG/USD', 'Silver Spot vs US Dollar', 'METALS', 'XAG', 'USD', 5000, 0.001, 5.0, 3, 2, 0.01, 20.0, 0.01, 0.02, -3.10, 0.50),
    ('inst_us30', 'US30', 'Wall Street 30 Index CFD', 'INDICES', 'USD', 'USD', 1, 0.1, 0.1, 1, 1, 0.1, 100.0, 0.1, 0.05, -4.20, -1.10),
    ('inst_nas100', 'NAS100', 'US Tech 100 Index CFD', 'INDICES', 'USD', 'USD', 1, 0.1, 0.1, 1, 1, 0.1, 100.0, 0.1, 0.05, -4.80, -1.30),
    ('inst_wti', 'USOIL', 'WTI Crude Oil CFD', 'COMMODITIES', 'USD', 'USD', 1000, 0.01, 10.0, 2, 2, 0.01, 25.0, 0.01, 0.03, -2.50, -0.80)
ON CONFLICT DO NOTHING;

INSERT INTO connectors (id, name, category, environment, status, capabilities, credentials_ref) VALUES
    ('conn_sim_exec', 'TrAIde Deterministic Demo Simulator', 'Liquidity providers', 'SANDBOX', 'HEALTHY', '["MARKET_DATA","ORDER_ENTRY","CANCEL","SIMULATED_FILLS"]', 'vault://sandbox/sim-exec'),
    ('conn_mock_lp', 'Mock Institutional LP (FIX/REST)', 'Liquidity providers', 'SANDBOX', 'HEALTHY', '["MARKET_DATA","ORDER_ENTRY","CANCEL","DROP_COPY","RECONCILIATION"]', 'vault://sandbox/mock-lp'),
    ('conn_mock_feed', 'Demo Market Data Feed', 'Market/reference data', 'SANDBOX', 'HEALTHY', '["STREAMING_QUOTES","HISTORICAL_OHLC"]', 'vault://sandbox/mock-feed')
ON CONFLICT DO NOTHING;
