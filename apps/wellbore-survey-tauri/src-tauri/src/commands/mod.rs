use tauri::{AppHandle, Emitter, State};

use crate::{wits, AppState};

#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|e| format!("read_file_error: {}", e))
}

#[tauri::command]
pub async fn start_wits_client(
    app: AppHandle,
    state: State<'_, AppState>,
    host: String,
    port: u16,
) -> Result<(), String> {
    let mut guard = state
        .stop_signal
        .lock()
        .map_err(|_| "state_lock_error".to_string())?;
    if guard.is_some() {
        return Ok(());
    }
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    *guard = Some(tx);
    drop(guard);

    tokio::spawn(async move {
        let _ = app.emit("wits-status", serde_json::json!({ "connected": false }));
        wits::run_client(app.clone(), host, port, rx).await;
    });
    Ok(())
}

#[tauri::command]
pub async fn stop_wits_client(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state
        .stop_signal
        .lock()
        .map_err(|_| "state_lock_error".to_string())?;
    if let Some(tx) = guard.take() {
        let _ = tx.send(());
    }
    let _ = app.emit("wits-status", serde_json::json!({ "connected": false }));
    Ok(())
}
