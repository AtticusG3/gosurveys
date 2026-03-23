use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    net::TcpStream,
    sync::oneshot,
    time::{sleep, Duration},
};

#[derive(Serialize, Clone)]
struct WitsRecord {
    #[serde(rename = "recordId")]
    record_id: String,
    value: String,
}

#[derive(Serialize, Clone)]
struct WitsFrameEvent {
    records: Vec<WitsRecord>,
}

fn parse_line(line: &str) -> Option<WitsRecord> {
    let trimmed = line.trim_matches(&['\r', '\n'][..]).trim();
    if trimmed.is_empty() || trimmed == "&&" || trimmed == "!!" || trimmed.len() < 5 {
        return None;
    }
    Some(WitsRecord {
        record_id: trimmed[0..4].to_string(),
        value: trimmed[4..].to_string(),
    })
}

pub async fn run_client(app: AppHandle, host: String, port: u16, mut stop: oneshot::Receiver<()>) {
    loop {
        let addr = format!("{}:{}", host, port);
        let connect = tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(&addr)).await;
        let stream = match connect {
            Ok(Ok(s)) => s,
            Ok(Err(e)) => {
                let _ = app.emit("wits-log", format!("connect_error {}", e));
                if stop.try_recv().is_ok() {
                    return;
                }
                sleep(Duration::from_secs(2)).await;
                continue;
            }
            Err(_) => {
                let _ = app.emit("wits-log", "connect_timeout");
                if stop.try_recv().is_ok() {
                    return;
                }
                sleep(Duration::from_secs(2)).await;
                continue;
            }
        };

        let _ = app.emit("wits-status", serde_json::json!({ "connected": true }));
        let mut reader = BufReader::new(stream);
        let mut line = String::new();
        let mut frame: Vec<WitsRecord> = Vec::new();

        loop {
            tokio::select! {
                _ = &mut stop => {
                    let _ = app.emit("wits-status", serde_json::json!({ "connected": false }));
                    return;
                }
                read = reader.read_line(&mut line) => {
                    match read {
                        Ok(0) => {
                            let _ = app.emit("wits-status", serde_json::json!({ "connected": false }));
                            break;
                        }
                        Ok(_) => {
                            let current = line.clone();
                            let trimmed = current.trim_matches(&['\r', '\n'][..]).trim().to_string();
                            if trimmed == "&&" {
                                frame.clear();
                            } else if trimmed == "!!" {
                                if !frame.is_empty() {
                                    let _ = app.emit("wits-frame", WitsFrameEvent { records: frame.clone() });
                                }
                            } else if let Some(r) = parse_line(&current) {
                                frame.push(r);
                            }
                            line.clear();
                        }
                        Err(e) => {
                            let _ = app.emit("wits-log", format!("read_error {}", e));
                            let _ = app.emit("wits-status", serde_json::json!({ "connected": false }));
                            break;
                        }
                    }
                }
            }
        }
        if stop.try_recv().is_ok() {
            return;
        }
        sleep(Duration::from_secs(2)).await;
    }
}
