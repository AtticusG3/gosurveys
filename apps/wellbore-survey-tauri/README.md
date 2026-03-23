# Standalone Wellbore Survey Tauri MVP

Desktop MVP for exercising the `WellboreSurvey` gorpc stack with two modes:

- CSV replay
- WITS realtime

The app uses:

- Tauri (Rust backend) for file I/O and WITS TCP client
- React + TypeScript frontend for settings, grid, replay, and plots
- A local Go HTTP bridge that forwards to `WellboreSurvey` net/rpc gob methods

## Assumptions and Limits

- MVP RPC methods: `MWDStation` and `RecalcChain`.
- WITS subset: ASCII line frames with `&&` start, `!!` end, CRLF line ending.
- Rule gate:
  - If any G/B vector value is null/sentinel, survey solve is skipped.
  - If G/B vectors are identical to the last solved survey row, survey solve is skipped.
  - Skipped rows remain in timeline/grid and still participate in replay projection display.
- Angles shown in UI are degrees and converted to radians for RPC.
- CSV field mapping accepts either header names or manual column indices using `#<index>` (0-based).
- WITS and RPC are expected on local/dev networks.

## Prerequisites

- Node 20+
- Rust toolchain
- Go 1.22+

## Run the gorpc server

From repository root:

```powershell
go run ./cmd/wellbore-survey-rpc -listen 127.0.0.1:9280
```

## Run the bridge

From `apps/wellbore-survey-tauri/bridge-go`:

```powershell
go run ./cmd/bridge
```

Optional env vars:

- `WBS_RPC_TARGET` (default `127.0.0.1:9280`)
- `WBS_BRIDGE_LISTEN` (default `127.0.0.1:9380`)

## Run the Tauri app

From `apps/wellbore-survey-tauri`:

```powershell
npm install
npm run tauri dev
```

## Test

From `apps/wellbore-survey-tauri`:

```powershell
npm test
```

Tests cover CSV parsing/sentinel handling, WITS parsing, rules, and unit conversion.
