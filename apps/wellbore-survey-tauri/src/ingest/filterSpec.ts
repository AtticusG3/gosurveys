/**
 * Concrete filtering / validation constants and rationale.
 * See docs/ingest/IMPLEMENTATION_BRIEF.md section 6 for full narrative.
 */

/** Exact duplicate: same session + dedup_key (content hash of mapped numeric tuple + time). */
export const DEDUP_EXACT = "dedup_exact_same_key";

/** Near-duplicate: same event second and all mapped numerics within epsilon. */
export const NEAR_DUP_EPSILON_M = 0.001;
export const NEAR_DUP_TIME_WINDOW_MS = 1000;
export const DEDUP_NEAR_COLLAPSE = "dedup_near_identical";

/** Malformed: non-finite after parse */
export const SANITISE_NON_FINITE = "sanitise_non_finite";

/** Implausible depth: negative or > 20 km (instrument garbage) */
export const MAX_PLAUSIBLE_DEPTH_M = 20_000;
export const VALIDATE_DEPTH_IMPLAUSIBLE = "validate_depth_implausible";

/** Implausible inc/azi */
export const VALIDATE_INC_RANGE = "validate_inc_out_of_range";
export const VALIDATE_AZI_RANGE = "validate_azi_out_of_range";

/** Drop rows with no usable time and no depth and no survey channels */
export const FILTER_EMPTY_TELEMETRY = "filter_no_signals";

/** WITS startup: first N seconds after session start, drop rows with only partial depth and no pumps/RPM */
export const WITS_WARMUP_MS = 3000;
export const FILTER_WITS_WARMUP_JUNK = "filter_wits_warmup_incomplete";

/** Out-of-order: retained but flagged; we sort deterministically instead of dropping */
export const ORDER_SORTED_BY_EVENT_TIME = "order_sorted_event_time";

/** Tie-break: sequence index, then source ordinal, then id */
export const TIE_BREAK = "seq_then_ordinal_then_id";

export function depthPlausible(d: number | null): boolean {
  if (d === null) return true;
  if (!Number.isFinite(d)) return false;
  return d >= 0 && d <= MAX_PLAUSIBLE_DEPTH_M;
}

export function incPlausible(d: number | null): boolean {
  if (d === null) return true;
  return d >= 0 && d <= 180;
}

export function aziPlausible(d: number | null): boolean {
  if (d === null) return true;
  return d >= 0 && d < 360;
}

export function hasAnyTelemetrySignal(row: {
  bitDepthM: number | null;
  holeDepthM: number | null;
  rpm: number | null;
  ropMPerHr: number | null;
  pumpRateTotalLpm: number | null;
  pumpRate1Lpm: number | null;
  pumpRate2Lpm: number | null;
  pumpRate3Lpm: number | null;
  gx: number | null;
  gy: number | null;
  gz: number | null;
  bx: number | null;
  by: number | null;
  bz: number | null;
  incDeg: number | null;
  aziDeg: number | null;
}): boolean {
  const pumps =
    row.pumpRateTotalLpm !== null ||
    row.pumpRate1Lpm !== null ||
    row.pumpRate2Lpm !== null ||
    row.pumpRate3Lpm !== null;
  return (
    row.bitDepthM !== null ||
    row.holeDepthM !== null ||
    row.rpm !== null ||
    row.ropMPerHr !== null ||
    pumps ||
    row.gx !== null ||
    row.gy !== null ||
    row.gz !== null ||
    row.bx !== null ||
    row.by !== null ||
    row.bz !== null ||
    row.incDeg !== null ||
    row.aziDeg !== null
  );
}
