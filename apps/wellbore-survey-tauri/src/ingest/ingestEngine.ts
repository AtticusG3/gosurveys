import type { Database, Statement } from "sql.js";

import type { AppSettings, WitsRecord } from "../data/types";
import { processRows, type ProcessResult } from "../compute/pipeline";
import { parseCsvChunksWithRaw, parseCsvTextWithRaw, type CsvParsedRow } from "../data/csv";
import { mapWitsFrameToRow } from "../data/wits";
import type { PipelineInputRow } from "./canonicalTypes";
import {
  flushPersistIngestDb,
  getIngestDb,
  getWitsStreamSessionId,
  schedulePersistIngestDb,
  setWitsStreamSessionId
} from "./persistence";
import {
  canonicalToPipelineInput,
  normaliseContextForSession,
  pipelineInputToRawRow,
  rawRowToCanonical,
  updateLastEmitted
} from "./normalise";
import { refreshSurveyStationsForSession } from "./surveyExtract";

const DEFAULT_WELL_ID = "well-default";
const INGEST_RULES_VERSION = 1;

function randomId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 11)}`;
}

function simpleFingerprint(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

interface SessionCtx {
  lastEmitted: { eventTimeMs: number; sig: Array<number | null> } | null;
  startedAtMs: number;
}

const sessionCtxById = new Map<string, SessionCtx>();

function getSessionCtx(sessionId: string): SessionCtx {
  let c = sessionCtxById.get(sessionId);
  if (!c) {
    c = { lastEmitted: null, startedAtMs: Date.now() };
    sessionCtxById.set(sessionId, c);
  }
  return c;
}

const INSERT_SOURCE_RECORD_SQL = `INSERT INTO source_records (id, session_id, source_ordinal, source_type, raw_payload, parsed_at_ms)
     VALUES (?,?,?,?,?,?)`;

const INSERT_REJECTED_SQL = `INSERT INTO rejected_records (id, session_id, source_record_id, stage, reason_code, detail, raw_snippet, created_at_ms)
     VALUES (?,?,?,?,?,?,?,?)`;

const INSERT_CANONICAL_SQL = `INSERT INTO canonical_telemetry (
      id, session_id, sequence_index, source_type, source_record_id,
      event_time_ms, receive_time_ms, ingest_time_ms, timestamp_display, original_timestamp_raw,
      bit_depth_m, hole_depth_m, block_position_m, hookload_kn,
      rop_m_per_hr, rpm, torque,
      pump_rate_1_lpm, pump_rate_2_lpm, pump_rate_3_lpm, pump_rate_total_lpm,
      spp_kpa, wob_kn,
      gx, gy, gz, bx, by, bz,
      inc_deg, azi_deg, toolface_deg, near_bit_inc_deg,
      quality_flags, dedup_key, provenance_json
    ) VALUES (
      ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
    )`;

function prepareCsvIngestStatements(db: Database): {
  insertSourceStmt: Statement;
  insertRejectedStmt: Statement;
  insertCanonicalStmt: Statement;
} {
  return {
    insertSourceStmt: db.prepare(INSERT_SOURCE_RECORD_SQL),
    insertRejectedStmt: db.prepare(INSERT_REJECTED_SQL),
    insertCanonicalStmt: db.prepare(INSERT_CANONICAL_SQL)
  };
}

type CsvIngestStmtBundle = ReturnType<typeof prepareCsvIngestStatements>;

function applyParsedCsvRow(
  db: Database,
  sessionId: string,
  now: number,
  sctx: SessionCtx,
  pr: CsvParsedRow,
  stmts: CsvIngestStmtBundle
): { inserted: number; rejected: number } {
  const delta = { inserted: 0, rejected: 0 };
  const srcId = randomId("src");
  stmts.insertSourceStmt.run([srcId, sessionId, pr.rowIndex + 1, "csv", "", now]);

  const nctx = normaliseContextForSession(
    sessionId,
    "csv",
    srcId,
    now,
    now,
    sctx.startedAtMs,
    INGEST_RULES_VERSION,
    pr.rowIndex + 1
  );
  nctx.lastEmitted = sctx.lastEmitted;
  const rowId = randomId("ct");
  const out = rawRowToCanonical(nctx, pr.row, rowId);
  if (out.rejection) {
    delta.rejected = 1;
    insertRejected(
      db,
      sessionId,
      srcId,
      out.rejection.stage,
      out.rejection.reasonCode,
      out.rejection.detail ?? null,
      pr.rawLine.slice(0, 500),
      stmts.insertRejectedStmt
    );
    sctx.lastEmitted = nctx.lastEmitted;
    return delta;
  }
  if (out.row) {
    out.row.sequenceIndex = pr.rowIndex;
    const ok = upsertCanonical(db, out.row, stmts.insertCanonicalStmt);
    if (ok) {
      delta.inserted = 1;
      updateLastEmitted(nctx, out.row);
    } else {
      delta.rejected = 1;
      insertRejected(
        db,
        sessionId,
        srcId,
        "dedupe",
        "dedup_exact_same_key",
        "session+dedup_key",
        null,
        stmts.insertRejectedStmt
      );
    }
    sctx.lastEmitted = nctx.lastEmitted;
  }
  return delta;
}

const INSERT_INGEST_SESSION_SQL = `INSERT INTO ingest_sessions (id, well_id, source_type, source_label, started_at_ms, ended_at_ms, ingest_rules_version, content_fingerprint, created_at_ms)
     VALUES (?,?,?,?,?,?,?,?,?)`;

function startCsvIngestSession(
  db: Database,
  sourceLabel: string,
  contentFingerprint: string | null
): { sessionId: string; now: number; sctx: SessionCtx; stmts: CsvIngestStmtBundle } {
  const now = Date.now();
  const sessionId = randomId("ses");
  db.run(INSERT_INGEST_SESSION_SQL, [
    sessionId,
    DEFAULT_WELL_ID,
    "csv",
    sourceLabel,
    now,
    now,
    INGEST_RULES_VERSION,
    contentFingerprint,
    now
  ]);
  const sctx: SessionCtx = { lastEmitted: null, startedAtMs: now };
  sessionCtxById.set(sessionId, sctx);
  return { sessionId, now, sctx, stmts: prepareCsvIngestStatements(db) };
}

function freeCsvIngestStatements(stmts: CsvIngestStmtBundle): void {
  stmts.insertSourceStmt.free();
  stmts.insertRejectedStmt.free();
  stmts.insertCanonicalStmt.free();
}

async function runCsvIngestTransaction(
  db: Database,
  stmts: CsvIngestStmtBundle,
  body: () => void | Promise<void>
): Promise<void> {
  db.run("BEGIN TRANSACTION");
  try {
    await body();
    db.run("COMMIT");
  } catch (err) {
    db.run("ROLLBACK");
    throw err;
  } finally {
    freeCsvIngestStatements(stmts);
  }
}

function finalizeCsvIngestSession(db: Database, sessionId: string, settings: AppSettings): number {
  const finalizeStartedMs = performance.now();
  refreshSurveyStationsForSession(db, sessionId, settings);
  schedulePersistIngestDb();
  return performance.now() - finalizeStartedMs;
}

function ingestCsvTimingResult(
  sessionId: string,
  insertedRows: number,
  rejected: number,
  parseMs: number,
  finalizeMs: number,
  totalStartedMs: number
): IngestCsvResult {
  return {
    sessionId,
    insertedRows,
    rejected,
    parseMs,
    finalizeMs,
    totalMs: performance.now() - totalStartedMs
  };
}

function insertRejected(
  db: Database,
  sessionId: string,
  sourceRecordId: string | null,
  stage:
    | "parse"
    | "sanitise"
    | "validate"
    | "dedupe"
    | "filter_irrelevant"
    | "ordering",
  reasonCode: string,
  detail: string | null,
  rawSnippet: string | null,
  insertStmt?: Statement
): void {
  const id = randomId("rej");
  const params = [id, sessionId, sourceRecordId, stage, reasonCode, detail, rawSnippet, Date.now()];
  if (insertStmt) {
    insertStmt.run(params);
    return;
  }
  db.run(
    `INSERT INTO rejected_records (id, session_id, source_record_id, stage, reason_code, detail, raw_snippet, created_at_ms)
     VALUES (?,?,?,?,?,?,?,?)`,
    params
  );
}

function canonicalInsertParams(row: import("./canonicalTypes").CanonicalTelemetryRow): Array<string | number | null> {
  return [
    row.id,
    row.sessionId,
    row.sequenceIndex,
    row.sourceType === "csv" ? "csv" : "wits_tcp",
    row.sourceRecordId,
    row.eventTimeMs,
    row.receiveTimeMs,
    row.ingestTimeMs,
    row.timestampDisplay,
    row.originalTimestampRaw,
    row.bitDepthM,
    row.holeDepthM,
    row.blockPositionM,
    row.hookloadKn,
    row.ropMPerHr,
    row.rpm,
    row.torque,
    row.pumpRate1Lpm,
    row.pumpRate2Lpm,
    row.pumpRate3Lpm,
    row.pumpRateTotalLpm,
    row.sppKpa,
    row.wobKn,
    row.gx,
    row.gy,
    row.gz,
    row.bx,
    row.by,
    row.bz,
    row.incDeg,
    row.aziDeg,
    row.toolfaceDeg,
    row.nearBitIncDeg,
    row.qualityFlags,
    row.dedupKey,
    row.provenanceJson
  ];
}

function upsertCanonical(db: Database, row: import("./canonicalTypes").CanonicalTelemetryRow, insertStmt?: Statement): boolean {
  const params = canonicalInsertParams(row);
  try {
    if (insertStmt) {
      insertStmt.run(params);
      return true;
    }
    db.run(
      `INSERT INTO canonical_telemetry (
        id, session_id, sequence_index, source_type, source_record_id,
        event_time_ms, receive_time_ms, ingest_time_ms, timestamp_display, original_timestamp_raw,
        bit_depth_m, hole_depth_m, block_position_m, hookload_kn,
        rop_m_per_hr, rpm, torque,
        pump_rate_1_lpm, pump_rate_2_lpm, pump_rate_3_lpm, pump_rate_total_lpm,
        spp_kpa, wob_kn,
        gx, gy, gz, bx, by, bz,
        inc_deg, azi_deg, toolface_deg, near_bit_inc_deg,
        quality_flags, dedup_key, provenance_json
      ) VALUES (
        ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
      )`,
      params
    );
    return true;
  } catch {
    return false;
  }
}

async function ensureActiveWitsSession(sourceLabel: string): Promise<string> {
  const db = await getIngestDb();
  let sid = getWitsStreamSessionId(db);
  const now = Date.now();
  if (!sid) {
    sid = randomId("ses");
    db.run(
      `INSERT INTO ingest_sessions (id, well_id, source_type, source_label, started_at_ms, ended_at_ms, ingest_rules_version, content_fingerprint, created_at_ms)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [sid, DEFAULT_WELL_ID, "wits_tcp", sourceLabel, now, null, INGEST_RULES_VERSION, null, now]
    );
    setWitsStreamSessionId(db, sid);
    sessionCtxById.set(sid, { lastEmitted: null, startedAtMs: now });
    schedulePersistIngestDb();
    return sid;
  }
  return sid;
}

