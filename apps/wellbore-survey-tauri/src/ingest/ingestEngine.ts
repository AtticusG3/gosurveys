import type { Database, Statement } from "sql.js";

import type { AppSettings, WitsRecord } from "../data/types";
import { processRows, type ProcessResult } from "../compute/pipeline";
import {
  normalizeBatch,
  type NormalizeCheckpoint,
  type NormalizeFrameIn,
  type NormalizeRejection
} from "../compute/bridgeClient";
import { parseCsvChunksWithRaw, parseCsvTextWithRaw } from "../data/csv";
import { mapWitsFrameToRow } from "../data/wits";
import type { PipelineInputRow } from "./canonicalTypes";
import {
  flushPersistIngestDb,
  getIngestDb,
  getWitsStreamSessionId,
  schedulePersistIngestDb,
  setWitsStreamSessionId
} from "./persistence";
import { canonicalToPipelineInput } from "./normalise";
import { normalizedFrameToCanonical, rawRowToNormalizeFrame } from "./goNormalizeAdapter";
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
  startedAtMs: number;
  normalizeCheckpoint: NormalizeCheckpoint | null;
}

const sessionCtxById = new Map<string, SessionCtx>();

function getSessionCtx(sessionId: string): SessionCtx {
  let c = sessionCtxById.get(sessionId);
  if (!c) {
    c = { startedAtMs: Date.now(), normalizeCheckpoint: null };
    sessionCtxById.set(sessionId, c);
  }
  return c;
}

