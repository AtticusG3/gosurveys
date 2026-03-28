import type { Database } from "sql.js";

import type { AppSettings } from "../data/types";
import { parseRowTimeMs } from "../compute/bhaSurvey";

function randomId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * Rebuild survey_stations for a session from canonical telemetry (idempotent).
 */
export function refreshSurveyStationsForSession(db: Database, sessionId: string, settings: AppSettings): number {
  db.run("DELETE FROM survey_components WHERE survey_station_id IN (SELECT id FROM survey_stations WHERE session_id = ?)", [
    sessionId
  ]);
  db.run("DELETE FROM survey_stations WHERE session_id = ?", [sessionId]);
  const sd = settings.surveyDepth;
  const pumpOnLpm = sd.pumpOnLpm;
  const maxLookMs = Math.max(0, sd.maxFlowOffLookbackMinutes) * 60_000;
  let lastPumpOffDepth: number | null = null;
  let lastPumpOffTimeMs: number | null = null;
  let rowIndex = 0;
  const st = db.prepare(`
    SELECT
      id,
      sequence_index,
      event_time_ms,
      timestamp_display,
      bit_depth_m,
      gx, gy, gz,
      bx, by, bz,
      inc_deg, azi_deg, toolface_deg,
      quality_flags,
      pump_rate_1_lpm,
      pump_rate_2_lpm,
      pump_rate_3_lpm,
      pump_rate_total_lpm
    FROM canonical_telemetry
    WHERE session_id = ?
    ORDER BY
      event_time_ms ASC,
      CAST(json_extract(provenance_json, '$.sourceOrdinal') AS INTEGER) ASC,
      id ASC
  `);
  st.bind([sessionId]);

  let stationIndex = 0;
  let inserted = 0;
  while (st.step()) {
    const currentRowIndex = rowIndex;
    rowIndex += 1;
    const c = st.getAsObject() as Record<string, unknown>;
    const gx = c.gx === null ? null : Number(c.gx);
    const gy = c.gy === null ? null : Number(c.gy);
    const gz = c.gz === null ? null : Number(c.gz);
    const bx = c.bx === null ? null : Number(c.bx);
    const by = c.by === null ? null : Number(c.by);
    const bz = c.bz === null ? null : Number(c.bz);
    const hasGb = gx !== null && gy !== null && gz !== null && bx !== null && by !== null && bz !== null;
    const hasIncAzi = c.inc_deg !== null && c.azi_deg !== null;
    if (!hasGb && !hasIncAzi) continue;

    const nominal = c.bit_depth_m === null ? null : Number(c.bit_depth_m);
    const timestampDisplay = String(c.timestamp_display ?? "");
    const eventTimeMs = Number(c.event_time_ms);
    const fallbackTimeMs = parseRowTimeMs(timestampDisplay, currentRowIndex);
    const sampleTimeMs = Number.isFinite(eventTimeMs) ? eventTimeMs : fallbackTimeMs;
    const p1 = c.pump_rate_1_lpm === null ? null : Number(c.pump_rate_1_lpm);
    const p2 = c.pump_rate_2_lpm === null ? null : Number(c.pump_rate_2_lpm);
    const p3 = c.pump_rate_3_lpm === null ? null : Number(c.pump_rate_3_lpm);
    const pTotal = c.pump_rate_total_lpm === null ? null : Number(c.pump_rate_total_lpm);
    let pumpsLpm = 0;
    if (pTotal !== null) {
      pumpsLpm = Math.max(0, pTotal);
    } else {
      if (p1 !== null) pumpsLpm += Math.max(0, p1);
      if (p2 !== null) pumpsLpm += Math.max(0, p2);
      if (p3 !== null) pumpsLpm += Math.max(0, p3);
    }
    if (pumpsLpm < pumpOnLpm && nominal !== null) {
      lastPumpOffDepth = nominal;
      lastPumpOffTimeMs = sampleTimeMs;
    }
    const pre =
      lastPumpOffDepth !== null &&
      lastPumpOffTimeMs !== null &&
      sampleTimeMs - lastPumpOffTimeMs <= maxLookMs
        ? lastPumpOffDepth
        : nominal;
    const sid = randomId("svy");
    const prov = {
      hasRawVectors: hasGb,
      hasTransmittedIncAzi: hasIncAzi,
      canonicalRowId: String(c.id),
      sequenceIndex: Number(c.sequence_index)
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
        String(c.id),
        eventTimeMs,
        nominal,
        pre,
        nominal,
        c.inc_deg === null ? null : Number(c.inc_deg),
        c.azi_deg === null ? null : Number(c.azi_deg),
        c.toolface_deg === null ? null : Number(c.toolface_deg),
        gx,
        gy,
        gz,
        bx,
        by,
        bz,
        Number(c.quality_flags ?? 0),
        JSON.stringify(prov)
      ]
    );
    const cid = randomId("svc");
    db.run(
      `INSERT INTO survey_components (id, survey_station_id, component_index, canonical_row_id, role)
       VALUES (?,?,?,?,?)`,
      [cid, sid, 0, String(c.id), hasGb ? "maggrav" : "inc_azi"]
    );
    stationIndex += 1;
    inserted += 1;
  }
  st.free();
  return inserted;
}