export async function endWitsStreamSession(): Promise<void> {
  const db = await getIngestDb();
  const sid = getWitsStreamSessionId(db);
  if (sid) {
    db.run("UPDATE ingest_sessions SET ended_at_ms = ? WHERE id = ?", [Date.now(), sid]);
    sessionCtxById.delete(sid);
  }
  setWitsStreamSessionId(db, null);
  schedulePersistIngestDb();
}

interface IngestCsvResult {
  sessionId: string;
  insertedRows: number;
  rejected: number;
  parseMs: number;
  finalizeMs: number;
  totalMs: number;
}

export interface IngestProgress {
  phase: "parsing" | "finalizing";
  rowsRead: number;
  insertedRows: number;
  rejectedRows: number;
}

export async function ingestCsvFile(
  settings: AppSettings,
  csvText: string,
  sourceLabel: string
): Promise<IngestCsvResult> {
  const db = await getIngestDb();
  const totalStartedMs = performance.now();
  const fingerprint = simpleFingerprint(csvText);
  const { sessionId, now, sctx, stmts } = startCsvIngestSession(db, sourceLabel, fingerprint);

  let inserted = 0;
  let rejected = 0;
  const parseStartedMs = performance.now();
  await runCsvIngestTransaction(db, stmts, async () => {
    await parseCsvTextWithRaw(csvText, settings.csvMapping, settings.csvSentinels, (pr) => {
      const d = applyParsedCsvRow(db, sessionId, now, sctx, pr, stmts);
      inserted += d.inserted;
      rejected += d.rejected;
    });
  });
  const parseMs = performance.now() - parseStartedMs;
  const finalizeMs = finalizeCsvIngestSession(db, sessionId, settings);
  return ingestCsvTimingResult(sessionId, inserted, rejected, parseMs, finalizeMs, totalStartedMs);
}

