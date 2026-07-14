# Developer guide

This guide is for **contributors**: repository layout, how pieces connect, build and test commands, and where to extend behavior. User-facing steps are in the [User guide](../user/README.md); ports and HTTP/RPC contracts are in the [Integration guide](../integration/README.md). Repository ownership and development attribution: Kevyn Watkins.

## Repository map

| Path | Role |
|------|------|
| `go.mod` | Module: `github.com/kevynwatkins/gosurveys` |
| `survey/` | Pure Go wellbore survey math (minimum curvature, MWD, chain, plan miss, dead reckoning). See package doc in `survey/doc.go`. |
| `ingest/` | Causal cleaning / hybrid LKG / normalize batch (system of record for telemetry preprocess). |
| `rpcsrv/` | `WellboreSurvey` net/rpc façade: wraps `survey` and `ingest` types and methods. |
| `cmd/wellbore-survey-rpc/` | Binary: TCP listener, `rpc.RegisterName("WellboreSurvey", ...)`, `rpc.ServeConn`. |
| `apps/wellbore-survey-tauri/` | Tauri 2 + Vite + React 18 + TypeScript. |
| `apps/wellbore-survey-tauri/bridge-go/` | Small Go HTTP server translating JSON to RPC (used by the web UI). |
| `apps/wellbore-survey-tauri/src-tauri/` | Rust: file read, WITS TCP client, commands, events. |
| `manage-services.ps1` | Windows helper to start/stop RPC, bridge, and Tauri dev. |

Protocol references at repo root ([WITS_PROTOCOL.md](../../WITS_PROTOCOL.md), [TCP_CLIENT.md](../../TCP_CLIENT.md), [TCP_SERVER.md](../../TCP_SERVER.md)) describe wire format; the **Tauri WITS client** is Rust, not Python, but frames must still match.

## Prerequisites

- **Go** 1.22+
- **Node** 20+
- **Rust** toolchain (for Tauri)

## Build and run (short)

From repository root — RPC server:

```text
go run ./cmd/wellbore-survey-rpc -listen 127.0.0.1:9280
```

Bridge (from `apps/wellbore-survey-tauri/bridge-go`):

```text
go run ./cmd/bridge
```

App:

```text
cd apps/wellbore-survey-tauri
npm install
npm run tauri dev
```

Full options, env vars, and `manage-services.ps1`: [GoSurveys app README](../../apps/wellbore-survey-tauri/README.md).

## Frontend architecture (conceptual)

- **`src/App.tsx`**: Tabs (Surveys + Plots, Projections, Settings); CSV load; WITS start/stop via Tauri `invoke`; subscribes to `wits-status`, `wits-log`, `wits-frame`.
- **`src/compute/pipeline.ts`**: Orchestrates raw rows through rig-state classification, QC, MWD solve/fallback selection, sidetrack detection, chain solve, and projections.
- **`src/compute/bridgeClient.ts`**: HTTP `fetch` to bridge (`/api/mwd-station`, `/api/recalc-chain`, batch MWD). Timeouts and retries live here.
- **`src/data/csv.ts`**, **`src/data/wits.ts`**, **`src/data/witsMerge.ts`**: Ingestion, WITS mapping, and frame-to-row merge policy.
- **`src/settings/`**: Persisted settings (`store.ts`, `defaults.ts`).
- **`src/components/`**: `DataGrid`, `PlotPanels`, `SettingsPanel`, `PlaybackControls`, `StatusPanel`, `SidetrackLineageDiagram`.

Running **`vite` alone** (no Tauri) gives browser mode: CSV via file input works; WITS and native file dialog do not — see `App.tsx` `isNativeTauri` checks.

## Backend (Go) extension points

- **New survey math**: implement in `survey/`, expose via new methods on `rpcsrv.Service`, register through existing RPC server (no registry change needed beyond method name).
- **Ingest / cleaning rules**: implement in `ingest/`; expose via `NormalizeBatch` (already wired to `/api/normalize-batch`).
- **New HTTP endpoints**: add handlers in `bridge-go/cmd/bridge/main.go`, mirror JSON shapes expected by TypeScript or document for external clients ([Integration guide](../integration/README.md)).

## Rust / Tauri

- Commands: `apps/wellbore-survey-tauri/src-tauri/src/commands/mod.rs`
- WITS client loop: `src-tauri/src/wits/mod.rs`
- Capabilities and config: `src-tauri/tauri.conf.json`, `capabilities/default.json`

## Tests

**TypeScript / Vitest** (from `apps/wellbore-survey-tauri`):

```text
npm test
```

Covers CSV, WITS parsing, rules, units, etc. (see `src/__tests__/`).

Recent tests include sidetrack lineage, rig-state/activity gates, and WITS merge behavior.

**Go tests** (from repository root):

```text
go test ./...
```

## Performance benchmarks

Run the full suite from the repository root:

```text
bash scripts/bench-performance.sh
```

That script runs:

- **Go** — `survey` (minimum curvature, plan miss, chain, dead reckoning), `rpcsrv` (MWD + chain + net/rpc round-trip), and the **HTTP bridge** (`apps/wellbore-survey-tauri/bridge-go`) with embedded math (JSON encode/decode included).
- **TypeScript** — `npm run bench` in `apps/wellbore-survey-tauri` (Vitest `bench`): pipeline end-to-end with mocked bridge, CSV parse, survey skip rules, WITS merge, DataGrid filter/sort.
- **Rust** — standalone crate `bench/rust-wits-line` (same parse logic as `src-tauri/src/wits/line.rs`); use when the workspace Cargo is new enough to build Tauri.

Individual commands:

```text
go test -bench=. ./survey/... ./rpcsrv/...
(cd apps/wellbore-survey-tauri/bridge-go && go test -bench=. ./cmd/bridge/...)
(cd apps/wellbore-survey-tauri && npm run bench)
(cd bench/rust-wits-line && cargo run --release)
```

For before/after comparisons, fix `-count=1`, keep `-benchtime` identical, and run on an idle machine.

## Coding conventions

Match existing style in each layer (Go `gofmt`, TypeScript/React patterns in the app). Prefer extending `survey` + `rpcsrv` + bridge rather than duplicating math in the UI.

## Cross-links

| Topic | Document |
|-------|----------|
| End-user usage | [User guide](../user/README.md) |
| Ports, JSON API, RPC list | [Integration guide](../integration/README.md) |
| Doc index | [Documentation hub](../README.md) |
| Repository overview | [Root README](../../README.md) |
