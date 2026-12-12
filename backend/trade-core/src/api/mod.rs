use std::sync::Arc;

use axum::{
    extract::State,
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use tower_http::cors::CorsLayer;

use crate::domain::{OrderType, Side};
use crate::engines::TradeCoreState;

#[derive(Deserialize)]
pub struct CreateOrderPayload {
    pub tenant_id: String,
    pub account_id: String,
    pub instrument_id: String,
    pub side: Side,
    pub order_type: OrderType,
    pub volume: Decimal,
    pub idempotency_key: String,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    service: &'static str,
    execution_mode: &'static str,
}

pub fn build_router(state: Arc<TradeCoreState>) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/internal/orders", post(create_order_handler))
        .layer(CorsLayer::permissive())
        .with_state(state)
}

async fn health_handler() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "healthy",
        service: "traide-core",
        execution_mode: "DEMO",
    })
}

async fn create_order_handler(
    State(state): State<Arc<TradeCoreState>>,
    Json(payload): Json<CreateOrderPayload>,
) -> impl IntoResponse {
    match state
        .submit_demo_order(
            &payload.tenant_id,
            &payload.account_id,
            &payload.instrument_id,
            payload.side,
            payload.order_type,
            payload.volume,
            &payload.idempotency_key,
        )
        .await
    {
        Ok(order) => (StatusCode::CREATED, Json(serde_json::to_value(order).unwrap())),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "error": {
                    "code": "ORDER_REJECTED",
                    "message": err.to_string(),
                }
            })),
        ),
    }
}
