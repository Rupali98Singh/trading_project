use serde::Serialize;
use tauri::ipc::Channel;
use tokio::time::{interval, Duration};

#[derive(Clone, Serialize)]
pub struct BatchedQuoteTick {
    pub symbol: String,
    pub bid: String,
    pub ask: String,
    pub ts_ms: u64,
}

#[tauri::command]
fn get_runtime_info() -> serde_json::Value {
    serde_json::json!({
        "shell": "tauri-2",
        "execution_mode": "DEMO",
        "api_first": true
    })
}

/// Streams batched quotes from the Tauri Rust core to the UI every ~50ms via Tauri channels.
#[tauri::command]
async fn stream_quotes(on_batch: Channel<Vec<BatchedQuoteTick>>) -> Result<(), String> {
    let mut ticker = interval(Duration::from_millis(50));
    for step in 0..20u64 {
        ticker.tick().await;
        let batch = vec![BatchedQuoteTick {
            symbol: "EURUSD".into(),
            bid: format!("1.0844{}", step % 10),
            ask: format!("1.0845{}", step % 10),
            ts_ms: step * 50,
        }];
        if on_batch.send(batch).is_err() {
            break;
        }
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_runtime_info, stream_quotes])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