export async function ingestCsvChunks(
  settings: AppSettings,
  chunks: AsyncIterable<string>,
  sourceLabel: string,
  onProgress?: (progress: IngestProgress) => void
): Promise<IngestCsvResult> {
  const db = await getIngestDb();
  const totalStartedMs = performance.now();
  const { sessionId, now, sctx, stmts } = startCsvIngestSession(db, sourceLabel, null);

  let inserted = 0;
  let rejected = 0;
  let rowsRead = 0;
  const parseStartedMs = performance.now();
  await runCsvIngestTransaction(db, stmts, async () => {
    await parseCsvChunksWithRaw(chunks, settings.csvMapping, settings.csvSentinels, (pr) => {
      rowsRead += 1;
      const d = applyParsedCsvRow(db, sessionId, now, sctx, pr, stmts);
      inserted += d.inserted;
      rejected += d.rejected;
      if (onProgress && rowsRead % 1000 === 0) {
        onProgress({ phase: "parsing", rowsRead, insertedRows: inserted, rejectedRows: rejected });
      }
    });
  });
  const parseMs = performance.now() - parseStartedMs;

  if (onProgress) {
    onProgress({ phase: "finalizing", rowsRead, insertedRows: inserted, rejectedRows: rejected });
  }
  const finalizeMs = finalizeCsvIngestSession(db, sessionId, settings);
  return ingestCsvTimingResult(sessionId, inserted, rejected, parseMs, finalizeMs, totalStartedMs);
}

