import type { AppSettings, BHAConfig, ComputedRow, RawRow, SurveyDepthSettings } from "../data/types";

const LEGACY_BHA_ID = "bha-legacy-fallback";

/** Single BHA matching legacy root bitLeadM and sensorOrientation when bhaConfigs is absent. */
export function legacyBhaConfigsFromSettings(settings: AppSettings): BHAConfig[] {
  return [
    {
      id: LEGACY_BHA_ID,
      name: "BHA 1",
      bitLeadM: settings.bitLeadM,
      gammaLeadM: 0,
      motorBendDeg: null,
      toolMode: "flow-on",
      sensorOrientation: { ...settings.sensorOrientation },
      startMode: "datetime",
      startDateTime: undefined,
      startSidetrackNumber: 0
    }
  ];
}

export function updateFirstBhaBitLead(bitLeadM: number, settings: AppSettings): AppSettings {
  if (settings.bhaConfigs.length === 0) {
    return { ...settings, bitLeadM };
  }
  const next = settings.bhaConfigs.map((b, i) => (i === 0 ? { ...b, bitLeadM } : b));
  return { ...settings, bhaConfigs: next, bitLeadM };
}

export interface BHAWithStartRow extends BHAConfig {
  startRowIdx: number;
}

function pumpRateTotal(row: RawRow): number {
  if (row.pumpRateTotalLpm !== null) return Math.max(0, row.pumpRateTotalLpm);
  let total = 0;
  if (row.pumpRate1Lpm !== null) total += Math.max(0, row.pumpRate1Lpm);
  if (row.pumpRate2Lpm !== null) total += Math.max(0, row.pumpRate2Lpm);
  if (row.pumpRate3Lpm !== null) total += Math.max(0, row.pumpRate3Lpm);
  return total;
}

/** Parse row timestamp to epoch ms; invalid or empty falls back to row index ordering. */
export function parseRowTimeMs(timestamp: string, rowIndex: number): number {
  const t = timestamp.trim();
  if (t === "") return rowIndex * 1000;
  const ms = Date.parse(t);
  if (!Number.isFinite(ms)) return rowIndex * 1000;
  return ms;
}

export function firstRowIndexForSidetrack(sidetrackId: number, rows: Array<{ sidetrackId: number }>): number {
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].sidetrackId === sidetrackId) return i;
  }
  return rows.length;
}

export function resolveBHAStartRowIndex(
  bha: BHAConfig,
  rows: Array<{ timestamp: string; rowIndex: number; sidetrackId: number }>
): number {
  if (bha.startMode === "sidetrack") {
    const n = bha.startSidetrackNumber ?? 0;
    return firstRowIndexForSidetrack(n, rows);
  }
  const iso = bha.startDateTime?.trim() ?? "";
  if (iso === "") return 0;
  const targetMs = Date.parse(iso);
  if (!Number.isFinite(targetMs)) return 0;
  for (let i = 0; i < rows.length; i += 1) {
    const rowMs = parseRowTimeMs(rows[i].timestamp, rows[i].rowIndex);
    if (rowMs >= targetMs) return i;
  }
  return rows.length;
}

/**
 * Sort BHAs by dataset start row; equal starts keep array order (stable).
 */
export function sortBHAsByStartRow(configs: BHAConfig[], rows: ComputedRow[]): BHAWithStartRow[] {
  const decorated = configs.map((c, order) => ({
    config: c,
    startRowIdx: resolveBHAStartRowIndex(c, rows),
    order
  }));
  decorated.sort((a, b) => {
    if (a.startRowIdx !== b.startRowIdx) return a.startRowIdx - b.startRowIdx;
    return a.order - b.order;
  });
  const sorted = decorated.map((d) => ({ ...d.config, startRowIdx: d.startRowIdx }));
  if (sorted.length > 0 && sorted[0].startRowIdx > 0) {
    sorted[0] = { ...sorted[0], startRowIdx: 0 };
  }
  return sorted;
}

export function bhaForRowIndex(sorted: BHAWithStartRow[], rowIdx: number): BHAWithStartRow | null {
  if (sorted.length === 0) return null;
  let chosen: BHAWithStartRow | null = null;
  for (const b of sorted) {
    if (b.startRowIdx <= rowIdx) chosen = b;
    else break;
  }
  return chosen ?? sorted[0];
}

export type PumpDerivedState = "on" | "off" | "unknown";

/**
 * Flow from total pump rate with hysteresis. Unknown when no pump data at all.
 */
export function pumpFlowState(
  row: RawRow,
  prevDerived: PumpDerivedState,
  sd: SurveyDepthSettings
): PumpDerivedState {
  const onThr = sd.pumpOnLpm;
  const offThr = Math.min(sd.pumpOffLpm, onThr);
  const total = pumpRateTotal(row);
  const hasAny =
    row.pumpRateTotalLpm !== null ||
    row.pumpRate1Lpm !== null ||
    row.pumpRate2Lpm !== null ||
    row.pumpRate3Lpm !== null;
  if (!hasAny) return "unknown";
  if (prevDerived === "on") {
    return total <= offThr ? "off" : "on";
  }
  if (prevDerived === "off") {
    return total >= onThr ? "on" : "off";
  }
  return total >= onThr ? "on" : "off";
}

/** Forward-time pump/flow derived state per row (hysteresis). */
export function buildPumpFlowDerivedStates(rows: RawRow[], sd: SurveyDepthSettings): PumpDerivedState[] {
  const out: PumpDerivedState[] = [];
  let prev: PumpDerivedState = "unknown";
  for (const row of rows) {
    const next = pumpFlowState(row, prev, sd);
    out.push(next);
    prev = next;
  }
  return out;
}

export function resolveSurveyDepthM(
  rowIdx: number,
  rows: ComputedRow[],
  bha: BHAWithStartRow,
  settings: AppSettings,
  pumpDerived: PumpDerivedState[]
): number | null {
  const row = rows[rowIdx];
  const bit = row.bitDepthM;
  if (bit === null) return null;

  if (bha.toolMode === "flow-on" || bha.toolMode === "em") {
    return bit - bha.bitLeadM;
  }

  const sd = settings.surveyDepth;
  const maxLookMs = Math.max(0, sd.maxFlowOffLookbackMinutes) * 60_000;
  const surveyMs = parseRowTimeMs(row.timestamp, row.rowIndex);

  for (let j = rowIdx - 1; j >= 0; j -= 1) {
    const prev = rows[j];
    const prevMs = parseRowTimeMs(prev.timestamp, prev.rowIndex);
    if (surveyMs - prevMs > maxLookMs) break;

    if (pumpDerived[j] === "off" && prev.bitDepthM !== null) {
      return prev.bitDepthM - bha.bitLeadM;
    }
  }

  return bit - bha.bitLeadM;
}

export function gammaMdFromSurveyMd(md: number | null, bha: BHAWithStartRow): number | null {
  if (md === null) return null;
  return md - bha.gammaLeadM;
}
