//! Standalone micro-benchmark for WITS line parsing.
//! Logic must stay aligned with `apps/wellbore-survey-tauri/src-tauri/src/wits/line.rs`.
//!
//! Run from repo root:
//!   cd bench/rust-wits-line && cargo run --release

use std::hint::black_box;
use std::time::Instant;

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedWitsLine {
    record_id: String,
    value: String,
}

fn parse_wits_line(line: &str) -> Option<ParsedWitsLine> {
    let trimmed = line.trim_matches(&['\r', '\n'][..]).trim();
    if trimmed.is_empty() || trimmed == "&&" || trimmed == "!!" || trimmed.len() < 5 {
        return None;
    }
    Some(ParsedWitsLine {
        record_id: trimmed[0..4].to_string(),
        value: trimmed[4..].to_string(),
    })
}

fn main() {
    const PARSE_ITERS: u64 = 500_000;
    const LINE: &str = "0101 1234.56\r\n";

    let t0 = Instant::now();
    for _ in 0..PARSE_ITERS {
        let _ = parse_wits_line(black_box(LINE));
    }
    let elapsed = t0.elapsed();
    let ns = elapsed.as_nanos() as f64 / PARSE_ITERS as f64;
    println!("wits_parse_line_typical: {} iters, {:?}, {:.2} ns/iter", PARSE_ITERS, elapsed, ns);

    let lines: Vec<String> = (0..256)
        .map(|i| format!("{:04}{}\r\n", 1000 + (i % 9000), i as f64 * 0.01))
        .collect();
    const ROUNDS: u64 = 10_000;
    let t1 = Instant::now();
    let mut count = 0usize;
    for _ in 0..ROUNDS {
        for line in &lines {
            if parse_wits_line(black_box(line.as_str())).is_some() {
                count += 1;
            }
        }
    }
    let e1 = t1.elapsed();
    let total_lines = ROUNDS as usize * lines.len();
    let ns_per = e1.as_nanos() as f64 / total_lines as f64;
    println!(
        "wits_parse_256_lines x {} rounds: {} parses, {:?}, {:.2} ns/line, matched {}",
        ROUNDS, total_lines, e1, ns_per, count
    );
}
