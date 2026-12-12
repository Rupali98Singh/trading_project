use async_trait::async_trait;
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::domain::{OrderStatus, OrderType, Side};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Capabilities {
    pub adapter_id: String,
    pub supports_market_data: bool,
    pub supports_order_entry: bool,
    pub supports_cancel: bool,
    pub supports_drop_copy: bool,
    pub execution_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrderRequest {
    pub order_id: String,
    pub tenant_id: String,
    pub account_id: String,
    pub instrument_id: String,
    pub side: Side,
    pub order_type: OrderType,
    pub volume: Decimal,
    pub reference_price: Decimal,
    pub correlation_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubmitOrderResult {
    pub external_order_id: String,
    pub status: OrderStatus,
    pub fill_volume: Decimal,
    pub fill_price: Option<Decimal>,
    pub timestamp: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CancelRequest {
    pub order_id: String,
    pub external_order_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CancelResult {
    pub cancelled: bool,
    pub timestamp: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrderQuery {
    pub order_id: String,
    pub external_order_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectorHealth {
    pub adapter_id: String,
    pub status: String,
    pub latency_ms: u64,
    pub last_heartbeat: DateTime<Utc>,
}

#[async_trait]
pub trait ExecutionAdapter: Send + Sync {
    async fn capabilities(&self) -> Capabilities;
    async fn submit_order(&self, request: OrderRequest) -> Result<SubmitOrderResult, String>;
    async fn cancel_order(&self, request: CancelRequest) -> Result<CancelResult, String>;
    async fn query_order(&self, request: OrderQuery) -> Result<OrderStatus, String>;
    async fn health(&self) -> ConnectorHealth;
}

/// Deterministic Demo Simulator Adapter
pub struct SimulatorAdapter;

#[async_trait]
impl ExecutionAdapter for SimulatorAdapter {
    async fn capabilities(&self) -> Capabilities {
        Capabilities {
            adapter_id: "conn_sim_exec".into(),
            supports_market_data: true,
            supports_order_entry: true,
            supports_cancel: true,
            supports_drop_copy: false,
            execution_mode: "DEMO".into(),
        }
    }

    async fn submit_order(&self, request: OrderRequest) -> Result<SubmitOrderResult, String> {
        let status = match request.order_type {
            OrderType::Market => OrderStatus::Filled,
            OrderType::Limit | OrderType::Stop => OrderStatus::Acknowledged,
        };
        let fill_volume = if status == OrderStatus::Filled {
            request.volume
        } else {
            Decimal::ZERO
        };
        let fill_price = if status == OrderStatus::Filled {
            Some(request.reference_price)
        } else {
            None
        };
        Ok(SubmitOrderResult {
            external_order_id: format!("sim_{}", Uuid::new_v4()),
            status,
            fill_volume,
            fill_price,
            timestamp: Utc::now(),
        })
    }

    async fn cancel_order(&self, _request: CancelRequest) -> Result<CancelResult, String> {
        Ok(CancelResult {
            cancelled: true,
            timestamp: Utc::now(),
        })
    }

    async fn query_order(&self, _request: OrderQuery) -> Result<OrderStatus, String> {
        Ok(OrderStatus::Acknowledged)
    }

    async fn health(&self) -> ConnectorHealth {
        ConnectorHealth {
            adapter_id: "conn_sim_exec".into(),
            status: "HEALTHY".into(),
            latency_ms: 4,
            last_heartbeat: Utc::now(),
        }
    }
}

/// Mock Institutional LP Adapter (FIX/REST boundary stub for sandbox certification)
pub struct MockLpAdapter;

#[async_trait]
impl ExecutionAdapter for MockLpAdapter {
    async fn capabilities(&self) -> Capabilities {
        Capabilities {
            adapter_id: "conn_mock_lp".into(),
            supports_market_data: true,
            supports_order_entry: true,
            supports_cancel: true,
            supports_drop_copy: true,
            execution_mode: "DEMO".into(),
        }
    }

    async fn submit_order(&self, request: OrderRequest) -> Result<SubmitOrderResult, String> {
        Ok(SubmitOrderResult {
            external_order_id: format!("mocklp_{}", Uuid::new_v4()),
            status: OrderStatus::Filled,
            fill_volume: request.volume,
            fill_price: Some(request.reference_price),
            timestamp: Utc::now(),
        })
    }

    async fn cancel_order(&self, _request: CancelRequest) -> Result<CancelResult, String> {
        Ok(CancelResult {
            cancelled: true,
            timestamp: Utc::now(),
        })
    }

    async fn query_order(&self, _request: OrderQuery) -> Result<OrderStatus, String> {
        Ok(OrderStatus::Filled)
    }

    async fn health(&self) -> ConnectorHealth {
        ConnectorHealth {
            adapter_id: "conn_mock_lp".into(),
            status: "HEALTHY".into(),
            latency_ms: 18,
            last_heartbeat: Utc::now(),
        }
    }
}
