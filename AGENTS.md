# AGENTS.md

## Cursor Cloud specific instructions

### Architecture overview

GoSurveys is a 3-tier wellbore survey desktop app: **Go RPC server** (port 9280) -> **Go HTTP bridge** (port 9380) -> **React/Vite frontend** (port 1420). The Tauri (Rust) shell wraps the frontend for native desktop features (WITS TCP, file dialogs) but is not required for browser-mode development.

### Starting services for development

Start in this order from separate terminals (or tmux sessions):

1. **RPC server** (from repo root): `go run ./cmd/wellbore-survey-rpc -listen 127.0.0.1:9280`
2. **HTTP bridge** (from `apps/wellbore-survey-tauri/bridge-go`): `WBS_RPC_TARGET=127.0.0.1:9280 WBS_BRIDGE_LISTEN=127.0.0.1:9380 go run ./cmd/bridge`
3. **Vite dev server** (from `apps/wellbore-survey-tauri`): `npm run dev`

Verify bridge health: `curl http://127.0.0.1:9380/health`

The Vite dev server alone (browser mode) supports CSV replay without Tauri. WITS realtime and native file dialogs require the full Tauri shell (`npm run tauri dev`).

### Tauri / Rust build caveat

`cargo check` (or `cargo build`) in `src-tauri/` requires a bridge binary at `apps/wellbore-survey-tauri/bin/bridge-<target-triple>`. Build it with:

```
cd apps/wellbore-survey-tauri/bridge-go
go build -o ../bin/bridge-x86_64-unknown-linux-gnu ./cmd/bridge
```

Without this file, the Tauri build script fails with "resource path doesn't exist".

### Tests and linting

- **Go tests**: `go test ./...` (repo root) and `cd apps/wellbore-survey-tauri/bridge-go && go test ./...`
- **Go lint**: `go vet ./...` (repo root) and `cd apps/wellbore-survey-tauri/bridge-go && go vet ./...`
- **TypeScript tests**: `cd apps/wellbore-survey-tauri && npm test`
- **TypeScript type check**: `cd apps/wellbore-survey-tauri && npx tsc -b --noEmit`
- **Rust check**: `cd apps/wellbore-survey-tauri/src-tauri && cargo check`

### System dependencies (pre-installed on Cloud VMs)

Tauri requires: `libwebkit2gtk-4.1-dev`, `libjavascriptcoregtk-4.1-dev`, `libsoup-3.0-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`. These are installed as part of initial VM setup and do not need reinstallation.

### Rust toolchain note

The default Rust may be too old for Tauri's dependencies (e.g. `time-macros` requires edition2024). Run `rustup default stable` to ensure the latest stable toolchain is active.

### Closed-loop optimisation subsystem

The `closedloop/` directory contains an offline optimization subsystem for projection logic. It is isolated from the production survey engine. See `docs/developer/closedloop.md` for full architecture and API docs.

- **Go packages** (`closedloop/`): types, adapter, replay, truth, scoring, optimizer, candidates, promotion, residuals, reports
- **Bridge endpoints**: `/api/closedloop/*` (registered in `bridge-go/cmd/bridge/closedloop.go`)
- **UI**: "Projection Optimisation" tab in the React frontend (`src/closedloop/ClosedLoopPage.tsx`)
- **Tests**: `go test ./closedloop/...` (Go) and `npm test` includes `closedloop.test.ts` (TypeScript)
