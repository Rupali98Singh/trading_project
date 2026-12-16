import bcrypt from 'bcryptjs';
import { v4 as uuid } from 'uuid';
import { d, calculateRequiredMargin, calculateUnrealizedPnl, validateVolume, validateBalancedJournal } from '../domain/financial.js';
import { assertOrderTransition } from '../domain/stateMachine.js';
import type {
  AuditEvent,
  BrokerConfig,
  BrokerInstrumentOverride,
  ConnectorRecord,
  DealerException,
  Execution,
  Instrument,
  JournalEntry,
  Order,
  OrderEvent,
  OrderType,
  Position,
  PushDeviceToken,
  QuoteSnapshot,
  RiskProfile,
  Role,
  SessionRecord,
  Side,
  Tenant,
  TimeInForce,
  TradingAccount,
  User,
  WsEventEnvelope,
} from '../domain/types.js';

export interface AccountSummary {
  account: TradingAccount;
  balance: string;
  equity: string;
  usedMargin: string;
  freeMargin: string;
  marginLevel: string;
  openPnl: string;
  openPositionsCount: number;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export class TradeCoreEngine {
  tenants = new Map<string, Tenant>();
  brokerConfigs = new Map<string, BrokerConfig>();
  users = new Map<string, User>();
  accounts = new Map<string, TradingAccount>();
  instruments = new Map<string, Instrument>();
  brokerInstruments = new Map<string, BrokerInstrumentOverride>(); // key: `${tenantId}:${instrumentId}`
  quotes = new Map<string, QuoteSnapshot>();
  candles = new Map<string, Candle[]>();
  orders = new Map<string, Order>();
  orderEvents: OrderEvent[] = [];
  idempotencyIndex = new Map<string, string>(); // `${tenantId}:${accountId}:${key}` -> orderId
  executions: Execution[] = [];
  positions = new Map<string, Position>();
  journalEntries: JournalEntry[] = [];
  riskProfiles = new Map<string, RiskProfile>();
  connectors = new Map<string, ConnectorRecord>();
  dealerExceptions: DealerException[] = [];
  auditEvents: AuditEvent[] = [];
  watchlists = new Map<string, string[]>(); // userId -> instrumentId[]
  sessions = new Map<string, SessionRecord>();
  refreshTokens = new Map<string, { sessionId: string; userId: string; tenantId: string; role: Role; email: string }>();
  pushTokens: PushDeviceToken[] = [];
  wsEvents: WsEventEnvelope[] = [];
  wsSeq = 0;
  globalKillSwitch = false;
  staleMarketMode = false;

  constructor() {
    this.seedDemoData();
  }

  private seedDemoData(): void {
    const now = new Date().toISOString();
    const demoPassHash = bcrypt.hashSync('DemoPass123!', 8);

    // Tenants
    this.tenants.set('tenant_platform', {
      id: 'tenant_platform',
      slug: 'traide-platform',
      name: 'TrAIde Platform Operations',
      planId: 'plan_enterprise',
      status: 'ACTIVE',
      operatingModel: 'DEDICATED',
      tradingEnabled: true,
      createdAt: now,
    });
    this.tenants.set('tenant_alpha', {
      id: 'tenant_alpha',
      slug: 'alpha-fx',
      name: 'Alpha FX Demo Brokerage',
      planId: 'plan_enterprise',
      status: 'ACTIVE',
      operatingModel: 'SHARED_SAAS',
      tradingEnabled: true,
      createdAt: now,
    });
    this.tenants.set('tenant_prime', {
      id: 'tenant_prime',
      slug: 'prime-cfd',
      name: 'Prime CFD Demo Markets',
      planId: 'plan_growth',
      status: 'ACTIVE',
      operatingModel: 'SHARED_SAAS',
      tradingEnabled: true,
      createdAt: now,
    });

    // Broker configs
    this.brokerConfigs.set('tenant_alpha', {
      tenantId: 'tenant_alpha',
      brandName: 'Alpha FX Markets (DEMO)',
      primaryColor: '#10b981',
      baseCurrency: 'USD',
      locale: 'en-US',
      defaultLeverage: 100,
      executionModel: 'SIMULATED',
      bBookApproved: false,
      commissionPerLot: '3.50',
      markupBps: '0.50',
      marginCallPct: '100.00',
      stopOutPct: '50.00',
      version: 1,
      updatedAt: now,
    });
    this.brokerConfigs.set('tenant_prime', {
      tenantId: 'tenant_prime',
      brandName: 'Prime CFD Global (DEMO)',
      primaryColor: '#06b6d4',
      baseCurrency: 'USD',
      locale: 'en-US',
      defaultLeverage: 50,
      executionModel: 'SIMULATED',
      bBookApproved: false,
      commissionPerLot: '4.00',
      markupBps: '0.80',
      marginCallPct: '100.00',
      stopOutPct: '50.00',
      version: 1,
      updatedAt: now,
    });

    // Risk profiles
    this.riskProfiles.set('tenant_alpha', {
      id: 'risk_alpha',
      tenantId: 'tenant_alpha',
      name: 'Alpha Standard Risk',
      maxOrderVolume: '25.00',
      maxNetExposureUsd: '2000000.00',
      maxOpenPositions: 50,
      staleQuoteMaxMs: 15000,
      killSwitchActive: false,
      updatedAt: now,
    });
    this.riskProfiles.set('tenant_prime', {
      id: 'risk_prime',
      tenantId: 'tenant_prime',
      name: 'Prime Conservative Risk',
      maxOrderVolume: '10.00',
      maxNetExposureUsd: '1000000.00',
      maxOpenPositions: 30,
      staleQuoteMaxMs: 15000,
      killSwitchActive: false,
      updatedAt: now,
    });

    // 12 Seeded Users across all 7 roles & 3 tenants
    const seedUsers: Array<Omit<User, 'passwordHash' | 'createdAt'>> = [
      { id: 'usr_super', tenantId: 'tenant_platform', email: 'superadmin@traide.online', fullName: 'Aria Vance (Super Admin)', role: 'SUPER_ADMIN', status: 'ACTIVE', mfaEnabled: true },
      { id: 'usr_alpha_admin', tenantId: 'tenant_alpha', email: 'admin@alpha-fx.demo', fullName: 'Marcus Chen (Broker Admin)', role: 'BROKER_ADMIN', status: 'ACTIVE', mfaEnabled: true },
      { id: 'usr_alpha_dealer', tenantId: 'tenant_alpha', email: 'dealer@alpha-fx.demo', fullName: 'Elena Rostova (Chief Dealer)', role: 'DEALER', status: 'ACTIVE', mfaEnabled: true },
      { id: 'usr_alpha_risk', tenantId: 'tenant_alpha', email: 'risk@alpha-fx.demo', fullName: 'Devon Brooks (Risk Manager)', role: 'RISK_MANAGER', status: 'ACTIVE', mfaEnabled: true },
      { id: 'usr_alpha_auditor', tenantId: 'tenant_alpha', email: 'auditor@alpha-fx.demo', fullName: 'Nadia Kapoor (Compliance Auditor)', role: 'AUDITOR', status: 'ACTIVE', mfaEnabled: true },
      { id: 'usr_alpha_partner', tenantId: 'tenant_alpha', email: 'partner@alpha-fx.demo', fullName: 'Kiran Patel (IB Partner)', role: 'PARTNER', status: 'ACTIVE', mfaEnabled: false, referralCode: 'ALPHA-IB-77' },
      { id: 'usr_alpha_trader', tenantId: 'tenant_alpha', email: 'trader@alpha-fx.demo', fullName: 'Alex Mercer (VIP Trader)', role: 'TRADER', status: 'ACTIVE', mfaEnabled: false, partnerId: 'usr_alpha_partner' },
      { id: 'usr_alpha_trader_2', tenantId: 'tenant_alpha', email: 'rohit.trader@alpha-fx.demo', fullName: 'Rohit Sharma (FX Swing Trader)', role: 'TRADER', status: 'ACTIVE', mfaEnabled: false, partnerId: 'usr_alpha_partner' },
      { id: 'usr_alpha_trader_3', tenantId: 'tenant_alpha', email: 'priya.trader@alpha-fx.demo', fullName: 'Priya Nair (Gold Scalper)', role: 'TRADER', status: 'ACTIVE', mfaEnabled: false },
      { id: 'usr_prime_admin', tenantId: 'tenant_prime', email: 'admin@prime-cfd.demo', fullName: 'Liam OConnor (Prime Broker Admin)', role: 'BROKER_ADMIN', status: 'ACTIVE', mfaEnabled: true },
      { id: 'usr_prime_trader', tenantId: 'tenant_prime', email: 'trader@prime-cfd.demo', fullName: 'Sofia Lindqvist (Prime Trader)', role: 'TRADER', status: 'ACTIVE', mfaEnabled: false },
      { id: 'usr_prime_trader_2', tenantId: 'tenant_prime', email: 'vikram.trader@prime-cfd.demo', fullName: 'Vikram Mehta (Index Trader)', role: 'TRADER', status: 'ACTIVE', mfaEnabled: false },
    ];
    for (const u of seedUsers) {
      this.users.set(u.id, { ...u, passwordHash: demoPassHash, createdAt: now });
    }

    // Trading Accounts + Initial Double-Entry Demo Funding Journals
    this.createSeedAccount('acct_alpha_demo_1', 'tenant_alpha', 'usr_alpha_trader', 'TRD-ALPHA-1001', 100, '100000.00', 'usr_alpha_partner');
    this.createSeedAccount('acct_alpha_demo_2', 'tenant_alpha', 'usr_alpha_trader_2', 'TRD-ALPHA-1002', 100, '25000.00', 'usr_alpha_partner');
    this.createSeedAccount('acct_alpha_demo_3', 'tenant_alpha', 'usr_alpha_trader_3', 'TRD-ALPHA-1003', 200, '50000.00');
    this.createSeedAccount('acct_prime_demo_1', 'tenant_prime', 'usr_prime_trader', 'TRD-PRIME-2001', 50, '50000.00');
    this.createSeedAccount('acct_prime_demo_2', 'tenant_prime', 'usr_prime_trader_2', 'TRD-PRIME-2002', 50, '75000.00');

    // Canonical Instruments
    const insts: Instrument[] = [
      { id: 'inst_eurusd', symbol: 'EUR/USD', displayName: 'Euro / US Dollar', assetClass: 'FOREX', baseCurrency: 'EUR', quoteCurrency: 'USD', contractSize: '100000', tickSize: '0.00001', tickValue: '1.00', pricePrecision: 5, volumePrecision: 2, minVolume: '0.01', maxVolume: '50.00', volumeStep: '0.01', marginRate: '0.01', swapLong: '-3.20', swapShort: '0.90', approvalStatus: 'APPROVED', version: 1 },
      { id: 'inst_gbpusd', symbol: 'GBP/USD', displayName: 'British Pound / US Dollar', assetClass: 'FOREX', baseCurrency: 'GBP', quoteCurrency: 'USD', contractSize: '100000', tickSize: '0.00001', tickValue: '1.00', pricePrecision: 5, volumePrecision: 2, minVolume: '0.01', maxVolume: '50.00', volumeStep: '0.01', marginRate: '0.01', swapLong: '-2.80', swapShort: '0.60', approvalStatus: 'APPROVED', version: 1 },
      { id: 'inst_usdjpy', symbol: 'USD/JPY', displayName: 'US Dollar / Japanese Yen', assetClass: 'FOREX', baseCurrency: 'USD', quoteCurrency: 'JPY', contractSize: '100000', tickSize: '0.001', tickValue: '0.67', pricePrecision: 3, volumePrecision: 2, minVolume: '0.01', maxVolume: '50.00', volumeStep: '0.01', marginRate: '0.01', swapLong: '1.40', swapShort: '-4.10', approvalStatus: 'APPROVED', version: 1 },
      { id: 'inst_xauusd', symbol: 'XAU/USD', displayName: 'Gold Spot / US Dollar', assetClass: 'METALS', baseCurrency: 'XAU', quoteCurrency: 'USD', contractSize: '100', tickSize: '0.01', tickValue: '1.00', pricePrecision: 2, volumePrecision: 2, minVolume: '0.01', maxVolume: '20.00', volumeStep: '0.01', marginRate: '0.02', swapLong: '-6.50', swapShort: '1.20', approvalStatus: 'APPROVED', version: 1 },
      { id: 'inst_xagusd', symbol: 'XAG/USD', displayName: 'Silver Spot / US Dollar', assetClass: 'METALS', baseCurrency: 'XAG', quoteCurrency: 'USD', contractSize: '5000', tickSize: '0.001', tickValue: '5.00', pricePrecision: 3, volumePrecision: 2, minVolume: '0.01', maxVolume: '20.00', volumeStep: '0.01', marginRate: '0.02', swapLong: '-3.10', swapShort: '0.50', approvalStatus: 'APPROVED', version: 1 },
      { id: 'inst_us30', symbol: 'US30', displayName: 'Wall Street 30 Index CFD', assetClass: 'INDICES', baseCurrency: 'USD', quoteCurrency: 'USD', contractSize: '1', tickSize: '0.1', tickValue: '0.10', pricePrecision: 1, volumePrecision: 1, minVolume: '0.1', maxVolume: '100.0', volumeStep: '0.1', marginRate: '0.05', swapLong: '-4.20', swapShort: '-1.10', approvalStatus: 'APPROVED', version: 1 },
      { id: 'inst_nas100', symbol: 'NAS100', displayName: 'US Tech 100 Index CFD', assetClass: 'INDICES', baseCurrency: 'USD', quoteCurrency: 'USD', contractSize: '1', tickSize: '0.1', tickValue: '0.10', pricePrecision: 1, volumePrecision: 1, minVolume: '0.1', maxVolume: '100.0', volumeStep: '0.1', marginRate: '0.05', swapLong: '-4.80', swapShort: '-1.30', approvalStatus: 'APPROVED', version: 1 },
      { id: 'inst_wti', symbol: 'USOIL', displayName: 'WTI Crude Oil CFD', assetClass: 'COMMODITIES', baseCurrency: 'USD', quoteCurrency: 'USD', contractSize: '1000', tickSize: '0.01', tickValue: '10.00', pricePrecision: 2, volumePrecision: 2, minVolume: '0.01', maxVolume: '25.00', volumeStep: '0.01', marginRate: '0.03', swapLong: '-2.50', swapShort: '-0.80', approvalStatus: 'APPROVED', version: 1 },
    ];
    for (const inst of insts) {
      this.instruments.set(inst.id, inst);
      for (const tid of ['tenant_alpha', 'tenant_prime']) {
        this.brokerInstruments.set(`${tid}:${inst.id}`, {
          tenantId: tid,
          instrumentId: inst.id,
          brokerAlias: inst.symbol,
          enabled: true,
          markupPips: '0.0',
        });
      }
    }

    // Initial simulated quotes + historical candles
    const basePrices: Record<string, [number, number]> = {
      inst_eurusd: [1.0845, 0.00015],
      inst_gbpusd: [1.2682, 0.00018],
      inst_usdjpy: [151.42, 0.018],
      inst_xauusd: [2645.2, 0.45],
      inst_xagusd: [31.185, 0.025],
      inst_us30: [42850.5, 2.5],
      inst_nas100: [20410.0, 1.8],
      inst_wti: [71.35, 0.04],
    };
    for (const inst of insts) {
      const [mid, spread] = basePrices[inst.id];
      const bid = (mid - spread / 2).toFixed(inst.pricePrecision);
      const ask = (mid + spread / 2).toFixed(inst.pricePrecision);
      this.quotes.set(inst.id, {
        instrumentId: inst.id,
        symbol: inst.symbol,
        provider: 'TrAIde Demo Simulator',
        sourceType: 'EXECUTABLE',
        bid,
        ask,
        changePct: ((Math.random() - 0.45) * 1.2).toFixed(2),
        sourceTimestamp: now,
        receiveTimestamp: now,
        sequence: 1,
        stale: false,
      });
      this.candles.set(inst.id, this.generateInitialCandles(mid, inst.pricePrecision));
    }

    // Watchlists
    this.watchlists.set('usr_alpha_trader', ['inst_eurusd', 'inst_gbpusd', 'inst_xauusd', 'inst_nas100']);
    this.watchlists.set('usr_alpha_trader_2', ['inst_eurusd', 'inst_usdjpy', 'inst_gbpusd']);
    this.watchlists.set('usr_alpha_trader_3', ['inst_xauusd', 'inst_xagusd', 'inst_wti']);
    this.watchlists.set('usr_prime_trader', ['inst_eurusd', 'inst_usdjpy', 'inst_us30']);
    this.watchlists.set('usr_prime_trader_2', ['inst_us30', 'inst_nas100', 'inst_wti']);

    // Connectors
    this.connectors.set('conn_sim_exec', {
      id: 'conn_sim_exec',
      name: 'TrAIde Deterministic Demo Simulator',
      category: 'Liquidity providers',
      environment: 'SANDBOX',
      status: 'HEALTHY',
      capabilities: ['MARKET_DATA', 'ORDER_ENTRY', 'CANCEL', 'SIMULATED_FILLS'],
      credentialsRef: 'vault://sandbox/sim-exec',
      latencyMs: 4,
      lastHeartbeat: now,
    });
    this.connectors.set('conn_mock_lp', {
      id: 'conn_mock_lp',
      name: 'Mock Institutional LP (FIX 4.4 / REST)',
      category: 'Liquidity providers',
      environment: 'SANDBOX',
      status: 'HEALTHY',
      capabilities: ['MARKET_DATA', 'ORDER_ENTRY', 'CANCEL', 'DROP_COPY', 'RECONCILIATION'],
      credentialsRef: 'vault://sandbox/mock-lp',
      latencyMs: 18,
      lastHeartbeat: now,
    });
    this.connectors.set('conn_mock_feed', {
      id: 'conn_mock_feed',
      name: 'Demo Market Data Feed',
      category: 'Market/reference data',
      environment: 'SANDBOX',
      status: 'HEALTHY',
      capabilities: ['STREAMING_QUOTES', 'HISTORICAL_OHLC'],
      credentialsRef: 'vault://sandbox/mock-feed',
      latencyMs: 6,
      lastHeartbeat: now,
    });

    // Pre-seed realistic demo orders, positions, exceptions & audit logs for immediate PM walkthrough
    this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader',
      accountId: 'acct_alpha_demo_1',
      instrumentId: 'inst_eurusd',
      side: 'BUY',
      orderType: 'MARKET',
      volume: '0.50',
      stopLoss: '1.07800',
      takeProfit: '1.09500',
      idempotencyKey: 'seed_ord_1',
    });
    this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader',
      accountId: 'acct_alpha_demo_1',
      instrumentId: 'inst_xauusd',
      side: 'SELL',
      orderType: 'MARKET',
      volume: '0.20',
      stopLoss: '2660.00',
      takeProfit: '2620.00',
      idempotencyKey: 'seed_ord_2',
    });
    this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader',
      accountId: 'acct_alpha_demo_1',
      instrumentId: 'inst_gbpusd',
      side: 'BUY',
      orderType: 'LIMIT',
      volume: '0.30',
      limitPrice: '1.26100',
      idempotencyKey: 'seed_ord_3',
    });
    this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader',
      accountId: 'acct_alpha_demo_1',
      instrumentId: 'inst_nas100',
      side: 'BUY',
      orderType: 'STOP',
      volume: '0.5',
      stopPrice: '20550.0',
      idempotencyKey: 'seed_ord_3b',
    });
    // Closed trade on acct_alpha_demo_1 for realized P&L + ledger history
    const alphaClosed = this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader',
      accountId: 'acct_alpha_demo_1',
      instrumentId: 'inst_gbpusd',
      side: 'BUY',
      orderType: 'MARKET',
      volume: '0.25',
      idempotencyKey: 'seed_ord_3c',
    });
    if (alphaClosed.position) {
      this.closePosition('tenant_alpha', 'usr_alpha_trader', alphaClosed.position.id);
    }

    // Rohit Sharma (acct_alpha_demo_2)
    this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader_2',
      accountId: 'acct_alpha_demo_2',
      instrumentId: 'inst_usdjpy',
      side: 'BUY',
      orderType: 'MARKET',
      volume: '0.10',
      stopLoss: '150.500',
      takeProfit: '152.500',
      idempotencyKey: 'seed_ord_4',
    });
    this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader_2',
      accountId: 'acct_alpha_demo_2',
      instrumentId: 'inst_eurusd',
      side: 'SELL',
      orderType: 'LIMIT',
      volume: '0.20',
      limitPrice: '1.08900',
      idempotencyKey: 'seed_ord_4b',
    });
    const rohitClosed = this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader_2',
      accountId: 'acct_alpha_demo_2',
      instrumentId: 'inst_eurusd',
      side: 'BUY',
      orderType: 'MARKET',
      volume: '0.15',
      idempotencyKey: 'seed_ord_4c',
    });
    if (rohitClosed.position) {
      this.closePosition('tenant_alpha', 'usr_alpha_trader_2', rohitClosed.position.id);
    }

    // Priya Nair (acct_alpha_demo_3)
    this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader_3',
      accountId: 'acct_alpha_demo_3',
      instrumentId: 'inst_xauusd',
      side: 'BUY',
      orderType: 'MARKET',
      volume: '0.15',
      stopLoss: '2630.00',
      takeProfit: '2675.00',
      idempotencyKey: 'seed_ord_priya_1',
    });
    this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader_3',
      accountId: 'acct_alpha_demo_3',
      instrumentId: 'inst_wti',
      side: 'SELL',
      orderType: 'MARKET',
      volume: '0.20',
      idempotencyKey: 'seed_ord_priya_2',
    });
    this.submitOrder({
      tenantId: 'tenant_alpha',
      actorId: 'usr_alpha_trader_3',
      accountId: 'acct_alpha_demo_3',
      instrumentId: 'inst_xagusd',
      side: 'BUY',
      orderType: 'LIMIT',
      volume: '0.10',
      limitPrice: '30.850',
      idempotencyKey: 'seed_ord_priya_3',
    });

    // Sofia Lindqvist (acct_prime_demo_1)
    this.submitOrder({
      tenantId: 'tenant_prime',
      actorId: 'usr_prime_trader',
      accountId: 'acct_prime_demo_1',
      instrumentId: 'inst_us30',
      side: 'BUY',
      orderType: 'MARKET',
      volume: '1.0',
      stopLoss: '42500.0',
      takeProfit: '43200.0',
      idempotencyKey: 'seed_ord_5',
    });
    this.submitOrder({
      tenantId: 'tenant_prime',
      actorId: 'usr_prime_trader',
      accountId: 'acct_prime_demo_1',
      instrumentId: 'inst_eurusd',
      side: 'SELL',
      orderType: 'LIMIT',
      volume: '0.25',
      limitPrice: '1.09100',
      idempotencyKey: 'seed_ord_5b',
    });

    // Vikram Mehta (acct_prime_demo_2)
    this.submitOrder({
      tenantId: 'tenant_prime',
      actorId: 'usr_prime_trader_2',
      accountId: 'acct_prime_demo_2',
      instrumentId: 'inst_nas100',
      side: 'BUY',
      orderType: 'MARKET',
      volume: '1.5',
      stopLoss: '20200.0',
      takeProfit: '20750.0',
      idempotencyKey: 'seed_ord_vik_1',
    });
    this.submitOrder({
      tenantId: 'tenant_prime',
      actorId: 'usr_prime_trader_2',
      accountId: 'acct_prime_demo_2',
      instrumentId: 'inst_wti',
      side: 'BUY',
      orderType: 'MARKET',
      volume: '0.30',
      idempotencyKey: 'seed_ord_vik_2',
    });

    // Trigger sample rejected orders so Dealer Exception Queue is populated
    try {
      this.submitOrder({
        tenantId: 'tenant_alpha',
        actorId: 'usr_alpha_trader_2',
        accountId: 'acct_alpha_demo_2',
        instrumentId: 'inst_eurusd',
        side: 'BUY',
        orderType: 'MARKET',
        volume: '50.00',
        idempotencyKey: 'seed_ord_rej_1',
      });
    } catch {
      // Expected rejection for dealer exception queue
    }
    try {
      this.submitOrder({
        tenantId: 'tenant_prime',
        actorId: 'usr_prime_trader',
        accountId: 'acct_prime_demo_1',
        instrumentId: 'inst_eurusd',
        side: 'BUY',
        orderType: 'MARKET',
        volume: '20.00',
        idempotencyKey: 'seed_ord_rej_2',
      });
    } catch {
      // Expected rejection for Prime dealer queue
    }

    this.dealerExceptions.push(
      {
        id: 'exc_seed_recon_1',
        tenantId: 'tenant_alpha',
        type: 'RECONCILIATION_MISMATCH',
        message: 'Mock LP drop-copy sequence delta #402 (0.00001 price rounding)',
        status: 'OPEN',
        createdAt: now,
      },
      {
        id: 'exc_seed_stale_1',
        tenantId: 'tenant_alpha',
        type: 'STALE_PRICE',
        message: 'Transient feed delay > 15000ms on XAG/USD recovered automatically',
        status: 'RESOLVED',
        resolutionReason: 'Feed recovered within 2s; verified quote freshness',
        resolvedBy: 'usr_alpha_dealer',
        createdAt: now,
      }
    );

    this.recordAudit('tenant_alpha', 'usr_alpha_admin', 'BROKER_CONFIG_INITIALIZED', 'broker_config', 'tenant_alpha', 'Initial Alpha FX demo setup');
    this.recordAudit('tenant_alpha', 'usr_alpha_risk', 'RISK_PROFILE_VERIFIED', 'risk_profile', 'risk_alpha', 'Max order volume 25 lots verified');
    this.recordAudit('tenant_alpha', 'usr_alpha_admin', 'DEMO_ACCOUNT_FUNDED', 'trading_account', 'acct_alpha_demo_1', 'Double-entry $100,000 demo funding posted');
    this.recordAudit('tenant_prime', 'usr_prime_admin', 'BROKER_CONFIG_INITIALIZED', 'broker_config', 'tenant_prime', 'Prime CFD Markets demo setup');
    this.recordAudit('tenant_platform', 'usr_super', 'CONNECTOR_SANDBOX_CERTIFIED', 'connector', 'conn_mock_lp', 'Sandbox FIX/REST mock adapter certified');
    this.recordAudit('tenant_platform', 'usr_super', 'TENANT_ISOLATION_VERIFIED', 'tenant', 'tenant_alpha', 'Row-level security & JWT tenant scope active');
  }

  private createSeedAccount(
    id: string,
    tenantId: string,
    userId: string,
    accountNumber: string,
    leverage: number,
    initialBalance: string,
    partnerId?: string
  ): void {
    const now = new Date().toISOString();
    this.accounts.set(id, {
      id,
      tenantId,
      userId,
      accountNumber,
      currency: 'USD',
      executionMode: 'DEMO',
      leverage,
      status: 'ACTIVE',
      partnerId,
      createdAt: now,
    });
    this.postJournal({
      tenantId,
      tradingAccountId: id,
      idempotencyKey: `seed_funding_${id}`,
      sourceEvent: 'account.demo_funded',
      description: `Initial simulated demo balance funding (${accountNumber})`,
      actorId: 'system',
      correlationId: `corr_seed_${id}`,
      currency: 'USD',
      lines: [
        { id: uuid(), ledgerAccountId: `demo_treasury_${tenantId}`, debit: initialBalance, credit: '0.00', currency: 'USD' },
        { id: uuid(), ledgerAccountId: `cash_${id}`, debit: '0.00', credit: initialBalance, currency: 'USD' },
      ],
    });
  }

  private generateInitialCandles(baseMid: number, precision: number): Candle[] {
    const list: Candle[] = [];
    let price = baseMid * 0.996;
    const nowSec = Math.floor(Date.now() / 1000);
    for (let i = 80; i >= 0; i--) {
      const open = price;
      const delta = (Math.random() - 0.48) * baseMid * 0.0018;
      const close = Number((open + delta).toFixed(precision));
      const high = Number((Math.max(open, close) + Math.random() * baseMid * 0.0008).toFixed(precision));
      const low = Number((Math.min(open, close) - Math.random() * baseMid * 0.0008).toFixed(precision));
      list.push({
        time: nowSec - i * 300,
        open: Number(open.toFixed(precision)),
        high,
        low,
        close,
        volume: Math.floor(50 + Math.random() * 250),
      });
      price = close;
    }
    return list;
  }

  postJournal(input: Omit<JournalEntry, 'id' | 'postedAt'>): JournalEntry {
    const existing = this.journalEntries.find(
      (j) => j.tenantId === input.tenantId && j.idempotencyKey === input.idempotencyKey
    );
    if (existing) return existing;

    validateBalancedJournal(input.lines);
    const entry: JournalEntry = {
      ...input,
      id: `jrn_${uuid()}`,
      postedAt: new Date().toISOString(),
    };
    this.journalEntries.push(entry);
    return entry;
  }

  getAccountBalance(tenantId: string, accountId: string): string {
    const cashLedgerId = `cash_${accountId}`;
    let bal = d(0);
    for (const j of this.journalEntries) {
      if (j.tenantId !== tenantId) continue;
      for (const line of j.lines) {
        if (line.ledgerAccountId === cashLedgerId) {
          bal = bal.plus(d(line.credit)).minus(d(line.debit));
        }
      }
    }
    return bal.toFixed(2);
  }

  getAccountSummary(tenantId: string, accountId: string): AccountSummary {
    const acct = this.accounts.get(accountId);
    if (!acct || acct.tenantId !== tenantId) {
      throw new Error('ACCOUNT_NOT_FOUND');
    }
    const balance = this.getAccountBalance(tenantId, accountId);
    const openPositions = Array.from(this.positions.values()).filter(
      (p) => p.tenantId === tenantId && p.accountId === accountId && p.status === 'OPEN'
    );

    let openPnl = d(0);
    let usedMargin = d(0);

    for (const pos of openPositions) {
      const inst = this.instruments.get(pos.instrumentId)!;
      const quote = this.quotes.get(pos.instrumentId)!;
      const pnl = calculateUnrealizedPnl(
        pos.side,
        pos.openPrice,
        quote.bid,
        quote.ask,
        pos.volume,
        inst.contractSize
      );
      openPnl = openPnl.plus(d(pnl)).plus(d(pos.swapAccrued));
      const margin = calculateRequiredMargin(pos.volume, inst.contractSize, pos.openPrice, acct.leverage);
      usedMargin = usedMargin.plus(d(margin));
    }

    const equity = d(balance).plus(openPnl);
    const freeMargin = equity.minus(usedMargin);
    const marginLevel = usedMargin.gt(0) ? equity.div(usedMargin).mul(100).toFixed(2) : '0.00';

    return {
      account: acct,
      balance,
      equity: equity.toFixed(2),
      usedMargin: usedMargin.toFixed(2),
      freeMargin: freeMargin.toFixed(2),
      marginLevel,
      openPnl: openPnl.toFixed(2),
      openPositionsCount: openPositions.length,
    };
  }

  submitOrder(params: {
    tenantId: string;
    actorId: string;
    accountId: string;
    instrumentId: string;
    side: Side;
    orderType: OrderType;
    volume: string;
    limitPrice?: string;
    stopPrice?: string;
    stopLoss?: string;
    takeProfit?: string;
    timeInForce?: TimeInForce;
    maxSlippagePoints?: number;
    idempotencyKey: string;
  }): { order: Order; position?: Position; execution?: Execution } {
    const { tenantId, actorId, accountId, instrumentId, side, orderType, volume, idempotencyKey } = params;
    const idemKey = `${tenantId}:${accountId}:${idempotencyKey}`;
    const existingId = this.idempotencyIndex.get(idemKey);
    if (existingId && this.orders.has(existingId)) {
      return { order: this.orders.get(existingId)! };
    }

    const correlationId = `corr_${uuid()}`;
    const now = new Date().toISOString();

    const tenant = this.tenants.get(tenantId);
    const risk = this.riskProfiles.get(tenantId);
    if (this.globalKillSwitch || !tenant?.tradingEnabled || risk?.killSwitchActive) {
      return this.rejectOrder(params, correlationId, 'TRADING_HALTED', 'Trading is currently halted by kill switch.');
    }

    const acct = this.accounts.get(accountId);
    if (!acct || acct.tenantId !== tenantId) {
      throw new Error('TENANT_ACCESS_DENIED: Account does not belong to authenticated tenant.');
    }
    if (acct.status !== 'ACTIVE') {
      return this.rejectOrder(params, correlationId, 'ACCOUNT_RESTRICTED', `Account status is ${acct.status}.`);
    }

    const inst = this.instruments.get(instrumentId);
    const override = this.brokerInstruments.get(`${tenantId}:${instrumentId}`);
    if (!inst || !override?.enabled) {
      return this.rejectOrder(params, correlationId, 'INSTRUMENT_DISABLED', 'Instrument is not enabled for this broker.');
    }

    const volCheck = validateVolume(volume, inst.minVolume, inst.maxVolume, inst.volumeStep);
    if (!volCheck.valid) {
      return this.rejectOrder(params, correlationId, volCheck.code!, volCheck.message!);
    }
    if (risk && d(volume).gt(d(risk.maxOrderVolume))) {
      return this.rejectOrder(
        params,
        correlationId,
        'MAX_ORDER_VOLUME_EXCEEDED',
        `Volume ${volume} exceeds broker max order volume ${risk.maxOrderVolume}.`
      );
    }

    const quote = this.quotes.get(instrumentId);
    if (!quote || quote.stale || this.staleMarketMode) {
      return this.rejectOrder(params, correlationId, 'STALE_MARKET_DATA', 'Market data is stale; new orders are blocked.');
    }

    const refPrice =
      orderType === 'MARKET'
        ? side === 'BUY'
          ? quote.ask
          : quote.bid
        : params.limitPrice ?? params.stopPrice ?? (side === 'BUY' ? quote.ask : quote.bid);

    const summary = this.getAccountSummary(tenantId, accountId);
    const reqMargin = calculateRequiredMargin(volume, inst.contractSize, refPrice, acct.leverage);
    if (d(reqMargin).gt(d(summary.freeMargin))) {
      return this.rejectOrder(
        params,
        correlationId,
        'INSUFFICIENT_MARGIN',
        `Required margin ${reqMargin} exceeds free margin ${summary.freeMargin}.`,
        { required_margin: reqMargin, free_margin: summary.freeMargin }
      );
    }

    // Create and walk state machine
    const orderId = `ord_${uuid()}`;
    let status = assertOrderTransition('NEW', 'PENDING_VALIDATION');
    status = assertOrderTransition(status, 'APPROVED');
    status = assertOrderTransition(status, 'ROUTING');
    status = assertOrderTransition(status, 'SENT_TO_SIMULATOR');
    status = assertOrderTransition(status, 'ACKNOWLEDGED');

    const order: Order = {
      id: orderId,
      tenantId,
      accountId,
      instrumentId,
      symbol: inst.symbol,
      idempotencyKey,
      correlationId,
      side,
      orderType,
      volume,
      filledVolume: '0',
      limitPrice: params.limitPrice,
      stopPrice: params.stopPrice,
      stopLoss: params.stopLoss,
      takeProfit: params.takeProfit,
      timeInForce: params.timeInForce ?? 'GTC',
      maxSlippagePoints: params.maxSlippagePoints,
      status,
      executionMode: 'DEMO',
      createdAt: now,
      updatedAt: now,
    };

    this.orders.set(orderId, order);
    this.idempotencyIndex.set(idemKey, orderId);
    this.recordOrderEvent(tenantId, orderId, 'NEW', status, actorId, correlationId);

    if (orderType === 'MARKET') {
      return this.fillOrder(order, refPrice, actorId);
    }

    return { order };
  }

  private fillOrder(order: Order, fillPrice: string, actorId: string): { order: Order; position: Position; execution: Execution } {
    const now = new Date().toISOString();
    const nextStatus = assertOrderTransition(order.status, 'FILLED');
    order.status = nextStatus;
    order.filledVolume = order.volume;
    order.avgFillPrice = fillPrice;
    order.updatedAt = now;

    this.recordOrderEvent(order.tenantId, order.id, 'ACKNOWLEDGED', 'FILLED', actorId, order.correlationId);

    const brokerCfg = this.brokerConfigs.get(order.tenantId);
    const commPerLot = brokerCfg ? brokerCfg.commissionPerLot : '3.50';
    const commission = d(order.volume).mul(d(commPerLot)).toFixed(2);

    const execution: Execution = {
      id: `exec_${uuid()}`,
      tenantId: order.tenantId,
      orderId: order.id,
      accountId: order.accountId,
      instrumentId: order.instrumentId,
      symbol: order.symbol,
      side: order.side,
      fillVolume: order.volume,
      fillPrice,
      commission,
      sourceAdapter: 'conn_sim_exec',
      externalExecId: `sim_${uuid().slice(0, 8)}`,
      executedAt: now,
    };
    this.executions.push(execution);

    // Post double-entry commission journal
    this.postJournal({
      tenantId: order.tenantId,
      tradingAccountId: order.accountId,
      idempotencyKey: `comm_${execution.id}`,
      sourceEvent: 'execution.commission',
      description: `Commission for ${order.symbol} ${order.side} ${order.volume} lots`,
      actorId,
      correlationId: order.correlationId,
      currency: 'USD',
      lines: [
        { id: uuid(), ledgerAccountId: `cash_${order.accountId}`, debit: commission, credit: '0.00', currency: 'USD' },
        { id: uuid(), ledgerAccountId: `rev_comm_${order.tenantId}`, debit: '0.00', credit: commission, currency: 'USD' },
      ],
    });

    const position: Position = {
      id: `pos_${uuid()}`,
      tenantId: order.tenantId,
      accountId: order.accountId,
      instrumentId: order.instrumentId,
      symbol: order.symbol,
      side: order.side,
      volume: order.volume,
      openPrice: fillPrice,
      stopLoss: order.stopLoss,
      takeProfit: order.takeProfit,
      swapAccrued: '0.00',
      commissionPaid: commission,
      realizedPnl: '0.00',
      status: 'OPEN',
      openedAt: now,
    };
    this.positions.set(position.id, position);

    return { order, position, execution };
  }

  private rejectOrder(
    params: { tenantId: string; actorId: string; accountId: string; instrumentId: string; side: Side; orderType: OrderType; volume: string; idempotencyKey: string },
    correlationId: string,
    code: string,
    message: string,
    details?: Record<string, string>
  ): never {
    const now = new Date().toISOString();
    const inst = this.instruments.get(params.instrumentId);
    const orderId = `ord_${uuid()}`;
    const rejected: Order = {
      id: orderId,
      tenantId: params.tenantId,
      accountId: params.accountId,
      instrumentId: params.instrumentId,
      symbol: inst?.symbol ?? params.instrumentId,
      idempotencyKey: params.idempotencyKey,
      correlationId,
      side: params.side,
      orderType: params.orderType,
      volume: params.volume,
      filledVolume: '0',
      status: 'REJECTED',
      rejectionCode: code,
      rejectionReason: message,
      executionMode: 'DEMO',
      createdAt: now,
      updatedAt: now,
    };
    this.orders.set(orderId, rejected);
    this.recordOrderEvent(params.tenantId, orderId, 'PENDING_VALIDATION', 'REJECTED', params.actorId, correlationId, code);
    this.dealerExceptions.unshift({
      id: `exc_${uuid()}`,
      tenantId: params.tenantId,
      type: 'REJECT',
      orderId,
      message: `${code}: ${message}`,
      status: 'OPEN',
      createdAt: now,
    });
    const err = new Error(message) as Error & { code: string; details?: Record<string, string> };
    err.code = code;
    err.details = details;
    throw err;
  }

  cancelOrder(tenantId: string, actorId: string, orderId: string): Order {
    const order = this.orders.get(orderId);
    if (!order || order.tenantId !== tenantId) {
      throw new Error('ORDER_NOT_FOUND');
    }
    let next = assertOrderTransition(order.status, 'CANCEL_PENDING');
    next = assertOrderTransition(next, 'CANCELLED');
    order.status = next;
    order.updatedAt = new Date().toISOString();
    this.recordOrderEvent(tenantId, orderId, 'ACKNOWLEDGED', 'CANCELLED', actorId, order.correlationId);
    return order;
  }

  closePosition(tenantId: string, actorId: string, positionId: string, closeVolume?: string): { position: Position; realizedPnl: string } {
    const pos = this.positions.get(positionId);
    if (!pos || pos.tenantId !== tenantId || pos.status !== 'OPEN') {
      throw new Error('POSITION_NOT_FOUND');
    }
    const inst = this.instruments.get(pos.instrumentId)!;
    const quote = this.quotes.get(pos.instrumentId)!;
    const closePrice = pos.side === 'BUY' ? quote.bid : quote.ask;

    const totalVol = d(pos.volume);
    const volToClose = closeVolume ? d(closeVolume) : totalVol;
    if (volToClose.lte(0) || volToClose.gt(totalVol)) {
      throw new Error('INVALID_CLOSE_VOLUME');
    }

    const isPartial = volToClose.lt(totalVol);
    const volStr = volToClose.toFixed(inst.volumePrecision);
    const realizedPnl = calculateUnrealizedPnl(pos.side, pos.openPrice, quote.bid, quote.ask, volStr, inst.contractSize);

    if (isPartial) {
      pos.volume = totalVol.minus(volToClose).toFixed(inst.volumePrecision);
      pos.realizedPnl = d(pos.realizedPnl).plus(d(realizedPnl)).toFixed(2);
    } else {
      pos.status = 'CLOSED';
      pos.realizedPnl = d(pos.realizedPnl).plus(d(realizedPnl)).toFixed(2);
      pos.closedAt = new Date().toISOString();
    }

    const pnlDec = d(realizedPnl);
    if (!pnlDec.eq(0)) {
      const absPnl = pnlDec.abs().toFixed(2);
      const isProfit = pnlDec.gt(0);
      this.postJournal({
        tenantId,
        tradingAccountId: pos.accountId,
        idempotencyKey: `close_pnl_${pos.id}_${uuid()}`,
        sourceEvent: isPartial ? 'position.partially_closed' : 'position.closed',
        description: `Realized P&L on ${pos.symbol} (${pos.side} ${volStr} @ ${closePrice})`,
        actorId,
        correlationId: `corr_${uuid()}`,
        currency: 'USD',
        lines: isProfit
          ? [
              { id: uuid(), ledgerAccountId: `demo_pnl_pool_${tenantId}`, debit: absPnl, credit: '0.00', currency: 'USD' },
              { id: uuid(), ledgerAccountId: `cash_${pos.accountId}`, debit: '0.00', credit: absPnl, currency: 'USD' },
            ]
          : [
              { id: uuid(), ledgerAccountId: `cash_${pos.accountId}`, debit: absPnl, credit: '0.00', currency: 'USD' },
              { id: uuid(), ledgerAccountId: `demo_pnl_pool_${tenantId}`, debit: '0.00', credit: absPnl, currency: 'USD' },
            ],
      });
    }

    return { position: pos, realizedPnl };
  }

  closeAllPositions(tenantId: string, actorId: string, accountId?: string): Array<{ position: Position; realizedPnl: string }> {
    const results: Array<{ position: Position; realizedPnl: string }> = [];
    for (const pos of this.positions.values()) {
      if (pos.tenantId === tenantId && pos.status === 'OPEN' && (!accountId || pos.accountId === accountId)) {
        results.push(this.closePosition(tenantId, actorId, pos.id));
      }
    }
    return results;
  }

  previewOrder(params: {
    tenantId: string;
    accountId: string;
    instrumentId: string;
    side: Side;
    orderType: OrderType;
    volume: string;
    limitPrice?: string;
    stopPrice?: string;
  }) {
    const { tenantId, accountId, instrumentId, side, orderType, volume } = params;
    const acct = this.accounts.get(accountId);
    const inst = this.instruments.get(instrumentId);
    const quote = this.quotes.get(instrumentId);
    if (!acct || acct.tenantId !== tenantId || !inst || !quote) {
      return { valid: false, reason: 'INVALID_ACCOUNT_OR_INSTRUMENT' };
    }
    const volCheck = validateVolume(volume, inst.minVolume, inst.maxVolume, inst.volumeStep);
    if (!volCheck.valid) {
      return { valid: false, code: volCheck.code, reason: volCheck.message };
    }
    const refPrice =
      orderType === 'MARKET'
        ? side === 'BUY'
          ? quote.ask
          : quote.bid
        : params.limitPrice ?? params.stopPrice ?? (side === 'BUY' ? quote.ask : quote.bid);

    const summary = this.getAccountSummary(tenantId, accountId);
    const requiredMargin = calculateRequiredMargin(volume, inst.contractSize, refPrice, acct.leverage);
    const freeMarginAfter = d(summary.freeMargin).minus(d(requiredMargin)).toFixed(2);
    const brokerCfg = this.brokerConfigs.get(tenantId);
    const commPerLot = brokerCfg ? brokerCfg.commissionPerLot : '3.50';
    const estimatedCommission = d(volume).mul(d(commPerLot)).toFixed(2);
    const spreadCost = d(quote.ask).minus(d(quote.bid)).mul(d(volume)).mul(d(inst.contractSize)).toFixed(2);

    return {
      valid: d(requiredMargin).lte(d(summary.freeMargin)) && !quote.stale && !this.staleMarketMode,
      symbol: inst.symbol,
      referencePrice: refPrice,
      requiredMargin,
      freeMarginAfter,
      estimatedCommission,
      estimatedSpreadCost: spreadCost,
      leverage: acct.leverage,
      stale: quote.stale || this.staleMarketMode,
    };
  }

  modifyOrder(
    tenantId: string,
    actorId: string,
    orderId: string,
    updates: { limitPrice?: string; stopPrice?: string; stopLoss?: string; takeProfit?: string; volume?: string }
  ): Order {
    const order = this.orders.get(orderId);
    if (!order || order.tenantId !== tenantId) {
      throw new Error('ORDER_NOT_FOUND');
    }
    if (!['ACKNOWLEDGED', 'PARTIALLY_FILLED'].includes(order.status)) {
      throw new Error('ORDER_NOT_MODIFIABLE');
    }
    if (updates.limitPrice !== undefined) order.limitPrice = updates.limitPrice;
    if (updates.stopPrice !== undefined) order.stopPrice = updates.stopPrice;
    if (updates.stopLoss !== undefined) order.stopLoss = updates.stopLoss;
    if (updates.takeProfit !== undefined) order.takeProfit = updates.takeProfit;
    if (updates.volume !== undefined) order.volume = updates.volume;
    order.updatedAt = new Date().toISOString();
    this.recordAudit(tenantId, actorId, 'ORDER_MODIFIED', 'order', order.id);
    return order;
  }

  createSession(params: { userId: string; tenantId: string; deviceName: string; platform: string; ipAddress: string; role: Role; email: string }): { session: SessionRecord; refreshTokenId: string } {
    const now = new Date().toISOString();
    const sessionId = `sess_${uuid()}`;
    const refreshTokenId = `rt_${uuid()}`;
    const session: SessionRecord = {
      id: sessionId,
      userId: params.userId,
      tenantId: params.tenantId,
      deviceName: params.deviceName,
      platform: params.platform,
      ipAddress: params.ipAddress,
      refreshTokenId,
      createdAt: now,
      lastSeenAt: now,
    };
    this.sessions.set(sessionId, session);
    this.refreshTokens.set(refreshTokenId, {
      sessionId,
      userId: params.userId,
      tenantId: params.tenantId,
      role: params.role,
      email: params.email,
    });
    return { session, refreshTokenId };
  }

  revokeSession(userId: string, sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session || session.userId !== userId) return false;
    session.revokedAt = new Date().toISOString();
    this.refreshTokens.delete(session.refreshTokenId);
    return true;
  }

  registerPushToken(userId: string, tenantId: string, token: string, platform: 'ios' | 'android' | 'desktop' | 'web'): PushDeviceToken {
    const record: PushDeviceToken = {
      id: `push_${uuid()}`,
      userId,
      tenantId,
      token,
      platform,
      createdAt: new Date().toISOString(),
    };
    this.pushTokens.push(record);
    return record;
  }

  recordWsEvent(tenantId: string, type: string, data: unknown): WsEventEnvelope {
    this.wsSeq += 1;
    const env: WsEventEnvelope = {
      type,
      seq: this.wsSeq,
      ts: new Date().toISOString(),
      tenantId,
      data,
    };
    this.wsEvents.push(env);
    if (this.wsEvents.length > 1000) {
      this.wsEvents.shift();
    }
    return env;
  }

  getReconciliationSummary(tenantId: string) {
    const tenantOrders = Array.from(this.orders.values()).filter((o) => o.tenantId === tenantId);
    const tenantExecutions = this.executions.filter((e) => e.tenantId === tenantId);
    const tenantPositions = Array.from(this.positions.values()).filter((p) => p.tenantId === tenantId);
    const tenantJournals = this.journalEntries.filter((j) => j.tenantId === tenantId);

    let unbalancedJournals = 0;
    for (const j of tenantJournals) {
      try {
        validateBalancedJournal(j.lines);
      } catch {
        unbalancedJournals += 1;
      }
    }

    const totalCommission = tenantExecutions.reduce((acc, e) => acc.plus(d(e.commission)), d(0)).toFixed(2);
    const realizedPnlTotal = tenantPositions.reduce((acc, p) => acc.plus(d(p.realizedPnl)), d(0)).toFixed(2);

    return {
      tenantId,
      generatedAt: new Date().toISOString(),
      ordersCount: tenantOrders.length,
      filledOrdersCount: tenantOrders.filter((o) => o.status === 'FILLED').length,
      executionsCount: tenantExecutions.length,
      openPositionsCount: tenantPositions.filter((p) => p.status === 'OPEN').length,
      closedPositionsCount: tenantPositions.filter((p) => p.status === 'CLOSED').length,
      journalEntriesCount: tenantJournals.length,
      unbalancedJournals,
      totalCommission,
      realizedPnlTotal,
      status: unbalancedJournals === 0 ? 'MATCHED' : 'DISCREPANCY',
    };
  }

  tickMarketSimulator(): QuoteSnapshot[] {
    const now = new Date().toISOString();
    const updated: QuoteSnapshot[] = [];

    for (const [instId, quote] of this.quotes.entries()) {
      const inst = this.instruments.get(instId)!;
      const mid = d(quote.bid).plus(d(quote.ask)).div(2);
      const spread = d(quote.ask).minus(d(quote.bid));
      const stepFactor = (Math.random() - 0.495) * 0.0007;
      const newMid = mid.mul(d(1).plus(stepFactor));
      const newBid = newMid.minus(spread.div(2)).toFixed(inst.pricePrecision);
      const newAsk = newMid.plus(spread.div(2)).toFixed(inst.pricePrecision);

      const nextQuote: QuoteSnapshot = {
        ...quote,
        bid: newBid,
        ask: newAsk,
        sourceTimestamp: now,
        receiveTimestamp: now,
        sequence: quote.sequence + 1,
        stale: this.staleMarketMode,
      };
      this.quotes.set(instId, nextQuote);
      updated.push(nextQuote);

      // Update latest candle
      const candleList = this.candles.get(instId);
      if (candleList && candleList.length > 0) {
        const last = candleList[candleList.length - 1];
        const numMid = Number(newMid.toFixed(inst.pricePrecision));
        last.close = numMid;
        last.high = Math.max(last.high, numMid);
        last.low = Math.min(last.low, numMid);
        last.volume += Math.floor(Math.random() * 5);
      }

      if (!this.staleMarketMode) {
        this.processPendingTriggers(instId, nextQuote);
        this.processSlTp(instId, nextQuote);
      }
    }
    return updated;
  }

  private processPendingTriggers(instId: string, quote: QuoteSnapshot): void {
    for (const order of this.orders.values()) {
      if (order.instrumentId !== instId || order.status !== 'ACKNOWLEDGED') continue;
      if (order.orderType === 'LIMIT' && order.limitPrice) {
        const hit =
          (order.side === 'BUY' && d(quote.ask).lte(d(order.limitPrice))) ||
          (order.side === 'SELL' && d(quote.bid).gte(d(order.limitPrice)));
        if (hit) {
          this.fillOrder(order, order.side === 'BUY' ? quote.ask : quote.bid, 'simulator_trigger');
        }
      } else if (order.orderType === 'STOP' && order.stopPrice) {
        const hit =
          (order.side === 'BUY' && d(quote.ask).gte(d(order.stopPrice))) ||
          (order.side === 'SELL' && d(quote.bid).lte(d(order.stopPrice)));
        if (hit) {
          this.fillOrder(order, order.side === 'BUY' ? quote.ask : quote.bid, 'simulator_trigger');
        }
      }
    }
  }

  private processSlTp(instId: string, quote: QuoteSnapshot): void {
    for (const pos of this.positions.values()) {
      if (pos.instrumentId !== instId || pos.status !== 'OPEN') continue;
      const closePx = pos.side === 'BUY' ? d(quote.bid) : d(quote.ask);
      const hitSl =
        pos.stopLoss &&
        ((pos.side === 'BUY' && closePx.lte(d(pos.stopLoss))) ||
          (pos.side === 'SELL' && closePx.gte(d(pos.stopLoss))));
      const hitTp =
        pos.takeProfit &&
        ((pos.side === 'BUY' && closePx.gte(d(pos.takeProfit))) ||
          (pos.side === 'SELL' && closePx.lte(d(pos.takeProfit))));
      if (hitSl || hitTp) {
        this.closePosition(pos.tenantId, 'simulator_sl_tp', pos.id);
      }
    }
  }

  private recordOrderEvent(
    tenantId: string,
    orderId: string,
    fromStatus: Order['status'] | null,
    toStatus: Order['status'],
    actorId: string,
    correlationId: string,
    reasonCode?: string
  ): void {
    this.orderEvents.push({
      id: `oe_${uuid()}`,
      tenantId,
      orderId,
      fromStatus,
      toStatus,
      actorId,
      reasonCode,
      correlationId,
      occurredAt: new Date().toISOString(),
    });
  }

  recordAudit(tenantId: string, actorId: string, action: string, resourceType: string, resourceId: string, reason?: string): void {
    this.auditEvents.unshift({
      id: `aud_${uuid()}`,
      tenantId,
      actorId,
      action,
      resourceType,
      resourceId,
      reason,
      correlationId: `corr_${uuid()}`,
      metadata: {},
      occurredAt: new Date().toISOString(),
    });
  }
}
