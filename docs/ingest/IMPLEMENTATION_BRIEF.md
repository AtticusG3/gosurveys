# Unified ingest architecture: implementation brief

This document is the buildable specification for GoSurveys / wellbore-survey-tauri. Code under `apps/wellbore-survey-tauri/src/ingest/` is the first implementation slice; extend it rather than bypassing it.

## Assumptions

- Single active well for now (`wells.id = well-default`); multi-well is a schema extension.
- Desktop shell is Tauri; ingest DB runs in the webview via sql.js (SQLite file format). Persistence uses `localStorage` until a filesystem plugin writes `ingest.sqlite3` beside app data.
- WITS timestamps from the tool are not always mapped; receive time is stored and flagged when row time is synthetic.
- Downstream `processRows` still consumes `RawRow[]`; the store maps `canonical_telemetry` to that shape (pipeline boundary in `PipelineInputRow`).

## 1. Proposed architecture

End-to-end:

`Source adapter` -> `Raw parser` -> `SourceRecord` (raw line/packet) -> `Sanitise + validate` -> `Dedupe + filter` -> `Normalise` -> `CanonicalTelemetryRow` -> SQLite -> `runDownstreamFromStore` -> existing compute pipeline.

Layers:

| Layer | Responsibility |
| --- | --- |
| CSV adapter | Read file text; emit one `SourceRecord` per data line with `raw_payload`. |
| WITS TCP adapter (Rust) | TCP stream; emit `wits-frame` events (unchanged). |
| Merge cache | Existing `WitsFrameMergeCache`; output merged record groups. |
| Normaliser | Map to internal numeric fields; apply thresholds; build `dedup_key`. |
| Persistence | sql.js + schema v1; upsert canonical rows; append rejections. |
| Survey extract | Derive `survey_stations` / `survey_components` from canonical rows (v1 heuristic). |
| Downstream | `runDownstreamFromStore` -> `processRows`. |

Trade-off: sql.js in the webview is simpler than a Rust SQLite plugin but duplicates the DB in memory and uses `localStorage` for persistence (size limits). Moving persistence to Tauri `app_local_data_dir` + `@tauri-apps/plugin-fs` is the recommended upgrade.

## 2. Database recommendation

**SQLite** (embedded, single file, ACID, strong typing, easy migrations).

Justification:

- Desktop-friendly; no server process.
- Concurrent readers + single writer match UI + ingest thread pattern.
- JSON columns can hold provenance blobs; strict columns for queryable telemetry.
- Batch CSV import and streaming inserts both map to transactions.

Alternatives considered: **IndexedDB** (weaker relational model for joins/provenance), **DuckDB** (heavier binary, excellent for analytics but oversized for current scope).

## 3. Schema design

Implemented in `ingest/sqlDb.ts` (`INGEST_SCHEMA_VERSION = 1`).

| Table | Role |
| --- | --- |
| `wells` | Future multi-well; default row inserted. |
| `ingest_sessions` | One CSV import or one WITS stream connection span. |
| `source_records` | Raw payload + ordinal; FK to session. |
| `canonical_telemetry` | System-of-record time series; UNIQUE(`session_id`,`dedup_key`). |
| `survey_stations` | Survey-oriented snapshot with multiple depth fields. |
| `survey_components` | Links station to canonical rows (multi-packet stations). |
| `depth_events` | Optional depth-tagged events (reserved). |
| `rejected_records` | Audit trail for drops. |
| `validation_issues` | Row-level QC notes (reserved for expansion). |
| `app_meta` | Key-value (`wits_stream_session_id`). |
| `schema_migrations` | Applied versions. |

Indexes: session + time, session + sequence, rejected by session.

## 4. Ingestion workflows

### CSV import

1. Create new `ingest_sessions` row (`source_type=csv`, `content_fingerprint=hash(csv)`).
2. For each data line: insert `source_records`; parse mapped fields to `RawRow`.
3. Sanitise (finite numbers, depth bounds, inc/azi bounds).
4. Filter empty telemetry rows; WITS-only warmup rule skipped.
5. Near-duplicate collapse vs last accepted row in session (see section 6).
6. INSERT canonical row; on UNIQUE conflict record rejection `dedup_exact_same_key`.
7. Renumber `sequence_index` by sorted `(event_time_ms, id)`.
8. `refreshSurveyStationsForSession`.
9. `runDownstreamFromStore(session_id)`.

### WITS real-time ingest

1. On first frame batch after connect: create session; store id in `app_meta.wits_stream_session_id`.
2. For each merged frame: `source_records` + `mapWitsFrameToRow` + same pipeline as CSV with `receiveTimeMs` and warmup filter.
3. On disconnect: flush merge cache (App.tsx); `endWitsStreamSession` clears meta and sets `ended_at_ms`.

### Deduplication

- **Exact**: `UNIQUE(session_id, dedup_key)` where `dedup_key` includes `sourceOrdinal` for WITS and CSV (prevents uncontrolled duplicates on replay within same session). For **cross-import** dedupe, future: normalize `dedup_key` to content hash only and use `INSERT OR REPLACE` with rules version.
- **Near**: same second window (1000 ms) and all mapped numerics within 0.001; second row dropped, `rejected_records` + flag intent on first row (see code).

