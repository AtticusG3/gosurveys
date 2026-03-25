import type { Database } from "sql.js";

import type { AppSettings } from "../data/types";
import { buildPumpFlowDerivedStates, parseRowTimeMs } from "../compute/bhaSurvey";
import type { CanonicalTelemetryRow } from "./canonicalTypes";
import { canonicalToPipelineInput, pipelineInputToRawRow, sortCanonicalRows } from "./normalise";

function randomId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 11)}`;
}

function loadCanonicalForSession(db: Database, sessionId: string): CanonicalTelemetryRow[] {
  const st = db.prepare(`
    SELECT * FROM canonical_telemetry WHERE session_id = ? ORDER BY sequence_index ASC
  `);
  st.bind([sessionId]);
  const out: CanonicalTelemetryRow[] = [];
  while (st.step()) {
    const r = st.getAsObject() as Record<string, unknown>;
    out.push({
      id: String(r.id),
      sessionId: String(r.session_id),
      sequenceIndex: Number(r.sequence_index),
      sourceType: r.source_type === "csv" ? "csv" : "wits_tcp",
      sourceRecordId: r.source_record_id ? String(r.source_record_id) : null,
      eventTimeMs: Number(r.event_time_ms),
      receiveTimeMs: Number(r.receive_time_ms),
      ingestTimeMs: Number(r.ingest_time_ms),
      timestampDisplay: String(r.timestamp_display),
      originalTimestampRaw: r.original_timestamp_raw ? String(r.original_timestamp_raw) : null,
      bitDepthM: r.bit_depth_m === null ? null : Number(r.bit_depth_m),
      holeDepthM: r.hole_depth_m === null ? null : Number(r.hole_depth_m),
      blockPositionM: r.block_position_m === null ? null : Number(r.block_position_m),
      hookloadKn: r.hookload_kn === null ? null : Number(r.hookload_kn),
      ropMPerHr: r.rop_m_per_hr === null ? null : Number(r.rop_m_per_hr),
      rpm: r.rpm === null ? null : Number(r.rpm),
      torque: r.torque === null ? null : Number(r.torque),
      pumpRate1Lpm: r.pump_rate_1_lpm === null ? null : Number(r.pump_rate_1_lpm),
      pumpRate2Lpm: r.pump_rate_2_lpm === null ? null : Number(r.pump_rate_2_lpm),
      pumpRate3Lpm: r.pump_rate_3_lpm === null ? null : Number(r.pump_rate_3_lpm),
      pumpRateTotalLpm: r.pump_rate_total_lpm === null ? null : Number(r.pump_rate_total_lpm),
      sppKpa: r.spp_kpa === null ? null : Number(r.spp_kpa),
      wobKn: r.wob_kn === null ? null : Number(r.wob_kn),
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
      qualityFlags: Number(r.quality_flags ?? 0),
      dedupKey: String(r.dedup_key),
      provenanceJson: String(r.provenance_json ?? "{}")
    });
  }
  st.free();
  return out;
}

function prePumpsOnDepthM(
  rowIdx: number,
  rows: import("../data/types").RawRow[],
  pumpDerived: ReturnType<typeof buildPumpFlowDerivedStates>,
  settings: AppSettings
): number | null {
  const row = rows[rowIdx];
  const bit = row.bitDepthM;
  if (bit === null) return null;
  const sd = settings.surveyDepth;
  const maxLookMs = Math.max(0, sd.maxFlowOffLookbackMinutes) * 60_000;
  const surveyMs = parseRowTimeMs(row.timestamp, row.rowIndex);
  for (let j = rowIdx - 1; j >= 0; j -= 1) {
    const prev = rows[j];
    const prevMs = parseRowTimeMs(prev.timestamp, prev.rowIndex);
    if (surveyMs - prevMs > maxLookMs) break;
    if (pumpDerived[j] === "off" && prev.bitDepthM !== null) {
      return prev.bitDepthM;
    }
  }
  return bit;
}

/**
 * Rebuild survey_stations for a session from canonical telemetry (idempotent).
 */
export function refreshSurveyStationsForSession(db: Database, sessionId: string, settings: AppSettings): number {
  db.run("DELETE FROM survey_components WHERE survey_station_id IN (SELECT id FROM survey_stations WHERE session_id = ?)", [
    sessionId
  ]);
  db.run("DELETE FROM survey_stations WHERE session_id = ?", [sessionId]);

  const canonical = sortCanonicalRows(loadCanonicalForSession(db, sessionId));
  const inputs = canonical.map((c, i) => canonicalToPipelineInput(c, i));
  const rawRows = inputs.map(pipelineInputToRawRow);
  const pumpDerived = buildPumpFlowDerivedStates(rawRows, settings.surveyDepth);

  let stationIndex = 0;
  let inserted = 0;
  for (let i = 0; i < canonical.length; i += 1) {
    const c = canonical[i];
    const gx = c.gx;
    const gy = c.gy;
    const gz = c.gz;
    const bx = c.bx;
    const by = c.by;
    const bz = c.bz;
    const hasGb = gx !== null && gy !== null && gz !== null && bx !== null && by !== null && bz !== null;
    const hasIncAzi = c.incDeg !== null && c.aziDeg !== null;
    if (!hasGb && !hasIncAzi) continue;

    const nominal = c.bitDepthM;
    const pre = prePumpsOnDepthM(i, rawRows, pumpDerived, settings);
    const sid = randomId("svy");
    const prov = {
      hasRawVectors: hasGb,
      hasTransmittedIncAzi: hasIncAzi,
      canonicalRowId: c.id,
      sequenceIndex: c.sequenceIndex
    };
    db.run(
      `INSERT INTO survey_stations (
        id, session_id, station_index, anchor_canonical_row_id, event_time_ms,
        nominal_survey_depth_m, pre_pumps_on_depth_m, first_component_depth_m,
        inc_deg, azi_deg, toolface_deg,
        gx, gy, gz, bx, by, bz,
        quality_flags, provenance_json
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        sid,
        sessionId,
        stationIndex,
        c.id,
        c.eventTimeMs,
        nominal,
        pre,
        nominal,
        c.incDeg,
        c.aziDeg,
        c.toolfaceDeg,
        gx,
        gy,
        gz,
        bx,
        by,
        bz,
        c.qualityFlags,
        JSON.stringify(prov)
      ]
    );
    const cid = randomId("svc");
    db.run(
      `INSERT INTO survey_components (id, survey_station_id, component_index, canonical_row_id, role)
       VALUES (?,?,?,?,?)`,
      [cid, sid, 0, c.id, hasGb ? "maggrav" : "inc_azi"]
    );
    stationIndex += 1;
    inserted += 1;
  }
  return inserted;
}
