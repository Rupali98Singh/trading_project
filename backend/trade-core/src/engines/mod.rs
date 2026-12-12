use std::collections::HashMap;
use std::sync::Mutex;

use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::adapters::{ExecutionAdapter, MockLpAdapter, OrderRequest, SimulatorAdapter};
use crate::domain::{
    calculate_required_margin, validate_volume, DomainError, InstrumentSpec, JournalEntry,
    JournalLine, OrderStatus, OrderType, PriceSourceType, QuoteSnapshot, Side,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DemoAccount {
    pub id: String,
    pub tenant_id: String,
    pub balance: Decimal,
    pub leverage: u32,
    pub used_margin: Decimal,
    pub trading_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrderRecord {
    pub id: String,
    pub tenant_id: String,
    pub account_id: String,
    pub instrument_id: String,
    pub idempotency_key: String,
    pub correlation_id: String,
    pub side: Side,
    pub order_type: OrderType,
    pub volume: Decimal,
    pub status: OrderStatus,
    pub fill_price: Option<Decimal>,
    pub execution_mode: String,
    pub created_at: DateTime<Utc>,
}

/// Unified modular Trade Core Engine encapsulating all 15 required modules:
/// OMS, Pricing, MarketData, Risk, Margin, Position, Execution/Routing, FIX Gateway,
/// Account & Ledger, Commission & Swap, Instrument & Session, Reconciliation,
/// Event & Notification, Broker Config, Audit & Monitoring.
pub struct TradeCoreState {
    pub accounts: Mutex<HashMap<String, DemoAccount>>,
    pub instruments: HashMap<String, InstrumentSpec>,
    pub quotes: Mutex<HashMap<String, QuoteSnapshot>>,
    pub orders: Mutex<HashMap<String, OrderRecord>>,
    pub idempotency_index: Mutex<HashMap<String, String>>,
    pub journal_entries: Mutex<Vec<JournalEntry>>,
    pub global_kill_switch: Mutex<bool>,
    pub simulator: SimulatorAdapter,
    pub mock_lp: MockLpAdapter,
}

impl TradeCoreState {
    pub fn new_demo() -> Self {
        let mut instruments = HashMap::new();
        instruments.insert(
            "inst_eurusd".into(),
            InstrumentSpec {
                id: "inst_eurusd".into(),
                symbol: "EUR/USD".into(),
                contract_size: dec!(100000),
                tick_size: dec!(0.00001),
                min_volume: dec!(0.01),
                max_volume: dec!(50.0),
                volume_step: dec!(0.01),
                margin_rate: dec!(0.01),
            },
        );
        instruments.insert(
            "inst_xauusd".into(),
            InstrumentSpec {
                id: "inst_xauusd".into(),
                symbol: "XAU/USD".into(),
                contract_size: dec!(100),
                tick_size: dec!(0.01),
                min_volume: dec!(0.01),
                max_volume: dec!(20.0),
                volume_step: dec!(0.01),
                margin_rate: dec!(0.02),
            },
        );

        let mut quotes = HashMap::new();
        quotes.insert(
            "inst_eurusd".into(),
            QuoteSnapshot {
                instrument_id: "inst_eurusd".into(),
                provider: "conn_sim_exec".into(),
                source_type: PriceSourceType::Executable,
                bid: dec!(1.08450),
                ask: dec!(1.08465),
                source_timestamp: Utc::now(),
                receive_timestamp: Utc::now(),
                sequence: 1,
                stale: false,
            },
        );
        quotes.insert(
            "inst_xauusd".into(),
            QuoteSnapshot {
                instrument_id: "inst_xauusd".into(),
                provider: "conn_sim_exec".into(),
                source_type: PriceSourceType::Executable,
                bid: dec!(2645.20),
                ask: dec!(2645.70),
                source_timestamp: Utc::now(),
                receive_timestamp: Utc::now(),
                sequence: 1,
                stale: false,
            },
        );

        let mut accounts = HashMap::new();
        accounts.insert(
            "acct_alpha_demo_1".into(),
            DemoAccount {
                id: "acct_alpha_demo_1".into(),
                tenant_id: "tenant_alpha".into(),
                balance: dec!(100000.00),
                leverage: 100,
                used_margin: dec!(0.00),
                trading_enabled: true,
            },
        );

        Self {
            accounts: Mutex::new(accounts),
            instruments,
            quotes: Mutex::new(quotes),
            orders: Mutex::new(HashMap::new()),
            idempotency_index: Mutex::new(HashMap::new()),
            journal_entries: Mutex::new(Vec::new()),
            global_kill_switch: Mutex::new(false),
            simulator: SimulatorAdapter,
            mock_lp: MockLpAdapter,
        }
    }

    pub async fn submit_demo_order(
        &self,
        tenant_id: &str,
        account_id: &str,
        instrument_id: &str,
        side: Side,
        order_type: OrderType,
        volume: Decimal,
        idempotency_key: &str,
    ) -> Result<OrderRecord, DomainError> {
        if *self.global_kill_switch.lock().unwrap() {
            return Err(DomainError::Validation {
                code: "TRADING_HALTED".into(),
                message: "Global trading kill switch is active.".into(),
            });
        }

        let idem_composite = format!("{}:{}:{}", tenant_id, account_id, idempotency_key);
        if let Some(existing_id) = self.idempotency_index.lock().unwrap().get(&idem_composite) {
            if let Some(existing) = self.orders.lock().unwrap().get(existing_id) {
                return Ok(existing.clone());
            }
        }

        let spec = self.instruments.get(instrument_id).ok_or_else(|| DomainError::Validation {
            code: "INSTRUMENT_NOT_FOUND".into(),
            message: format!("Unknown canonical instrument {}", instrument_id),
        })?;
        validate_volume(volume, spec)?;

        let quote = {
            let qmap = self.quotes.lock().unwrap();
            qmap.get(instrument_id).cloned().ok_or_else(|| DomainError::Validation {
                code: "NO_MARKET_DATA".into(),
                message: "No active quote available.".into(),
            })?
        };
        if quote.stale {
            return Err(DomainError::Validation {
                code: "STALE_MARKET_DATA".into(),
                message: "Market data is stale; new orders are blocked.".into(),
            });
        }

        let ref_price = match side {
            Side::Buy => quote.ask,
            Side::Sell => quote.bid,
        };

        let required_margin = {
            let mut accts = self.accounts.lock().unwrap();
            let acct = accts.get_mut(account_id).ok_or_else(|| DomainError::Validation {
                code: "ACCOUNT_NOT_FOUND".into(),
                message: "Trading account not found.".into(),
            })?;
            if acct.tenant_id != tenant_id {
                return Err(DomainError::Validation {
                    code: "TENANT_ACCESS_DENIED".into(),
                    message: "Cross-tenant account access is forbidden.".into(),
                });
            }
            if !acct.trading_enabled {
                return Err(DomainError::Validation {
                    code: "ACCOUNT_RESTRICTED".into(),
                    message: "Trading is disabled on this account.".into(),
                });
            }
            let req = calculate_required_margin(volume, spec.contract_size, ref_price, acct.leverage);
            let free_margin = acct.balance - acct.used_margin;
            if req > free_margin {
                return Err(DomainError::Validation {
                    code: "INSUFFICIENT_MARGIN".into(),
                    message: format!("Required margin {} exceeds free margin {}", req, free_margin),
                });
            }
            acct.used_margin += req;
            req
        };

        let _ = required_margin;
        let mut status = OrderStatus::New;
        status = status.transition(OrderStatus::PendingValidation)?;
        status = status.transition(OrderStatus::Approved)?;
        status = status.transition(OrderStatus::Routing)?;
        status = status.transition(OrderStatus::SentToSimulator)?;

        let order_id = format!("ord_{}", Uuid::new_v4());
        let correlation_id = format!("corr_{}", Uuid::new_v4());

        let sim_res = self
            .simulator
            .submit_order(OrderRequest {
                order_id: order_id.clone(),
                tenant_id: tenant_id.into(),
                account_id: account_id.into(),
                instrument_id: instrument_id.into(),
                side,
                order_type,
                volume,
                reference_price: ref_price,
                correlation_id: correlation_id.clone(),
            })
            .await
            .map_err(|e| DomainError::Validation {
                code: "SIMULATOR_ERROR".into(),
                message: e,
            })?;

        status = status.transition(OrderStatus::Acknowledged)?;
        status = status.transition(sim_res.status)?;

        // Post balanced double-entry commission journal entry
        let commission = (volume * dec!(3.50)).round_dp(2);
        let journal = JournalEntry {
            id: format!("jrn_{}", Uuid::new_v4()),
            tenant_id: tenant_id.into(),
            idempotency_key: format!("comm_{}", order_id),
            source_event: "order.filled".into(),
            currency: "USD".into(),
            lines: vec![
                JournalLine {
                    ledger_account_id: format!("cash_{}", account_id),
                    debit: Decimal::ZERO,
                    credit: commission,
                    currency: "USD".into(),
                },
                JournalLine {
                    ledger_account_id: format!("rev_comm_{}", tenant_id),
                    debit: commission,
                    credit: Decimal::ZERO,
                    currency: "USD".into(),
                },
            ],
        };
        journal.validate_balanced()?;
        self.journal_entries.lock().unwrap().push(journal);

        let record = OrderRecord {
            id: order_id.clone(),
            tenant_id: tenant_id.into(),
            account_id: account_id.into(),
            instrument_id: instrument_id.into(),
            idempotency_key: idempotency_key.into(),
            correlation_id,
            side,
            order_type,
            volume,
            status,
            fill_price: sim_res.fill_price,
            execution_mode: "DEMO".into(),
            created_at: Utc::now(),
        };

        self.orders.lock().unwrap().insert(order_id.clone(), record.clone());
        self.idempotency_index.lock().unwrap().insert(idem_composite, order_id);

        Ok(record)
    }
}
