# GoSurveys (Tauri + React)

Documentation by audience (full repo): [User guide](../../docs/user/README.md) | [Integration](../../docs/integration/README.md) | [Developer](../../docs/developer/README.md) | [Docs hub](../../docs/README.md) | [Repository README](../../README.md)

Standalone desktop app for wellbore survey analysis with two data modes:

- CSV replay
- WITS realtime

Current UI includes:

- `Surveys + Plots` tab with accepted surveys grouped by sidetrack
- Sidetrack lineage chart and sidetrack summary table
- `Projections` tab for projected drilling rows
- `Settings` tab with geomagnetics, QC, sensor orientation, WITS mappings, and WITS merge policy controls

The app uses:

- Tauri (Rust backend) for file I/O and WITS TCP client
- React + TypeScript frontend for settings, grid, replay, and plots
- A local Go HTTP bridge that does the survey and projection maths

## Assumptions and Limits

- WITS subset: ASCII line frames with `&&` start, `!!` end, CRLF line ending.
- WITS frames are merged into row groups using ordered field rules (`Settings -> WITS Merge Policy`) before pipeline processing.
- Rule gate:
  - If any G/B vector value is null/sentinel, survey solve is skipped.
  - Survey rows are also gated by rig state (`TRIPPING` and `OUT_OF_HOLE` are excluded).
  - Duplicate/near-repeat surveys are skipped using MD and direction thresholds.
  - Backward/equal-MD probes can be promoted to a new sidetrack when divergence and start gates pass.
  - Skipped rows remain in timeline/grid and may still participate in replay projection display.
- Angles shown in UI are degrees and converted to radians for the bridge.
- CSV dates may be year-first or day-first (`28/02/2026`); an ambiguous date such as `1/03/2026` is read as 1 March.
- WITS azimuth and toolface have no default record ID. Map them in Settings; a record already used by another field is ignored.
- CSV field mapping accepts either header names or manual column indices using `#<index>` (0-based).
- WITS is expected on local/dev networks.

## Prerequisites

- Node 20+
- Rust toolchain
- Go 1.22+

## Run the bridge

From `apps/wellbore-survey-tauri/bridge-go`:

```powershell
go run ./cmd/bridge
```

Optional env vars:

- `WBS_RPC_TARGET` (unset by default; set it to send the maths to a separate `wellbore-survey-rpc` server)
- `WBS_BRIDGE_LISTEN` (default `127.0.0.1:9380`)

## Run the Tauri app

From `apps/wellbore-survey-tauri`:

```powershell
npm install
npm run tauri dev
```

## Service manager script (recommended for testing)

From repository root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\manage-services.ps1 start
```

This starts all required services in order:

1. Bridge on `127.0.0.1:9380`
2. Tauri dev app on `http://localhost:1420`

Other useful commands:

```powershell
# Stop in reverse order: tauri -> bridge
powershell -NoProfile -ExecutionPolicy Bypass -File .\manage-services.ps1 stop

# Force-stop lingering processes by saved PID and by port owner
powershell -NoProfile -ExecutionPolicy Bypass -File .\manage-services.ps1 stop -Force

# Restart all services
powershell -NoProfile -ExecutionPolicy Bypass -File .\manage-services.ps1 restart -Force

# Check current up/down status by port
powershell -NoProfile -ExecutionPolicy Bypass -File .\manage-services.ps1 status

# Trace which process owns each service port
powershell -NoProfile -ExecutionPolicy Bypass -File .\manage-services.ps1 trace
```

Logs are written under `.service-logs/` and PID state is tracked in `.service-pids.json`.

## Test

From `apps/wellbore-survey-tauri`:

```powershell
npm test
```

Go must be on `PATH`: the ingest tests build and run the real bridge.

## Production build (standalone)

Build a self-contained installer for distribution:

```powershell
cd apps/wellbore-survey-tauri
npm run tauri build
```

This produces:

- `src-tauri/target/release/wellbore-survey-tauri.exe` – standalone executable
- `src-tauri/target/release/bundle/nsis/` – NSIS installer (`.exe`)

The bundled app includes the Go bridge, so nothing else needs to be running. The bridge is started automatically when the app launches.
