# Integration engineer guide

This guide is for **wiring gosurveys to other systems**: network ports, environment variables, the **HTTP bridge** JSON API, the **net/rpc** service, and **WITS-style** TCP expectations. End-user workflows are in the [User guide](../user/README.md); codebase structure is in the [Developer guide](../developer/README.md).

## Architecture (data plane)

```text
[ Tauri app (React) ] --HTTP JSON--> [ bridge-go ] --calls--> [ rpcsrv / survey ]
```

- **wellbore-survey-rpc** (`cmd/wellbore-survey-rpc`): optional, for Go clients of your own; the app does not need it. Listens on TCP, serves `net/rpc` with gob encoding, registered name `WellboreSurvey`.
- **bridge-go** (`apps/wellbore-survey-tauri/bridge-go/cmd/bridge`): HTTP server with JSON bodies; does the maths in-process unless `WBS_RPC_TARGET` is set. The React client uses this for MWD and chain calls.
- **WITS TCP client** (inside the Tauri Rust host): connects **outbound** to a host/port you configure; parses ASCII frames and emits events to the UI. It does not implement the Python “TCP server” adapter described in [TCP_SERVER.md](../../TCP_SERVER.md); those docs remain useful for **wire format** and behavior of compatible gateways.

Default addresses (override with env vars below):

| Service | Default bind | Purpose |
|---------|----------------|--------|
| RPC (optional) | `127.0.0.1:9280` | `WellboreSurvey` net/rpc |
| HTTP bridge | `127.0.0.1:9380` | JSON API for the UI |
| Tauri dev (Vite) | `http://localhost:1420` | Frontend in dev |

## Environment variables (bridge)

| Variable | Default | Meaning |
|----------|---------|--------|
| `WBS_RPC_TARGET` | unset | If set, forward the maths to `wellbore-survey-rpc` at this TCP address |
| `WBS_EMBEDDED` | unset | `1` ignores `WBS_RPC_TARGET` (set by the packaged app) |
| `WBS_BRIDGE_LISTEN` | `127.0.0.1:9380` | HTTP listen address for the bridge |

## HTTP bridge API

Base URL in development is typically `http://127.0.0.1:9380`. CORS is open (`*`) for browser access during development.

### `GET /health`

Returns JSON including `ok`, UTC `time`, and either `mode: "embedded"` or `rpcTarget`. Use for readiness checks.

### `POST /api/mwd-station`

Single-station MWD solve. Request JSON (fields mirror `rpcsrv.MWDArgs`):

- `gx`, `gy`, `gz`, `bx`, `by`, `bz` — vector components
- `btotal`, `dipAngle`, `decl`, `gridconv`, `lat`, `lon` — doubles; angles are **radians** in the API
- `applyAxial` — boolean

Response JSON includes `toolface`, `inc`, `aziRaw`, `aziCorrected`, `bzCorr` (radians), plus gate telemetry fields used by the UI (`gate`, `bzCorrApplied`). `gate` fields are camelCase (`allowSucop`, `nextState`, ...) and its limits and errors use the same field unit as `btotal`.

Errors: `400` bad JSON, `405` wrong method, `502` if RPC unreachable or call fails.

### `POST /api/mwd-batch`

Batch of rows with shared geomagnetic parameters. Request: `rows` array of `{ gx, gy, gz, bx, by, bz }` plus the same shared fields as above. Response: `results` and parallel `errors` strings per row.

### `POST /api/recalc-chain`

Chain recalculation via `WellboreSurvey.RecalcChain`. Request JSON includes:

- `anchor` / `anchorNil` — optional anchor station
- `stations` — array of `{ md, inc, azi }` (radians in API; matches bridge and `survey.Station` fields used for the call)
- `vsa` — vertical section azimuth (radians)

Response: `stations` with computed `tvd`, `ns`, `ew`, `vSec`, etc.

Authoritative request/response shapes: `apps/wellbore-survey-tauri/bridge-go/cmd/bridge/main.go`.

## net/rpc service (`WellboreSurvey`)

Registered in `cmd/wellbore-survey-rpc/main.go` as `WellboreSurvey`. Methods include (non-exhaustive; see `rpcsrv/service.go`):

| Method | Role |
|--------|------|
| `MWDStation` | Gravity/magnetic vector solve to toolface, inc, azimuth, plus gate telemetry |
| `RecalcChain` | Minimum-curvature chain with plan miss / VSA handling |
| `MinimumCurvature`, `PlanMiss`, `DoglegToolface` | Segment utilities |
| `DeadReckonStep`, `DeadReckonSeries`, `AggregateSlideTrend`, `AggregateRotateTrend` | Dead-reckoning helpers |

Wire format: **net/rpc** over TCP with **gob** encoding (Go clients use `net/rpc`/`rpc.Dial("tcp", ...)`). Non-Go integrators should prefer the **HTTP bridge** or implement a small Go sidecar.

The desktop UI primarily uses **MWDStation** (single and batch) and **RecalcChain** through the bridge (`bridgeClient.ts`).

## WITS-style TCP (application side)

The Tauri backend runs an **outbound TCP client** to `host:port` from Settings. Frames must follow the project’s ASCII rules:

- [WITS_PROTOCOL.md](../../WITS_PROTOCOL.md) — `&&` / `!!` delimiters, CRLF, 4-char record ID + value per line

The UI maps record IDs to fields via WITS mappings in Settings. Parsing and frame assembly on the wire are implemented in Rust under `apps/wellbore-survey-tauri/src-tauri/`.
Before processing, the frontend merges frames into row groups using configurable ordered field rules and timeout constraints (`src/data/witsMerge.ts`).

## Orchestration (Windows)

[manage-services.ps1](../../manage-services.ps1) starts the bridge and `npm run tauri dev` in order. Logs: `.service-logs/`; PIDs: `.service-pids.json`. Full command list: [GoSurveys app README](../../apps/wellbore-survey-tauri/README.md).

## Troubleshooting

- **`502` from bridge / “bridge_unreachable” in UI**: the bridge is not running, `WBS_RPC_TARGET` points at an RPC server that is not listening, or a firewall is blocking localhost.
- **No WITS data**: confirm remote server sends CRLF frames per [WITS_PROTOCOL.md](../../WITS_PROTOCOL.md); verify host/port; WITS only works in the **native** app, not plain browser-only dev without Tauri.
- **Angles wrong**: API and RPC use **radians**; the React layer converts degrees for display. Double-check unit mix-ups when integrating.

## Cross-links

| Topic | Document |
|-------|----------|
| Using the app (no API detail) | [User guide](../user/README.md) |
| Building, testing, layout | [Developer guide](../developer/README.md) |
| Doc index | [Documentation hub](../README.md) |
| Repository overview | [Root README](../../README.md) |
