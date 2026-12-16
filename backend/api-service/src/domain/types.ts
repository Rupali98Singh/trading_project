export type Role =
  | 'TRADER'
  | 'BROKER_ADMIN'
  | 'DEALER'
  | 'RISK_MANAGER'
  | 'PARTNER'
  | 'SUPER_ADMIN'
  | 'AUDITOR';

export type OrderStatus =
  | 'NEW'
  | 'PENDING_VALIDATION'
  | 'REJECTED'
  | 'APPROVED'
  | 'ROUTING'
  | 'SENT_TO_SIMULATOR'
  | 'SENT_TO_LP'
  | 'ACKNOWLEDGED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCEL_PENDING'
  | 'CANCELLED'
  | 'EXPIRED';

export type Side = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT' | 'STOP' | 'STOP_LIMIT';
export type TimeInForce = 'GTC' | 'IOC' | 'FOK' | 'DAY';
export type PriceSourceType = 'EXECUTABLE' | 'INDICATIVE' | 'REFERENCE' | 'HISTORICAL';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  planId: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'READ_ONLY' | 'PROVISIONING';
  operatingModel: 'SHARED_SAAS' | 'DEDICATED';
  tradingEnabled: boolean;
  createdAt: string;
}

export interface BrokerConfig {
  tenantId: string;
  brandName: string;
  primaryColor: string;
  baseCurrency: string;
  locale: string;
  defaultLeverage: number;
  executionModel: 'SIMULATED' | 'A_BOOK' | 'B_BOOK' | 'HYBRID';
  bBookApproved: boolean;
  commissionPerLot: string;
  markupBps: string;
  marginCallPct: string;
  stopOutPct: string;
  version: number;
  updatedAt: string;
}

export interface User {
  id: string;
  tenantId: string;
  email: string;
  passwordHash: string;
  fullName: string;
  role: Role;
  status: 'ACTIVE' | 'LOCKED' | 'DISABLED';
  mfaEnabled: boolean;
  referralCode?: string;
  partnerId?: string;
  createdAt: string;
}

export interface TradingAccount {
  id: string;
  tenantId: string;
  userId: string;
  accountNumber: string;
  currency: string;
  executionMode: 'DEMO';
  leverage: number;
  status: 'ACTIVE' | 'RESTRICTED' | 'READ_ONLY' | 'CLOSED';
  partnerId?: string;
  createdAt: string;
}

export interface Instrument {
  id: string;
  symbol: string;
  displayName: string;
  assetClass: 'FOREX' | 'METALS' | 'INDICES' | 'COMMODITIES' | 'CFD';
  baseCurrency: string;
  quoteCurrency: string;
  contractSize: string;
  tickSize: string;
  tickValue: string;
  pricePrecision: number;
  volumePrecision: number;
  minVolume: string;
  maxVolume: string;
  volumeStep: string;
  marginRate: string;
  swapLong: string;
  swapShort: string;
  approvalStatus: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'ARCHIVED';
  version: number;
}

export interface BrokerInstrumentOverride {
  tenantId: string;
  instrumentId: string;
  brokerAlias: string;
  enabled: boolean;
  markupPips: string;
}

export interface QuoteSnapshot {
  instrumentId: string;
  symbol: string;
  provider: string;
  sourceType: PriceSourceType;
  bid: string;
  ask: string;
  changePct: string;
  sourceTimestamp: string;
  receiveTimestamp: string;
  sequence: number;
  stale: boolean;
}

export interface Order {
  id: string;
  tenantId: string;
  accountId: string;
  instrumentId: string;
  symbol: string;
  idempotencyKey: string;
  correlationId: string;
  side: Side;
  orderType: OrderType;
  volume: string;
  filledVolume: string;
  limitPrice?: string;
  stopPrice?: string;
  stopLoss?: string;
  takeProfit?: string;
  timeInForce?: TimeInForce;
  maxSlippagePoints?: number;
  avgFillPrice?: string;
  status: OrderStatus;
  rejectionCode?: string;
  rejectionReason?: string;
  executionMode: 'DEMO';
  createdAt: string;
  updatedAt: string;
}

export interface OrderEvent {
  id: string;
  tenantId: string;
  orderId: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actorId: string;
  reasonCode?: string;
  correlationId: string;
  occurredAt: string;
}

export interface Execution {
  id: string;
  tenantId: string;
  orderId: string;
  accountId: string;
  instrumentId: string;
  symbol: string;
  side: Side;
  fillVolume: string;
  fillPrice: string;
  commission: string;
  sourceAdapter: string;
  externalExecId: string;
  executedAt: string;
}

export interface Position {
  id: string;
  tenantId: string;
  accountId: string;
  instrumentId: string;
  symbol: string;
  side: Side;
  volume: string;
  openPrice: string;
  stopLoss?: string;
  takeProfit?: string;
  swapAccrued: string;
  commissionPaid: string;
  realizedPnl: string;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;
  closedAt?: string;
}

export interface JournalLine {
  id: string;
  ledgerAccountId: string;
  debit: string;
  credit: string;
  currency: string;
}

export interface JournalEntry {
  id: string;
  tenantId: string;
  tradingAccountId?: string;
  idempotencyKey: string;
  sourceEvent: string;
  description: string;
  actorId: string;
  correlationId: string;
  currency: string;
  lines: JournalLine[];
  postedAt: string;
}

export interface RiskProfile {
  id: string;
  tenantId: string;
  name: string;
  maxOrderVolume: string;
  maxNetExposureUsd: string;
  maxOpenPositions: number;
  staleQuoteMaxMs: number;
  killSwitchActive: boolean;
  updatedAt: string;
}

export interface ConnectorRecord {
  id: string;
  name: string;
  category: string;
  environment: 'SANDBOX' | 'UAT' | 'PRODUCTION';
  status: 'HEALTHY' | 'DEGRADED' | 'DISCONNECTED' | 'DISABLED';
  capabilities: string[];
  credentialsRef: string;
  latencyMs: number;
  lastHeartbeat: string;
}

export interface DealerException {
  id: string;
  tenantId: string;
  type: 'REJECT' | 'STALE_PRICE' | 'RECONCILIATION_MISMATCH' | 'UNCERTAIN_OUTCOME';
  orderId?: string;
  message: string;
  status: 'OPEN' | 'RESOLVED';
  resolutionReason?: string;
  resolvedBy?: string;
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  tenantId: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  reason?: string;
  correlationId: string;
  metadata: Record<string, unknown>;
  occurredAt: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tenantId: string;
  deviceName: string;
  platform: string;
  ipAddress: string;
  refreshTokenId: string;
  createdAt: string;
  lastSeenAt: string;
  revokedAt?: string;
}

export interface PushDeviceToken {
  id: string;
  userId: string;
  tenantId: string;
  token: string;
  platform: 'ios' | 'android' | 'desktop' | 'web';
  createdAt: string;
}

export interface WsEventEnvelope {
  type: string;
  seq: number;
  ts: string;
  tenantId: string;
  data: unknown;
}