function insertRejected(
  db: Database,
  sessionId: string,
  sourceRecordId: string | null,
  stage: import("./canonicalTypes").RejectedRecord["stage"],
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

const CANONICAL_INSERT_SQL = `INSERT INTO canonical_telemetry (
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

function upsertCanonical(db: Database, row: import("./canonicalTypes").CanonicalTelemetryRow, insertStmt?: Statement): boolean {
  const params = canonicalInsertParams(row);
  try {
    if (insertStmt) {
      insertStmt.run(params);
      return true;
    }
    db.run(CANONICAL_INSERT_SQL, params);
    return true;
  } catch {
    return false;
  }
}

type PendingSource = {
  srcId: string;
  ordinal: number;
  rowIndex: number;
  rawSnippet: string | null;
  timestampRaw: string | null;
  frame: NormalizeFrameIn;
};

async function persistNormalizedBatch(
  db: Database,
  settings: AppSettings,
  sessionId: string,
  pending: PendingSource[],
  checkpoint: NormalizeCheckpoint | null,
  insertCanonicalStmt?: Statement,
  insertRejectedStmt?: Statement
): Promise<{ inserted: number; rejected: number; checkpoint: NormalizeCheckpoint }> {
  if (pending.length === 0) {
    return {
      inserted: 0,
      rejected: 0,
      checkpoint: checkpoint ?? { lkg: [], lastEventMs: 0, hasLastEmitted: false }
    };
  }

  const byOrdinal = new Map(pending.map((p) => [p.ordinal, p]));
  const result = await normalizeBatch(
    settings,
    pending.map((p) => p.frame),
    { rulesVersion: INGEST_RULES_VERSION, sentinels: settings.csvSentinels },
    checkpoint
  );

  let inserted = 0;
  let rejected = 0;

  for (const rej of result.rejects) {
    rejected += 1;
    const src = byOrdinal.get(rej.sourceOrdinal);
    insertRejected(
      db,
      sessionId,
      src?.srcId ?? null,
      mapRejectStage(rej),
      rej.reasonCode,
      rej.detail ?? null,
      src?.rawSnippet ?? null,
      insertRejectedStmt
    );
  }

  for (const frame of result.frames) {
    const src = byOrdinal.get(frame.sourceOrdinal);
    const row = normalizedFrameToCanonical(frame, {
      id: randomId("ct"),
      sessionId,
      sourceRecordId: src?.srcId ?? null,
      ingestTimeMs: Date.now(),
      sequenceIndex: src?.rowIndex ?? Number(frame.sourceOrdinal) - 1,
      originalTimestampRaw: src?.timestampRaw ?? null
    });
    const ok = upsertCanonical(db, row, insertCanonicalStmt);
    if (ok) {
      inserted += 1;
    } else {
      rejected += 1;
      insertRejected(
        db,
        sessionId,
        src?.srcId ?? null,
        "dedupe",
        "dedup_exact_same_key",
        "session+dedup_key",
        null,
        insertRejectedStmt
      );
    }
  }

  return { inserted, rejected, checkpoint: result.checkpoint };
}

function mapRejectStage(rej: NormalizeRejection): import("./canonicalTypes").RejectedRecord["stage"] {
  if (rej.stage === "sanitise" || rej.stage === "validate" || rej.stage === "filter_irrelevant" || rej.stage === "dedupe") {
    return rej.stage;
  }
  return "filter_irrelevant";
}

export async function ensureActiveWitsSession(sourceLabel: string): Promise<string> {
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
    sessionCtxById.set(sid, { startedAtMs: now, normalizeCheckpoint: null });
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

export interface IngestCsvResult {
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
  const now = Date.now();
  const sessionId = randomId("ses");
  const fingerprint = simpleFingerprint(csvText);
  db.run(
    `INSERT INTO ingest_sessions (id, well_id, source_type, source_label, started_at_ms, ended_at_ms, ingest_rules_version, content_fingerprint, created_at_ms)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [sessionId, DEFAULT_WELL_ID, "csv", sourceLabel, now, now, INGEST_RULES_VERSION, fingerprint, now]
  );
  const sctx: SessionCtx = { startedAtMs: now, normalizeCheckpoint: null };
  sessionCtxById.set(sessionId, sctx);

  const insertSourceStmt = db.prepare(
    `INSERT INTO source_records (id, session_id, source_ordinal, source_type, raw_payload, parsed_at_ms)
     VALUES (?,?,?,?,?,?)`
  );
  const insertRejectedStmt = db.prepare(
    `INSERT INTO rejected_records (id, session_id, source_record_id, stage, reason_code, detail, raw_snippet, created_at_ms)
     VALUES (?,?,?,?,?,?,?,?)`
  );
  const insertCanonicalStmt = db.prepare(CANONICAL_INSERT_SQL);

  const pending: PendingSource[] = [];
  const parseStartedMs = performance.now();
  try {
    await parseCsvTextWithRaw(csvText, settings.csvMapping, settings.csvSentinels, (pr) => {
      const srcId = randomId("src");
      const ordinal = pr.rowIndex + 1;
      insertSourceStmt.run([srcId, sessionId, ordinal, "csv", "", now]);
      pending.push({
        srcId,
        ordinal,
        rowIndex: pr.rowIndex,
        rawSnippet: pr.rawLine.slice(0, 500),
        timestampRaw: pr.row.timestamp.trim() || null,
        frame: rawRowToNormalizeFrame(pr.row, {
          sourceOrdinal: ordinal,
          sourceType: "csv",
          receiveTimeMs: now,
          sessionStartedAtMs: sctx.startedAtMs
        })
      });
    });

    db.run("BEGIN TRANSACTION");
    const persisted = await persistNormalizedBatch(
      db,
      settings,
      sessionId,
      pending,
      null,
      insertCanonicalStmt,
      insertRejectedStmt
    );
    db.run("COMMIT");
    sctx.normalizeCheckpoint = persisted.checkpoint;

    const parseMs = performance.now() - parseStartedMs;
    const finalizeStartedMs = performance.now();
    refreshSurveyStationsForSession(db, sessionId, settings);
    schedulePersistIngestDb();
    return {
      sessionId,
      insertedRows: persisted.inserted,
      rejected: persisted.rejected,
      parseMs,
      finalizeMs: performance.now() - finalizeStartedMs,
      totalMs: performance.now() - totalStartedMs
    };
  } catch (err) {
    try {
      db.run("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    insertSourceStmt.free();
    insertRejectedStmt.free();
    insertCanonicalStmt.free();
  }
}

export async function ingestCsvChunks(
  settings: AppSettings,
  chunks: AsyncIterable<string>,
  sourceLabel: string,
  onProgress?: (progress: IngestProgress) => void
): Promise<IngestCsvResult> {
  const db = await getIngestDb();
  const totalStartedMs = performance.now();
  const now = Date.now();
  const sessionId = randomId("ses");
  db.run(
    `INSERT INTO ingest_sessions (id, well_id, source_type, source_label, started_at_ms, ended_at_ms, ingest_rules_version, content_fingerprint, created_at_ms)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [sessionId, DEFAULT_WELL_ID, "csv", sourceLabel, now, now, INGEST_RULES_VERSION, null, now]
  );
  const sctx: SessionCtx = { startedAtMs: now, normalizeCheckpoint: null };
  sessionCtxById.set(sessionId, sctx);

  const insertSourceStmt = db.prepare(
    `INSERT INTO source_records (id, session_id, source_ordinal, source_type, raw_payload, parsed_at_ms)
     VALUES (?,?,?,?,?,?)`
  );
  const insertRejectedStmt = db.prepare(
    `INSERT INTO rejected_records (id, session_id, source_record_id, stage, reason_code, detail, raw_snippet, created_at_ms)
     VALUES (?,?,?,?,?,?,?,?)`
  );
  const insertCanonicalStmt = db.prepare(CANONICAL_INSERT_SQL);

  const FLUSH_EVERY = 2000;
  let pending: PendingSource[] = [];
  let inserted = 0;
  let rejected = 0;
  let rowsRead = 0;
  let checkpoint: NormalizeCheckpoint | null = null;
  const parseStartedMs = performance.now();

  const flush = async (): Promise<void> => {
    if (pending.length === 0) return;
    const slice = pending.splice(0, FLUSH_EVERY);
    db.run("BEGIN TRANSACTION");
    try {
      const persisted = await persistNormalizedBatch(
        db,
        settings,
        sessionId,
        slice,
        checkpoint,
        insertCanonicalStmt,
        insertRejectedStmt
      );
      db.run("COMMIT");
      inserted += persisted.inserted;
      rejected += persisted.rejected;
      checkpoint = persisted.checkpoint;
      sctx.normalizeCheckpoint = checkpoint;
    } catch (err) {
      db.run("ROLLBACK");
      throw err;
    }
  };

  try {
    await parseCsvChunksWithRaw(chunks, settings.csvMapping, settings.csvSentinels, (pr) => {
      rowsRead += 1;
      const srcId = randomId("src");
      const ordinal = pr.rowIndex + 1;
      insertSourceStmt.run([srcId, sessionId, ordinal, "csv", "", now]);
      pending.push({
        srcId,
        ordinal,
        rowIndex: pr.rowIndex,
        rawSnippet: pr.rawLine.slice(0, 500),
        timestampRaw: pr.row.timestamp.trim() || null,
        frame: rawRowToNormalizeFrame(pr.row, {
          sourceOrdinal: ordinal,
          sourceType: "csv",
          receiveTimeMs: now,
          sessionStartedAtMs: sctx.startedAtMs
        })
      });
      if (onProgress && rowsRead % 1000 === 0) {
        onProgress({ phase: "parsing", rowsRead, insertedRows: inserted, rejectedRows: rejected });
      }
    });

    while (pending.length > 0) {
      await flush();
    }

    if (onProgress) {
      onProgress({ phase: "finalizing", rowsRead, insertedRows: inserted, rejectedRows: rejected });
    }
    const finalizeStartedMs = performance.now();
    refreshSurveyStationsForSession(db, sessionId, settings);
    schedulePersistIngestDb();
    return {
      sessionId,
      insertedRows: inserted,
      rejected,
      parseMs: performance.now() - parseStartedMs,
      finalizeMs: performance.now() - finalizeStartedMs,
      totalMs: performance.now() - totalStartedMs
    };
  } finally {
    insertSourceStmt.free();
    insertRejectedStmt.free();
    insertCanonicalStmt.free();
  }
}

export interface IngestWitsFramesResult {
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

  let maxOrd = 0;
  const ordSt = db.prepare("SELECT MAX(source_ordinal) AS m FROM source_records WHERE session_id = ?");
  ordSt.bind([sessionId]);
  if (ordSt.step()) {
    const m = (ordSt.getAsObject() as { m: number | null }).m;
    maxOrd = typeof m === "number" ? m : 0;
  }
  ordSt.free();

  const pending: PendingSource[] = [];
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
    pending.push({
      srcId,
      ordinal: maxOrd,
      rowIndex: maxOrd - 1,
      rawSnippet: rawPayload.slice(0, 500),
      timestampRaw: null,
      frame: rawRowToNormalizeFrame(row, {
        sourceOrdinal: maxOrd,
        sourceType: "wits_tcp",
        receiveTimeMs,
        sessionStartedAtMs: sctx.startedAtMs
      })
    });
  }

  const persisted = await persistNormalizedBatch(db, settings, sessionId, pending, sctx.normalizeCheckpoint);
  sctx.normalizeCheckpoint = persisted.checkpoint;

  refreshSurveyStationsForSession(db, sessionId, settings);
  schedulePersistIngestDb();
  return { sessionId, insertedRows: persisted.inserted, rejected: persisted.rejected };
}

export async function loadPipelineInputsFromStore(sessionId: string): Promise<PipelineInputRow[]> {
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
  const rawRows = inputs.map((p) => ({
    rowIndex: p.rowIndex,
    timestamp: p.timestamp,
    holeDepthM: p.holeDepthM,
    bitDepthM: p.bitDepthM,
    ropMPerHr: p.ropMPerHr,
    rpm: p.rpm,
    torque: p.torque,
    pumpRate1Lpm: p.pumpRate1Lpm,
    pumpRate2Lpm: p.pumpRate2Lpm,
    pumpRate3Lpm: p.pumpRate3Lpm,
    pumpRateTotalLpm: p.pumpRateTotalLpm,
    gx: p.gx,
    gy: p.gy,
    gz: p.gz,
    bx: p.bx,
    by: p.by,
    bz: p.bz,
    incDeg: p.incDeg,
    aziDeg: p.aziDeg,
    toolfaceDeg: p.toolfaceDeg,
    nearBitIncDeg: p.nearBitIncDeg,
    source: p.source
  }));
  return processRows(settings, rawRows);
}

/** Export hook for app shutdown */
export async function persistIngestNow(): Promise<void> {
  await flushPersistIngestDb();
}