### Sanitisation

- Non-finite -> reject.
- Sentinel values already nulled in CSV/WITS mappers.
- Depth not in `[0, 20000]` m -> reject.

### Survey extraction (v1)

- For each canonical row with full G/B **or** transmitted inc+azi: insert `survey_stations`.
- `nominal_survey_depth_m` = `bit_depth_m` when present.
- `pre_pumps_on_depth_m` = walk backward in time series using `buildPumpFlowDerivedStates` and same hysteresis as `resolveSurveyDepthM` flow-off path (bit depth at last pump-off).
- `first_component_depth_m` = same as nominal for single-row station; multi-packet grouping is future work.

### Time-series extraction

- `canonical_telemetry` **is** the cleaned time series for trajectory/rig state.
- Optional future: decimate by MD delta or time bucket into `time_series_samples` materialized table.

### Persistence / upsert

- `INSERT` canonical row; unique violation -> rejection row.
- Debounced export of full DB to `localStorage` (~800 ms after writes).

## 5. Canonical types

TypeScript: `ingest/canonicalTypes.ts` (`IngestSession`, `SourceRecord`, `CanonicalTelemetryRow`, `SurveyStation`, `SurveyComponent`, `DepthEvent`, `RejectedRecord`, `ValidationIssue`, `PipelineInputRow`).

Pipeline boundary: `PipelineInputRow` -> map to `RawRow` for `processRows`.

## 6. Filtering and validation spec

| Rule | Threshold | Rationale |
| --- | --- | --- |
| Empty row | No depth, pumps, RPM, ROP, vectors, inc/azi | No downstream value |
| Non-finite numeric | any mapped field | Parse failure / corruption |
| Depth range | 0 .. 20000 m | Catches garbage without field-specific models |
| Inc | 0 .. 180 deg | Physical bound |
| Azi | 0 .. 360 deg | Physical bound |
| WITS warmup junk | First 3 s after session start; row lacks depth, pumps, RPM, ROP | Connection startup noise |
| Near duplicate | \\|t1-t2\\| <= 1000 ms AND all numerics within 0.001 | Repeated WITS packets |
| Exact duplicate | UNIQUE `dedup_key` | Idempotent retries |
| Ordering | Sort by `event_time_ms`, tie-break `source_ordinal`, then `id` | Deterministic replay |

Timestamp: `parseRowTimeMs` for event time; invalid CSV time uses index fallback (flag `TIMESTAMP_FALLBACK_INDEX`).

## 7. Reprocessing strategy

1. Bump `INGEST_RULES_VERSION` in `ingestEngine.ts` when rules change.
2. Add migration `schema_migrations` + ALTER if columns change.
3. **Replay**: keep `source_records`; delete `canonical_telemetry` / `survey_*` for session; re-run normaliser (batch job; not yet a UI button).
4. **Versioned canonical rows**: optional column `rules_version` on `canonical_telemetry` to keep multiple generations; v1 uses session-level `ingest_rules_version` only.

## 8. Migration strategy (from direct ingest)

**Done (stage 1):** App no longer calls `processRows` on raw CSV/WITS rows directly; it ingests then reads from the store.

**Next stages:**

- Stage 2: Add Tauri commands or plugin-fs to persist SQLite bytes outside `localStorage`.
- Stage 3: Move merge cache state into DB for reconnect replay.
- Stage 4: Refactor `processRows` to accept `canonicalRowId` on `ComputedRow` for full provenance round-trip.
- Stage 5: Multi-well + BHA-scoped sessions.

## 9. Risks and edge cases

| Risk | Mitigation |
| --- | --- |
| CSV missing columns | Cells empty -> nulls; row may be filtered as empty; mapping UI remains source of truth |
| Late / duplicate WITS | Near-dedupe + exact key; ordering sort |
| Surveys split across packets | v1: one station per merged frame; extend with station grouping key in WITS |
| Depth disagreement | Store `nominal`, `pre_pumps_on`, `first_component` separately; do not collapse |
| Partial stations | Rows without G/B and without inc+azi do not create `survey_stations` |
| Pump ambiguity | Hysteresis matches existing `SurveyDepthSettings`; unknown pump state preserved in derivation |
| Reconnect | New WITS session id after reconnect (optional future: resume same session) |
| Double CSV import | New session each load; analyst compares sessions or we add content-hash de-duplication across sessions |
| localStorage quota | Large CSV may fail save; move to filesystem persistence |

## Code map

- `ingest/sqlDb.ts` - schema, migrate
- `ingest/persistence.ts` - singleton DB, localStorage sync
- `ingest/normalise.ts` - sanitise, dedupe, sort, `PipelineInputRow`
- `ingest/surveyExtract.ts` - `survey_stations` rebuild
- `ingest/ingestEngine.ts` - CSV/WITS orchestration, `runDownstreamFromStore`
- `ingest/filterSpec.ts` - named reason codes and constants