interface IngestWitsFramesResult {
  sessionId: string;
  insertedRows: number;
  rejected: number;
}

export async function ingestWitsMergedFrames(
  settings: AppSettings,
  frames: WitsRecord[][],
  receiveTimeMs: number,
  sourceLabel: string
): Promise<IngestWitsFramesResult> {
  const db = await getIngestDb();
  if (frames.length === 0) {
    return { sessionId: getWitsStreamSessionId(db) ?? "", insertedRows: 0, rejected: 0 };
  }
  const sessionId = await ensureActiveWitsSession(sourceLabel);
  const sctx = getSessionCtx(sessionId);
  const ingestTimeMs = Date.now();
  let inserted = 0;
  let rejected = 0;

  let maxOrd = 0;
  const ordSt = db.prepare("SELECT MAX(source_ordinal) AS m FROM source_records WHERE session_id = ?");
  ordSt.bind([sessionId]);
  if (ordSt.step()) {
    const m = (ordSt.getAsObject() as { m: number | null }).m;
    maxOrd = typeof m === "number" ? m : 0;
  }
  ordSt.free();

  for (const frame of frames) {
    maxOrd += 1;
    const srcId = randomId("src");
    const rawPayload = frame.map((r) => `${r.recordId}${r.value}`).join("|").slice(0, 65536);
    db.run(
      `INSERT INTO source_records (id, session_id, source_ordinal, source_type, raw_payload, parsed_at_ms)
       VALUES (?,?,?,?,?,?)`,
      [srcId, sessionId, maxOrd, "wits_tcp", rawPayload, ingestTimeMs]
    );

    const row = mapWitsFrameToRow(frame, settings.witsMappings, maxOrd, settings.csvSentinels);
    const nctx = normaliseContextForSession(sessionId, "wits_tcp", srcId, receiveTimeMs, ingestTimeMs, sctx.startedAtMs, INGEST_RULES_VERSION, maxOrd);
    nctx.lastEmitted = sctx.lastEmitted;
    const rowId = randomId("ct");
    const out = rawRowToCanonical(nctx, row, rowId);
    if (out.rejection) {
      rejected += 1;
      insertRejected(
        db,
        sessionId,
        srcId,
        out.rejection.stage,
        out.rejection.reasonCode,
        out.rejection.detail ?? null,
        rawPayload.slice(0, 500)
      );
      sctx.lastEmitted = nctx.lastEmitted;
      continue;
    }
    if (out.row) {
      out.row.sequenceIndex = maxOrd - 1;
      const ok = upsertCanonical(db, out.row);
      if (ok) {
        inserted += 1;
        updateLastEmitted(nctx, out.row);
      } else {
        rejected += 1;
        insertRejected(db, sessionId, srcId, "dedupe", "dedup_exact_same_key", null, null);
      }
      sctx.lastEmitted = nctx.lastEmitted;
    }
  }

  refreshSurveyStationsForSession(db, sessionId, settings);
  schedulePersistIngestDb();
  return { sessionId, insertedRows: inserted, rejected };
}

