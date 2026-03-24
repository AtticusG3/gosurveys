#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod wits;

use std::sync::Mutex;

#[derive(Default)]
struct AppState {
    stop_signal: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::read_text_file,
            commands::start_wits_client,
            commands::stop_wits_client
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
