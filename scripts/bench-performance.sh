#!/usr/bin/env bash
# Run all performance benchmarks (ASCII-only output). From repo root:
#   bash scripts/bench-performance.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "== Go: survey + rpcsrv (core math + net/rpc) =="
go test -bench=. -benchtime=250ms -count=1 ./survey/... ./rpcsrv/...

echo ""
echo "== Go: HTTP bridge embedded (JSON + handler, no live RPC) =="
(cd apps/wellbore-survey-tauri/bridge-go && go test -bench=. -benchtime=250ms -count=1 ./cmd/bridge/...)

echo ""
echo "== TypeScript: Vitest bench (pipeline, data layer, grid) =="
(cd apps/wellbore-survey-tauri && npm run bench)

echo ""
echo "== Rust: standalone WITS line parse (mirrors Tauri wits/line.rs) =="
(cd bench/rust-wits-line && cargo run --release --quiet)

echo ""
echo "Done."
