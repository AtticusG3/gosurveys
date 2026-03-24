# gosurveys

Go library and tooling for wellbore survey geometry (minimum curvature, MWD vector solve, chain recalculation, plan miss, dead reckoning) exposed over net/rpc (`encoding/gob`), plus a Tauri + React desktop app for CSV replay and WITS-style realtime feeds.

## Documentation

| Audience | Document | Purpose |
|----------|----------|---------|
| End users | [User guide](docs/user/README.md) | Using the desktop app: CSV, WITS, playback, settings, plots |
| Integration | [Integration guide](docs/integration/README.md) | Ports, environment, HTTP bridge API, WITS wire format, RPC surface |
| Contributors | [Developer guide](docs/developer/README.md) | Repository layout, build/test, where to change code |

Central index: [Documentation hub](docs/README.md).

## Quick start (desktop app)

The runnable application lives under `apps/wellbore-survey-tauri`. For prerequisites, running the RPC server, HTTP bridge, and Tauri app (or using the PowerShell service manager), see:

- [GoSurveys app README](apps/wellbore-survey-tauri/README.md)

## Current application capabilities

The desktop app currently includes:

- Survey processing from CSV and realtime WITS frames
- Rig-state classification and survey acceptance gates
- Raw sensor MWD solve with SUCOP gate telemetry
- Fallback survey mode from INC/AZI channels when enabled
- Automatic sidetrack detection, lineage visualization, and per-sidetrack chaining
- Projection rows for drilling intervals between accepted survey stations

## Repository layout (high level)

- `survey/` — Core survey math (Go).
- `rpcsrv/` — `WellboreSurvey` net/rpc service wrapping `survey`.
- `cmd/wellbore-survey-rpc/` — TCP listener for net/rpc clients.
- `apps/wellbore-survey-tauri/` — Tauri UI, React frontend, optional Go HTTP bridge to RPC.

Module path: `github.com/kevynwatkins/gosurveys` (see `go.mod`).

**Performance benchmarks:** `bash scripts/bench-performance.sh` (see [Developer guide](docs/developer/README.md#performance-benchmarks)).

Developed and maintained by Kevyn Watkins.

## License

Released under the MIT License. Free use is allowed provided attribution is retained as required by the license notice:

- Copyright (c) 2026 Kevyn Watkins
