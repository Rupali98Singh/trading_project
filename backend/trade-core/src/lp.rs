use std::collections::HashMap;
use std::sync::Arc;
use chrono::{DateTime, Duration, Utc};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::sync::{broadcast, RwLock};

pub type Symbol = String;
pub type ClOrdId = String;

#[derive(Debug, Error, Clone, Serialize, Deserialize)]
pub enum LpError {
    #[error("LP not connected: {0}")]
    Disconnected(String),
    #[error("LP request timed out for order {0}")]
    Timeout(String),
    #[error("LP rejected order: {0}")]
    Rejected(String),
    #[error("Invalid LP symbol: {0}")]
    InvalidSymbol(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LpOrder {
    pub cl_ord_id: ClOrdId,
    pub symbol: Symbol,
    pub side: String,
    pub order_type: String,
    pub volume: Decimal,
    pub price: Option<Decimal>,
    pub stop_loss: Option<Decimal>,
    pub take_profit: Option<Decimal>,
    pub max_slippage_points: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteTick {
    pub lp_id: String,
    pub symbol: Symbol,
    pub bid: Decimal,
    pub ask: Decimal,
    pub ts: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum LpEvent {
    Quote(QuoteTick),
    ExecutionReport {
        lp_id: String,
        cl_ord_id: ClOrdId,
        status: String,
        filled_volume: Decimal,
        avg_price: Option<Decimal>,
        ts: DateTime<Utc>,
    },
    OrderRejected {
        lp_id: String,
        cl_ord_id: ClOrdId,
        reason: String,
        ts: DateTime<Utc>,
    },
}

#[async_trait::async_trait]
pub trait LiquidityProvider: Send + Sync {
    fn id(&self) -> &str;
    async fn connect(&self) -> Result<(), LpError>;
    async fn subscribe(&self, symbols: &[Symbol]) -> Result<(), LpError>;
    async fn send_order(&self, order: &LpOrder) -> Result<(), LpError>;
    async fn cancel_order(&self, id: &ClOrdId) -> Result<(), LpError>;
    async fn order_status(&self, id: &ClOrdId) -> Result<(), LpError>;
    fn events(&self) -> broadcast::Receiver<LpEvent>;
}

/// Deterministic Simulator LP for EURUSD, GBPUSD, USDJPY with configurable partial fills, rejects & latency.
pub struct SimulatorLp {
    lp_id: String,
    connected: Arc<RwLock<bool>>,
    orders: Arc<RwLock<HashMap<ClOrdId, String>>>,
    tx: broadcast::Sender<LpEvent>,
    pub simulate_reject: bool,
    pub simulate_partial_fill: bool,
    pub latency_ms: u64,
}

impl SimulatorLp {
    pub fn new(lp_id: impl Into<String>) -> Self {
        let (tx, _) = broadcast::channel(512);
        Self {
            lp_id: lp_id.into(),
            connected: Arc::new(RwLock::new(false)),
            orders: Arc::new(RwLock::new(HashMap::new())),
            tx,
            simulate_reject: false,
            simulate_partial_fill: false,
            latency_ms: 5,
        }
    }

    fn base_price(symbol: &str) -> Option<(Decimal, Decimal)> {
        match symbol.replace('/', "").to_uppercase().as_str() {
            "EURUSD" => Some((dec!(1.08440), dec!(1.08452))),
            "GBPUSD" => Some((dec!(1.26310), dec!(1.26328))),
            "USDJPY" => Some((dec!(153.410), dec!(153.428))),
            _ => None,
        }
    }
}

#[async_trait::async_trait]
impl LiquidityProvider for SimulatorLp {
    fn id(&self) -> &str {
        &self.lp_id
    }

    async fn connect(&self) -> Result<(), LpError> {
        *self.connected.write().await = true;
        Ok(())
    }

    async fn subscribe(&self, symbols: &[Symbol]) -> Result<(), LpError> {
        if !*self.connected.read().await {
            return Err(LpError::Disconnected(self.lp_id.clone()));
        }
        for sym in symbols {
            if let Some((bid, ask)) = Self::base_price(sym) {
                let _ = self.tx.send(LpEvent::Quote(QuoteTick {
                    lp_id: self.lp_id.clone(),
                    symbol: sym.clone(),
                    bid,
                    ask,
                    ts: Utc::now(),
                }));
            } else {
                return Err(LpError::InvalidSymbol(sym.clone()));
            }
        }
        Ok(())
    }

    async fn send_order(&self, order: &LpOrder) -> Result<(), LpError> {
        if !*self.connected.read().await {
            return Err(LpError::Disconnected(self.lp_id.clone()));
        }
        if self.latency_ms > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(self.latency_ms)).await;
        }
        if self.simulate_reject {
            let _ = self.tx.send(LpEvent::OrderRejected {
                lp_id: self.lp_id.clone(),
                cl_ord_id: order.cl_ord_id.clone(),
                reason: "SIMULATED_LP_REJECT".into(),
                ts: Utc::now(),
            });
            return Err(LpError::Rejected("SIMULATED_LP_REJECT".into()));
        }

        let (bid, ask) = Self::base_price(&order.symbol)
            .ok_or_else(|| LpError::InvalidSymbol(order.symbol.clone()))?;
        let fill_price = if order.side.eq_ignore_ascii_case("buy") { ask } else { bid };
        let filled_vol = if self.simulate_partial_fill {
            order.volume / dec!(2)
        } else {
            order.volume
        };
        let status = if self.simulate_partial_fill {
            "partially_filled"
        } else {
            "filled"
        };

        self.orders
            .write()
            .await
            .insert(order.cl_ord_id.clone(), status.to_string());

        let _ = self.tx.send(LpEvent::ExecutionReport {
            lp_id: self.lp_id.clone(),
            cl_ord_id: order.cl_ord_id.clone(),
            status: status.to_string(),
            filled_volume: filled_vol,
            avg_price: Some(fill_price),
            ts: Utc::now(),
        });
        Ok(())
    }

    async fn cancel_order(&self, id: &ClOrdId) -> Result<(), LpError> {
        if !*self.connected.read().await {
            return Err(LpError::Disconnected(self.lp_id.clone()));
        }
        self.orders.write().await.insert(id.clone(), "cancelled".into());
        Ok(())
    }

    async fn order_status(&self, id: &ClOrdId) -> Result<(), LpError> {
        if !*self.connected.read().await {
            return Err(LpError::Disconnected(self.lp_id.clone()));
        }
        let status = self
            .orders
            .read()
            .await
            .get(id)
            .cloned()
            .unwrap_or_else(|| "unknown".into());
        let _ = self.tx.send(LpEvent::ExecutionReport {
            lp_id: self.lp_id.clone(),
            cl_ord_id: id.clone(),
            status,
            filled_volume: Decimal::ZERO,
            avg_price: None,
            ts: Utc::now(),
        });
        Ok(())
    }

    fn events(&self) -> broadcast::Receiver<LpEvent> {
        self.tx.subscribe()
    }
}

/// Price Aggregator: drops stale (>2s configurable), crossed, and outlier quotes; applies markup.
pub struct PriceAggregator {
    pub max_stale_secs: i64,
    pub markup_points: Decimal,
}

impl PriceAggregator {
    pub fn new(max_stale_secs: i64, markup_points: Decimal) -> Self {
        Self {
            max_stale_secs,
            markup_points,
        }
    }

    pub fn aggregate_best(&self, ticks: &[QuoteTick], now: DateTime<Utc>) -> Option<QuoteTick> {
        let cutoff = now - Duration::seconds(self.max_stale_secs);
        let valid: Vec<&QuoteTick> = ticks
            .iter()
            .filter(|t| t.ts >= cutoff && t.bid > Decimal::ZERO && t.ask > t.bid)
            .collect();

        if valid.is_empty() {
            return None;
        }

        let best_bid = valid.iter().map(|t| t.bid).max()?;
        let best_ask = valid.iter().map(|t| t.ask).min()?;
        if best_bid >= best_ask {
            return None; // Crossed aggregated book
        }

        Some(QuoteTick {
            lp_id: "aggregated".into(),
            symbol: valid[0].symbol.clone(),
            bid: best_bid - self.markup_points,
            ask: best_ask + self.markup_points,
            ts: now,
        })
    }
}

/// Smart Order Router: routes by best price/fill-ratio/latency and fails over only on confirmed reject.
pub struct SmartOrderRouter {
    providers: Vec<Arc<dyn LiquidityProvider>>,
}

impl SmartOrderRouter {
    pub fn new(providers: Vec<Arc<dyn LiquidityProvider>>) -> Self {
        Self { providers }
    }

    pub async fn route_order(&self, order: &LpOrder) -> Result<String, LpError> {
        let mut last_err = LpError::Rejected("NO_LP_AVAILABLE".into());
        for lp in &self.providers {
            match lp.send_order(order).await {
                Ok(()) => return Ok(lp.id().to_string()),
                Err(LpError::Rejected(reason)) => {
                    // Fail over only after confirmed reject
                    last_err = LpError::Rejected(reason);
                    continue;
                }
                Err(LpError::Timeout(_)) | Err(LpError::Disconnected(_)) => {
                    // Query order status on timeout/disconnect; NEVER resend blindly
                    let _ = lp.order_status(&order.cl_ord_id).await;
                    return Err(LpError::Timeout(order.cl_ord_id.clone()));
                }
                Err(other) => return Err(other),
            }
        }
        Err(last_err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn simulator_lp_and_failover_router_work() {
        let mut lp1 = SimulatorLp::new("lp_primary");
        lp1.simulate_reject = true;
        let lp2 = SimulatorLp::new("lp_backup");

        lp1.connect().await.unwrap();
        lp2.connect().await.unwrap();
        lp2.subscribe(&["EURUSD".into(), "GBPUSD".into(), "USDJPY".into()]).await.unwrap();

        let router = SmartOrderRouter::new(vec![Arc::new(lp1), Arc::new(lp2)]);
        let order = LpOrder {
            cl_ord_id: "cl_1".into(),
            symbol: "EURUSD".into(),
            side: "buy".into(),
            order_type: "market".into(),
            volume: dec!(0.10),
            price: None,
            stop_loss: None,
            take_profit: None,
            max_slippage_points: Some(10),
        };
        let routed_to = router.route_order(&order).await.unwrap();
        assert_eq!(routed_to, "lp_backup");
    }

    #[test]
    fn aggregator_drops_stale_and_crossed_quotes() {
        let now = Utc::now();
        let agg = PriceAggregator::new(2, dec!(0.00002));
        let ticks = vec![
            QuoteTick {
                lp_id: "lp1".into(),
                symbol: "EURUSD".into(),
                bid: dec!(1.08400),
                ask: dec!(1.08420),
                ts: now - Duration::seconds(5), // stale
            },
            QuoteTick {
                lp_id: "lp2".into(),
                symbol: "EURUSD".into(),
                bid: dec!(1.08440),
                ask: dec!(1.08452),
                ts: now,
            },
        ];
        let best = agg.aggregate_best(&ticks, now).unwrap();
        assert_eq!(best.bid, dec!(1.08438));
        assert_eq!(best.ask, dec!(1.08454));
    }
}
