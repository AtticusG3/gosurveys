# Unified ingest architecture: implementation brief

This document is the buildable specification for GoSurveys / wellbore-survey-tauri.

## System of record for cleaning

**Go package `github.com/kevynwatkins/gosurveys/ingest` owns durable cleaning/normalization** (sentinels, validate, near-dedupe, hybrid LKG by channel class, causal cursor). Exposed as `WellboreSurvey.NormalizeBatch` and HTTP `POST /api/normalize-batch` on the bridge.

Tauri/TypeScript remain **adapters only**: CSV/WITS parse, SQLite persistence (`sql.js`), UI, and mapping via `goNormalizeAdapter.ts`.

## Assumptions

- Single active well for now (`wells.id = well-default`); multi-well is a schema extension.
- Desktop shell is Tauri; ingest DB runs in the webview via sql.js. Persistence uses `localStorage` until a filesystem plugin writes `ingest.sqlite3` beside app data.
- WITS timestamps from the tool are not always mapped; receive time is stored and flagged when row time is synthetic.
- Downstream `processRows` still consumes `RawRow[]`; the store maps `canonical_telemetry` to that shape (`PipelineInputRow`).
- Bridge sidecar must be reachable for CSV/WITS ingest (embedded mode in bundled app).

## 1. Architecture

```text
CSV / WITS adapter (TS/Rust)
  -> SourceRecord (sql.js)
  -> NormalizeFrameIn (sparse channels)
  -> bridge /api/normalize-batch -> Go ingest.Processor (causal + hybrid LKG)
  -> CanonicalTelemetryRow (+ channelMeta in provenance_json)
  -> runDownstreamFromStore -> processRows (causal RT windows)
```

| Layer | Responsibility |
| --- | --- |
| CSV adapter | Parse lines; map headers; emit `RawRow` / frames. Sentinels may be nulled at edge; Go also strips. |
| WITS TCP (Rust) + merge cache | Frame merge; map to `RawRow` including Inc/Azi/TF/near-bit when mapped. |
| Go `ingest` | Sanitize, validate, empty/warmup filter, near-dedupe, **OpsLKG** fill, SurveySparse/RtSparse never fill. |
| Persistence | sql.js schema v2; upsert canonical rows; rejected_records audit. |
| Survey extract | Stations from cleaned canonical rows. |
| Downstream | Causal projection windows (index ≤ i, same sidetrack). |

### Channel classes (Go)

| Class | Channels | Policy |
| --- | --- | --- |
| OpsLKG | depths, RPM, ROP, torque, pumps | Forward-fill until `opsLkgTtlMs` (default 300s); emit FRESH/LKG/STALE meta |
| SurveySparse | G/B, transmitted Inc/Azi | Never invent |
| RtSparse | near-bit Inc, toolface | Never invent |

Chunked normalize carries an LKG **checkpoint** so causal replay stays correct across HTTP batch sizes.

## 2. Database

**SQLite** via sql.js (`INGEST_SCHEMA_VERSION = 2`). Channel freshness lives in `provenance_json.channelMeta`.

Tables unchanged from v1 (wells, sessions, source_records, canonical_telemetry, survey_*, rejected_records, …).

## 3. Workflows

### CSV

1. Insert session + `source_records` per line.
2. Build `NormalizeFrameIn[]`; call Go `normalizeBatch` (checkpointed chunks).
3. Persist accepted frames; write rejects from Go reason codes.
4. `refreshSurveyStationsForSession` → optional `runDownstreamFromStore`.

### WITS

1. Ensure live session; keep per-session normalize checkpoint in memory.
2. On merged frames: source_records → Go normalize with checkpoint → upsert.
3. Disconnect ends session.

### Pipeline causality

Projection RT windows use `out[0..i]` filtered to the current sidetrack only. Projections are not treated as survey truth; accepted surveys alone update `lastSolved`.

## 4. Tests

- Go: `go test ./ingest/` (LKG, sparse never-fill, causal, checkpoint parity).
- TS: adapter mapping tests; ingest integration requires bridge (`WBS_EMBEDDED=1`).

## 5. Non-goals / follow-ons

- Projection confidence rewrite (formal P01–P08), rocking mode, lag MD correction.
- Moving sql.js into Go.
- Replacing Rust WITS client.