async function loadPipelineInputsFromStore(sessionId: string): Promise<PipelineInputRow[]> {
  const db = await getIngestDb();
  const st = db.prepare(`
    SELECT
      id,
      session_id,
      source_type,
      timestamp_display,
      hole_depth_m,
      bit_depth_m,
      rop_m_per_hr,
      rpm,
      torque,
      pump_rate_1_lpm,
      pump_rate_2_lpm,
      pump_rate_3_lpm,
      pump_rate_total_lpm,
      gx,
      gy,
      gz,
      bx,
      by,
      bz,
      inc_deg,
      azi_deg,
      toolface_deg,
      near_bit_inc_deg
    FROM canonical_telemetry
    WHERE session_id = ?
    ORDER BY
      event_time_ms ASC,
      CAST(json_extract(provenance_json, '$.sourceOrdinal') AS INTEGER) ASC,
      id ASC
  `);
  st.bind([sessionId]);
  const inputs: PipelineInputRow[] = [];
  let rowIndex = 0;
  while (st.step()) {
    const r = st.getAsObject() as Record<string, unknown>;
    inputs.push(
      canonicalToPipelineInput(
        {
          id: String(r.id),
          sessionId: String(r.session_id),
          sequenceIndex: rowIndex,
          sourceType: r.source_type === "csv" ? "csv" : "wits_tcp",
          sourceRecordId: null,
          eventTimeMs: 0,
          receiveTimeMs: 0,
          ingestTimeMs: 0,
          timestampDisplay: String(r.timestamp_display),
          originalTimestampRaw: null,
          bitDepthM: r.bit_depth_m === null ? null : Number(r.bit_depth_m),
          holeDepthM: r.hole_depth_m === null ? null : Number(r.hole_depth_m),
          blockPositionM: null,
          hookloadKn: null,
          ropMPerHr: r.rop_m_per_hr === null ? null : Number(r.rop_m_per_hr),
          rpm: r.rpm === null ? null : Number(r.rpm),
          torque: r.torque === null ? null : Number(r.torque),
          pumpRate1Lpm: r.pump_rate_1_lpm === null ? null : Number(r.pump_rate_1_lpm),
          pumpRate2Lpm: r.pump_rate_2_lpm === null ? null : Number(r.pump_rate_2_lpm),
          pumpRate3Lpm: r.pump_rate_3_lpm === null ? null : Number(r.pump_rate_3_lpm),
          pumpRateTotalLpm: r.pump_rate_total_lpm === null ? null : Number(r.pump_rate_total_lpm),
          sppKpa: null,
          wobKn: null,
          gx: r.gx === null ? null : Number(r.gx),
          gy: r.gy === null ? null : Number(r.gy),
          gz: r.gz === null ? null : Number(r.gz),
          bx: r.bx === null ? null : Number(r.bx),
          by: r.by === null ? null : Number(r.by),
          bz: r.bz === null ? null : Number(r.bz),
          incDeg: r.inc_deg === null ? null : Number(r.inc_deg),
          aziDeg: r.azi_deg === null ? null : Number(r.azi_deg),
          toolfaceDeg: r.toolface_deg === null ? null : Number(r.toolface_deg),
          nearBitIncDeg: r.near_bit_inc_deg === null ? null : Number(r.near_bit_inc_deg),
          qualityFlags: 0,
          dedupKey: "",
          provenanceJson: "{}"
        },
        rowIndex
      )
    );
    rowIndex += 1;
  }
  st.free();
  return inputs;
}

export async function runDownstreamFromStore(settings: AppSettings, sessionId: string): Promise<ProcessResult> {
  const inputs = await loadPipelineInputsFromStore(sessionId);
  const rawRows = inputs.map(pipelineInputToRawRow);
  return processRows(settings, rawRows);
}

/** Export hook for app shutdown */
export async function persistIngestNow(): Promise<void> {
  await flushPersistIngestDb();
}
