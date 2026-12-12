use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum DomainError {
    #[error("Invalid order state transition from {from:?} to {to:?}")]
    InvalidTransition { from: OrderStatus, to: OrderStatus },
    #[error("Ledger journal entry is unbalanced: debits={debits}, credits={credits}")]
    UnbalancedJournal { debits: Decimal, credits: Decimal },
    #[error("Validation error ({code}): {message}")]
    Validation { code: String, message: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum OrderStatus {
    New,
    PendingValidation,
    Rejected,
    Approved,
    Routing,
    SentToSimulator,
    SentToLp,
    Acknowledged,
    PartiallyFilled,
    Filled,
    CancelPending,
    Cancelled,
    Expired,
}

impl OrderStatus {
    /// Enforces the exact state graph from Section 6 of the specification.
    pub fn can_transition_to(self, next: OrderStatus) -> bool {
        use OrderStatus::*;
        matches!(
            (self, next),
            (New, PendingValidation)
                | (PendingValidation, Rejected)
                | (PendingValidation, Approved)
                | (Approved, Routing)
                | (Approved, CancelPending)
                | (Routing, SentToSimulator)
                | (Routing, SentToLp)
                | (Routing, Rejected)
                | (Routing, CancelPending)
                | (SentToSimulator, Acknowledged)
                | (SentToSimulator, Rejected)
                | (SentToLp, Acknowledged)
                | (SentToLp, Rejected)
                | (Acknowledged, PartiallyFilled)
                | (Acknowledged, Filled)
                | (Acknowledged, Rejected)
                | (Acknowledged, CancelPending)
                | (Acknowledged, Expired)
                | (PartiallyFilled, PartiallyFilled)
                | (PartiallyFilled, Filled)
                | (PartiallyFilled, CancelPending)
                | (CancelPending, Cancelled)
        )
    }

    pub fn transition(self, next: OrderStatus) -> Result<OrderStatus, DomainError> {
        if self.can_transition_to(next) {
            Ok(next)
        } else {
            Err(DomainError::InvalidTransition { from: self, to: next })
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Side {
    Buy,
    Sell,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum OrderType {
    Market,
    Limit,
    Stop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PriceSourceType {
    Executable,
    Indicative,
    Reference,
    Historical,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteSnapshot {
    pub instrument_id: String,
    pub provider: String,
    pub source_type: PriceSourceType,
    pub bid: Decimal,
    pub ask: Decimal,
    pub source_timestamp: DateTime<Utc>,
    pub receive_timestamp: DateTime<Utc>,
    pub sequence: u64,
    pub stale: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstrumentSpec {
    pub id: String,
    pub symbol: String,
    pub contract_size: Decimal,
    pub tick_size: Decimal,
    pub min_volume: Decimal,
    pub max_volume: Decimal,
    pub volume_step: Decimal,
    pub margin_rate: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JournalLine {
    pub ledger_account_id: String,
    pub debit: Decimal,
    pub credit: Decimal,
    pub currency: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JournalEntry {
    pub id: String,
    pub tenant_id: String,
    pub idempotency_key: String,
    pub source_event: String,
    pub currency: String,
    pub lines: Vec<JournalLine>,
}

impl JournalEntry {
    pub fn validate_balanced(&self) -> Result<(), DomainError> {
        let debits: Decimal = self.lines.iter().map(|l| l.debit).sum();
        let credits: Decimal = self.lines.iter().map(|l| l.credit).sum();
        if debits != credits || debits <= Decimal::ZERO {
            return Err(DomainError::UnbalancedJournal { debits, credits });
        }
        Ok(())
    }
}

/// Decimal-safe required initial margin calculation.
pub fn calculate_required_margin(
    volume: Decimal,
    contract_size: Decimal,
    reference_price: Decimal,
    leverage: u32,
) -> Decimal {
    let lev = Decimal::from(leverage.max(1));
    ((volume * contract_size * reference_price) / lev).round_dp(2)
}

/// Decimal-safe unrealized P&L calculation.
pub fn calculate_unrealized_pnl(
    side: Side,
    open_price: Decimal,
    bid: Decimal,
    ask: Decimal,
    volume: Decimal,
    contract_size: Decimal,
) -> Decimal {
    let diff = match side {
        Side::Buy => bid - open_price,
        Side::Sell => open_price - ask,
    };
    (diff * volume * contract_size).round_dp(2)
}

/// Validates volume against min, max, and step using exact Decimal remainder.
pub fn validate_volume(volume: Decimal, spec: &InstrumentSpec) -> Result<(), DomainError> {
    if volume < spec.min_volume || volume > spec.max_volume {
        return Err(DomainError::Validation {
            code: "INVALID_VOLUME_RANGE".into(),
            message: format!(
                "Volume {} must be between {} and {}",
                volume, spec.min_volume, spec.max_volume
            ),
        });
    }
    let remainder = (volume - spec.min_volume) % spec.volume_step;
    if remainder != dec!(0) {
        return Err(DomainError::Validation {
            code: "INVALID_VOLUME_STEP".into(),
            message: format!("Volume {} does not align with step {}", volume, spec.volume_step),
        });
    }
    Ok(())
}
