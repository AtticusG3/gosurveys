import type { AppSettings, ComputedRow, RawRow, SensorOrientation } from "../data/types";
import {
  bhaForRowIndex,
  buildPumpFlowDerivedStates,
  gammaMdFromSurveyMd,
  legacyBhaConfigsFromSettings,
  resolveSurveyDepthM,
  sortBHAsByStartRow,
  type BHAWithStartRow
} from "./bhaSurvey";
import { computeMwdBatch, recalcChainFromAnchor } from "./bridgeClient";
import {
  computeNearBitIncOffset,
  impliedDlsDegPer30mBetweenStations,
  normalizeToolfaceDeg,
  projectNearBitToBit,
  resolveSlideDlsForNearBitProjection,
  solveIntermediateStationAtMd,
  type SurveyPoint
} from "./deadReckoning";
import { degToRad, radToDeg, NANOTESLA_PER_GAUSS } from "./units";
import { doglegAngleRad, projectTangentFromSurvey } from "./minimumCurvature";
import { buildRecalcLevels, serializeSidetrackTopology } from "./recalcLevels";

export interface ProcessResult {
  rows: ComputedRow[];
  errors: string[];
}

/** Max concurrent recalc-chain HTTP calls per topological level. */
const RECALC_PARALLEL_LIMIT = 12;

async function mapWithConcurrency<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const idx = i++;
      if (idx >= items.length) break;
      await fn(items[idx]);
    }
  });
  await Promise.all(workers);
}

export interface ComputeSurveysOptions {
  /** Pass2: parallel recalc only when this equals the current discovery topology signature. */
  matchTopologySignature?: string;
  /** When true, always use sequential recalc (tests / debugging). */
  forceSequentialRecalc?: boolean;
}

export interface ProcessRowsOptions {
  /** When true, sidetrack recalc always runs sequentially (for tests). */
  forceSequentialRecalc?: boolean;
}

interface SurveyCandidate {
  rowIdx: number;
  rowIndex: number;
  md: number;
  incDeg: number;
  aziDeg: number;
  tfDeg: number | null;
  source: "raw_mwd" | "fallback_inc_azi";
}

interface AcceptedSurvey extends SurveyCandidate {
  sidetrackId: number;
  tieOnRowIdx: number | null;
  parentSidetrackId: number | null;
  kickoffMd: number | null;
  isSidetrackKickoff: boolean;
}

interface SolvedSurvey {
  rowIdx: number;
  md: number;
  incDeg: number;
  aziDeg: number;
  tvd: number;
  ns: number;
  ew: number;
  vsec: number;
}

interface RotaryTendency {
  buildDegPer30m: number;
  turnDegPer30m: number;
}

interface InclinationFrameHysteresis {
  toGtfDeg: number;
  toMtfDeg: number;
}

interface NearBitSample {
  incDeg: number;
  sensorMd: number;
}

function collectSurveyHistoryForOffset(
  rows: ComputedRow[],
  solvedByRow: Map<number, SolvedSurvey>,
  uptoRowExclusive: number,
  sidetrackId: number
): SurveyPoint[] {
  const history: SurveyPoint[] = [];
  for (let idx = 0; idx < uptoRowExclusive; idx += 1) {
    const row = rows[idx];
    if (row.sidetrackId !== sidetrackId) continue;
    if (!row.surveyAccepted || row.isProjection) continue;
    const solved = solvedByRow.get(idx);
    if (!solved) continue;
    history.push({
      md: solved.md,
      incDeg: solved.incDeg,
      aziDeg: solved.aziDeg,
      nearBitIncDeg: row.nearBitIncDeg,
      toolfaceDeg: row.toolfaceDeg,
      rigState: row.rigState,
      rigSubState: row.rigSubState,
      isProjection: false
    });
  }
  return history;
}

interface RigStateDecision {
  state: ComputedRow["rigState"];
  subState: ComputedRow["rigSubState"];
  code: number;
  confidence: number;
  reason: string;
}

function normalizeAziDeg(v: number): number {
  let out = v % 360;
  if (out < 0) out += 360;
  return out;
}

function aziDiffDeg(a: number, b: number): number {
  const da = Math.abs(normalizeAziDeg(a) - normalizeAziDeg(b));
  return Math.min(da, 360 - da);
}

function signedAziDeltaDeg(a: number, b: number): number {
  let d = normalizeAziDeg(b) - normalizeAziDeg(a);
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return d;
}

function clampAbs(value: number, absLimit: number): number {
  if (absLimit <= 0) return 0;
  if (value > absLimit) return absLimit;
  if (value < -absLimit) return -absLimit;
  return value;
}

const STANDARD_GRAVITY_MPS2 = 9.80665;
const MILLIG_PER_G = 1000;
const SIDETRACK_MIN_DOGLEG_DEG = 1.0;
const SIDETRACK_MIN_LATERAL_M = 2.0;
const SIDETRACK_MIN_INC_DELTA_DEG = 0.75;
const SIDETRACK_MIN_AZI_DELTA_DEG = 3.0;
const SIDETRACK_PROBE_MIN_COUNT = 3;
const SIDETRACK_START_MAX_BIT_TO_HOLE_GAP_M = 13;
const SIDETRACK_START_MIN_HOLE_DEPTH_GAIN_M = 3;
const PUMP_ON_LPM = 200;
const RPM_ROTATING = 20;
const RPM_ROTARY_DRILLING = 45;
const ROP_DRILLING_M_PER_HR = 0.25;
const DEPTH_MOVE_M = 0.15;
const ON_BOTTOM_MARGIN_M = 1.5;
const OUT_OF_HOLE_DEPTH_M = 3;
/** Match survey dead-reckoning RPM band (see classifyRigState rotary threshold). */
const DEAD_RECKON_ROTATE_RPM_BELOW = RPM_ROTATING;
const DEAD_RECKON_ROTATE_RPM_ABOVE = RPM_ROTARY_DRILLING;
const TORQUE_ON_BOTTOM = 1;
const ROTARY_TENDENCY_MIN_DELTA_MD_M = 0.5;
const ROTARY_TENDENCY_MAX_DELTA_MD_M = 40;
const NEARBIT_INC_NEW_SAMPLE_EPS_DEG = 1e-3;

interface ProbeDivergence {
  mdDelta: number;
  incDeltaDeg: number;
  aziDeltaDeg: number;
  doglegDeg: number;
  estLateralM: number;
}

function boreDirectionVector(incDeg: number, aziDeg: number): { tvd: number; ns: number; ew: number } {
  const inc = degToRad(incDeg);
  const azi = degToRad(aziDeg);
  return {
    tvd: Math.cos(inc),
    ns: Math.sin(inc) * Math.cos(azi),
    ew: Math.sin(inc) * Math.sin(azi)
  };
}

function buildProbeDivergence(parent: SurveyCandidate, probe: SurveyCandidate): ProbeDivergence {
  const parentVec = boreDirectionVector(parent.incDeg, parent.aziDeg);
  const probeVec = boreDirectionVector(probe.incDeg, probe.aziDeg);
  const dot = parentVec.tvd * probeVec.tvd + parentVec.ns * probeVec.ns + parentVec.ew * probeVec.ew;
  const doglegRad = Math.acos(Math.max(-1, Math.min(1, dot)));
  const doglegDeg = radToDeg(doglegRad);
  const mdDelta = Math.max(0, probe.md - parent.md);
  const estLateralM = mdDelta * Math.sin(doglegRad);
  return {
    mdDelta,
    incDeltaDeg: Math.abs(probe.incDeg - parent.incDeg),
    aziDeltaDeg: aziDiffDeg(probe.aziDeg, parent.aziDeg),
    doglegDeg,
    estLateralM
  };
}

function isDivergentFromParent(divergence: ProbeDivergence): boolean {
  if (divergence.mdDelta <= 0) return false;
  const directionalBreak =
    divergence.doglegDeg >= SIDETRACK_MIN_DOGLEG_DEG &&
    divergence.estLateralM >= SIDETRACK_MIN_LATERAL_M;
  return (
    directionalBreak ||
    divergence.incDeltaDeg >= SIDETRACK_MIN_INC_DELTA_DEG ||
    divergence.aziDeltaDeg >= SIDETRACK_MIN_AZI_DELTA_DEG
  );
}

function canStartSidetrack(kickoffRow: ComputedRow, probeRows: ComputedRow[]): boolean {
  if (kickoffRow.rigState === "TRIPPING") return false;
  if (kickoffRow.bitDepthM === null || kickoffRow.holeDepthM === null) return false;
  if (Math.abs(kickoffRow.holeDepthM - kickoffRow.bitDepthM) > SIDETRACK_START_MAX_BIT_TO_HOLE_GAP_M) return false;
  if (probeRows.length < 2) return false;
  const firstHoleDepth = probeRows[0].holeDepthM;
  const lastHoleDepth = probeRows[probeRows.length - 1].holeDepthM;
  if (firstHoleDepth === null || lastHoleDepth === null) return false;
  return lastHoleDepth - firstHoleDepth >= SIDETRACK_START_MIN_HOLE_DEPTH_GAIN_M;
}

function lastTieOnFromSidetrackAncestry(
  sidetrackSurveys: Map<number, AcceptedSurvey[]>,
  sidetrackMeta: Map<number, { tieOnRowIdx: number | null; parentSidetrackId: number | null; kickoffMd: number | null }>,
  sidetrackId: number,
  md: number
): AcceptedSurvey | null {
  let cursor: number | null = sidetrackId;
  while (cursor !== null) {
    const track = sidetrackSurveys.get(cursor) ?? [];
    const tieOn = lastParentAtOrBelowMd(track, md);
    if (tieOn) return tieOn;
    const meta = sidetrackMeta.get(cursor);
    cursor = meta?.parentSidetrackId ?? null;
  }
  return null;
}

function lastParentAtOrBelowMd(parentTrack: AcceptedSurvey[], md: number): AcceptedSurvey | null {
  let tieOn: AcceptedSurvey | null = null;
  for (const survey of parentTrack) {
    if (survey.md <= md) {
      tieOn = survey;
    } else {
      break;
    }
  }
  return tieOn;
}

function toG(value: number, unit: AppSettings["qc"]["gravInputUnit"]): number {
  if (unit === "mps2") return value / STANDARD_GRAVITY_MPS2;
  if (unit === "milli-g") return value / 1000; // 1000 = 1g MWD convention
  return value;
}

function toGauss(value: number, unit: AppSettings["qc"]["magInputUnit"]): number {
  if (unit === "uT") {
    return value / 100;
  }
  if (unit === "nT") {
    return value / NANOTESLA_PER_GAUSS;
  }
  return value;
}

function rowHasNearBitIncAndToolface(row: ComputedRow): boolean {
  return (
    row.nearBitIncDeg !== null &&
    row.toolfaceDeg !== null &&
    Number.isFinite(row.nearBitIncDeg) &&
    Number.isFinite(row.toolfaceDeg)
  );
}

function resolveNearBitToBitM(row: ComputedRow): number | null {
  if (row.bitDepthM === null || row.md === null) return null;
  const d = row.bitDepthM - row.md;
  if (!Number.isFinite(d) || d <= 0) return null;
  return d;
}

function updateRollingSlideDls(
  rollingBySidetrack: Map<number, number>,
  sidetrackId: number,
  prev: SolvedSurvey | undefined,
  next: SolvedSurvey
): void {
  if (!prev) return;
  if (!(next.md > prev.md)) return;
  const observed = impliedDlsDegPer30mBetweenStations(prev, next);
  if (!Number.isFinite(observed) || observed <= 0) return;
  const prevRolling = rollingBySidetrack.get(sidetrackId);
  if (prevRolling === undefined) {
    rollingBySidetrack.set(sidetrackId, observed);
    return;
  }
  // EMA on observed survey-to-survey DLS to keep the fallback stable but responsive.
  const alpha = 0.3;
  rollingBySidetrack.set(sidetrackId, prevRolling * (1 - alpha) + observed * alpha);
}

function updateRollingRotaryTendency(
  rollingBySidetrack: Map<number, RotaryTendency>,
  sidetrackId: number,
  prev: SolvedSurvey | undefined,
  next: SolvedSurvey,
  maxBuildDegPer30m: number,
  maxTurnDegPer30m: number
): void {
  if (!prev) return;
  if (!(next.md > prev.md)) return;
  const dMd = next.md - prev.md;
  if (dMd < ROTARY_TENDENCY_MIN_DELTA_MD_M || dMd > ROTARY_TENDENCY_MAX_DELTA_MD_M) return;
  const observedBuild = ((next.incDeg - prev.incDeg) / dMd) * 30;
  const observedTurn = (signedAziDeltaDeg(prev.aziDeg, next.aziDeg) / dMd) * 30;
  if (!Number.isFinite(observedBuild) || !Number.isFinite(observedTurn)) return;
  const boundedBuild = clampAbs(observedBuild, maxBuildDegPer30m);
  const boundedTurn = clampAbs(observedTurn, maxTurnDegPer30m);
  const prevRolling = rollingBySidetrack.get(sidetrackId);
  if (!prevRolling) {
    rollingBySidetrack.set(sidetrackId, {
      buildDegPer30m: boundedBuild,
      turnDegPer30m: boundedTurn
    });
    return;
  }
  const alpha = 0.25;
  rollingBySidetrack.set(sidetrackId, {
    buildDegPer30m: clampAbs(prevRolling.buildDegPer30m * (1 - alpha) + boundedBuild * alpha, maxBuildDegPer30m),
    turnDegPer30m: clampAbs(prevRolling.turnDegPer30m * (1 - alpha) + boundedTurn * alpha, maxTurnDegPer30m)
  });
}

function inferredToolfaceFrame(
  prevSurveyIncDeg: number,
  thresholds: InclinationFrameHysteresis,
  lastFrame: "GTF" | "MTF" | undefined
): "GTF" | "MTF" {
  if (lastFrame === "GTF") {
    return prevSurveyIncDeg <= thresholds.toMtfDeg ? "MTF" : "GTF";
  }
  if (lastFrame === "MTF") {
    return prevSurveyIncDeg >= thresholds.toGtfDeg ? "GTF" : "MTF";
  }
  return prevSurveyIncDeg >= thresholds.toGtfDeg ? "GTF" : "MTF";
}

function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function pumpRateTotal(row: RawRow): number {
  if (row.pumpRateTotalLpm !== null) return Math.max(0, row.pumpRateTotalLpm);
  let total = 0;
  if (row.pumpRate1Lpm !== null) total += Math.max(0, row.pumpRate1Lpm);
  if (row.pumpRate2Lpm !== null) total += Math.max(0, row.pumpRate2Lpm);
  if (row.pumpRate3Lpm !== null) total += Math.max(0, row.pumpRate3Lpm);
  return total;
}

function classifyRigState(row: RawRow, prev: RawRow | null): RigStateDecision {
  const rpm = row.rpm ?? 0;
  const rop = row.ropMPerHr ?? 0;
  const torque = row.torque ?? 0;
  const pumpsLpm = pumpRateTotal(row);
  const rotating = rpm >= RPM_ROTATING;
  const pumpsOn = pumpsLpm >= PUMP_ON_LPM;
  const ropActive = rop >= ROP_DRILLING_M_PER_HR;
  const depthDelta = prev?.bitDepthM !== null && prev?.bitDepthM !== undefined && row.bitDepthM !== null
    ? row.bitDepthM - prev.bitDepthM
    : null;
  const moving = depthDelta !== null && Math.abs(depthDelta) >= DEPTH_MOVE_M;
  const descending = depthDelta !== null && depthDelta > DEPTH_MOVE_M;
  const ascending = depthDelta !== null && depthDelta < -DEPTH_MOVE_M;

  const offBottomM =
    row.holeDepthM !== null && row.bitDepthM !== null ? Math.max(0, row.holeDepthM - row.bitDepthM) : null;
  const onBottom = offBottomM !== null ? offBottomM <= ON_BOTTOM_MARGIN_M : ropActive;
  const outOfHole = row.bitDepthM !== null && row.bitDepthM <= OUT_OF_HOLE_DEPTH_M;

  let availableSignals = 0;
  if (row.bitDepthM !== null) availableSignals += 1;
  if (row.holeDepthM !== null) availableSignals += 1;
  if (row.rpm !== null) availableSignals += 1;
  if (row.ropMPerHr !== null) availableSignals += 1;
  if (row.torque !== null) availableSignals += 1;
  if (row.pumpRateTotalLpm !== null || row.pumpRate1Lpm !== null || row.pumpRate2Lpm !== null || row.pumpRate3Lpm !== null) {
    availableSignals += 1;
  }
  if (depthDelta !== null) availableSignals += 1;
  const baseConfidence = clamp01(0.2 + availableSignals * 0.09);

  if (outOfHole && !pumpsOn && !rotating && !ropActive) {
    return { state: "OUT_OF_HOLE", subState: "OOH_STANDBY", code: 19, confidence: clamp01(baseConfidence + 0.2), reason: "bit_depth_near_zero" };
  }

  if (onBottom && ropActive && (rotating || pumpsOn || torque >= TORQUE_ON_BOTTOM)) {
    if (rpm >= RPM_ROTARY_DRILLING) {
      return { state: "DRILLING", subState: "ROTARY_DRILLING", code: 1, confidence: clamp01(baseConfidence + 0.3), reason: "on_bottom_rop_rpm" };
    }
    return { state: "DRILLING", subState: "SLIDE_DRILLING", code: 2, confidence: clamp01(baseConfidence + 0.25), reason: "on_bottom_rop_pumps" };
  }

  if (moving && rotating && pumpsOn && !ropActive) {
    if (ascending) {
      return { state: "TRIPPING", subState: "BACKREAMING", code: 8, confidence: clamp01(baseConfidence + 0.2), reason: "moving_up_with_rotation_and_pumps" };
    }
    return { state: "TRIPPING", subState: "REAMING", code: 7, confidence: clamp01(baseConfidence + 0.2), reason: "moving_with_rotation_and_pumps" };
  }

  if (!onBottom && moving && !ropActive && !rotating) {
    if (descending) {
      return { state: "TRIPPING", subState: "TRIP_IN", code: 11, confidence: clamp01(baseConfidence + 0.25), reason: "off_bottom_descending" };
    }
    if (ascending) {
      return { state: "TRIPPING", subState: "TRIP_OUT", code: 12, confidence: clamp01(baseConfidence + 0.25), reason: "off_bottom_ascending" };
    }
  }

  if (pumpsOn && !moving && !ropActive) {
    if (onBottom) {
      return { state: "CIRCULATING", subState: "CIRCULATE_ON_BOTTOM", code: 5, confidence: clamp01(baseConfidence + 0.2), reason: "pumps_on_stationary_on_bottom" };
    }
    return { state: "CIRCULATING", subState: "CIRCULATE_OFF_BOTTOM", code: 6, confidence: clamp01(baseConfidence + 0.2), reason: "pumps_on_stationary_off_bottom" };
  }

  if (onBottom && !moving && !pumpsOn && !rotating) {
    const wasActive =
      prev !== null &&
      ((prev.rpm ?? 0) >= RPM_ROTATING || (prev.ropMPerHr ?? 0) >= ROP_DRILLING_M_PER_HR || pumpRateTotal(prev) >= PUMP_ON_LPM);
    return {
      state: "CONNECTION",
      subState: wasActive ? "CONNECTION_MAKE" : "CONNECTION_BREAK",
      code: 9,
      confidence: clamp01(baseConfidence + 0.15),
      reason: "on_bottom_static_no_rotation_no_flow"
    };
  }

  if (!onBottom && !moving && !pumpsOn && !rotating) {
    return { state: "OTHER", subState: "STATIC_IN_HOLE", code: 17, confidence: clamp01(baseConfidence + 0.1), reason: "off_bottom_static" };
  }

  return { state: "OTHER", subState: "UNKNOWN", code: 99, confidence: baseConfidence, reason: "signals_mixed_or_incomplete" };
}

function isSurveyStateAllowed(state: ComputedRow["rigState"]): boolean {
  return state !== "TRIPPING" && state !== "OUT_OF_HOLE";
}

function bootstrapBitLeadM(settings: AppSettings): number {
  const first = settings.bhaConfigs[0];
  if (first) return first.bitLeadM;
  return settings.bitLeadM;
}

async function computeSurveysFromPreparedRows(
  settings: AppSettings,
  out: ComputedRow[],
  errors: string[],
  sensorOrientationForRow: (rowIdx: number) => SensorOrientation = () => settings.sensorOrientation,
  options?: ComputeSurveysOptions
): Promise<{ topologySignature: string }> {
  const expectedGravMg = settings.qc.expectedGravMg;
  /** Same unit as SUCOP limits: nanotesla. Mag Input Unit applies only to raw Bx,By,Bz columns. */
  const expectedMagNt = settings.geomagnetic.bTotal;
  const expectedDipDeg = settings.geomagnetic.dipAngleDeg;
  const enableRawSensorSurveys = settings.enableRawSensorSurveys !== false;
  const enableFallbackSurveys = settings.enableFallbackSurveys !== false;

  const rawPresentRows = new Set<number>();
  const rawCandidates: Array<{ idx: number; gx: number; gy: number; gz: number; bx: number; by: number; bz: number }> = [];
  for (let i = 0; i < out.length; i += 1) {
    const row = out[i];
    if (row.gx === null || row.gy === null || row.gz === null || row.bx === null || row.by === null || row.bz === null) continue;
    rawPresentRows.add(i);

    const so = sensorOrientationForRow(i);
    const rawGx = row.gx! * so.gxSign;
    const rawGy = row.gy! * so.gySign;
    const rawGz = row.gz! * so.gzSign;
    const gx = toG(rawGx, settings.qc.gravInputUnit);
    const gy = toG(rawGy, settings.qc.gravInputUnit);
    const gz = toG(rawGz, settings.qc.gravInputUnit);
    const bx = toGauss(row.bx! * so.bxSign, settings.qc.magInputUnit);
    const by = toGauss(row.by! * so.bySign, settings.qc.magInputUnit);
    const bz = toGauss(row.bz! * so.bzSign, settings.qc.magInputUnit);

    // Store and QC gravity in drilling-standard milli-g (1000 = 1g).
    const gravTotalMg = Math.hypot(gx, gy, gz) * MILLIG_PER_G;
    const magTotalNt = Math.hypot(bx, by, bz) * NANOTESLA_PER_GAUSS;
    // Dip = angle between gravity and magnetic vectors (legacy QC / DipAngleBetweenVectorsRad).
    // Invariant to tool inclination; atan2(bz, hypot(bx,by)) would vary with well angle.
    const gt = Math.hypot(gx, gy, gz);
    const bt = Math.hypot(bx, by, bz);
    const dotOverMag =
      gt >= 1e-15 && bt >= 1e-15 ? (gx * bx + gy * by + gz * bz) / (gt * bt) : NaN;
    const dipRad = Number.isFinite(dotOverMag)
      ? Math.asin(Math.max(-1, Math.min(1, dotOverMag)))
      : NaN;
    const dipDeg = Number.isFinite(dipRad) ? radToDeg(dipRad) : NaN;

    row.gravTotalMg = gravTotalMg;
    row.magTotalNt = magTotalNt;
    row.dipDeg = dipDeg;

    const gravVal = gravTotalMg;
    const gravDelta = Math.abs(gravVal - expectedGravMg);
    const magDeltaNt = Math.abs(magTotalNt - expectedMagNt);
    const dipDeltaDeg = Number.isFinite(dipDeg)
      ? Math.abs(dipDeg - expectedDipDeg)
      : Infinity;
    row.qcDebug = `g${gravDelta.toFixed(1)} m${magDeltaNt.toFixed(0)} d${dipDeltaDeg.toFixed(2)}`;
    const gravOk = gravDelta <= settings.qc.gravToleranceMg;
    const magOk = magDeltaNt <= settings.qc.magToleranceNt;
    const dipOk = Number.isFinite(dipDeg) && dipDeltaDeg <= settings.qc.dipToleranceDeg;
    if (!gravOk || !magOk || !dipOk) {
      row.skipReason = "qc_out_of_range";
      const qcFailures: string[] = [];
      if (!gravOk) {
        qcFailures.push(
          `grav ${gravVal.toFixed(3)}milli-g d=${gravDelta.toFixed(3)} tol=${settings.qc.gravToleranceMg.toFixed(3)}`
        );
      }
      if (!magOk) {
        qcFailures.push(
          `mag ${magTotalNt.toFixed(1)}nT d=${magDeltaNt.toFixed(1)} tol=${settings.qc.magToleranceNt.toFixed(1)}`
        );
      }
      if (!dipOk) {
        qcFailures.push(
          `dip ${dipDeg.toFixed(3)}deg d=${dipDeltaDeg.toFixed(3)} tol=${settings.qc.dipToleranceDeg.toFixed(3)}`
        );
      }
      errors.push(`row ${row.rowIndex}: qc_out_of_range (${qcFailures.join(", ")})`);
      continue;
    }
    if (row.md === null || row.md <= 0) {
      row.skipReason = "md_nonpositive";
      continue;
    }
    if (!isSurveyStateAllowed(row.rigState)) {
      if (row.skipReason === "no_candidate") {
        row.skipReason = "rig_state_gated";
      }
      continue;
    }
    if (enableRawSensorSurveys) {
      rawCandidates.push({ idx: i, gx, gy, gz, bx, by, bz });
    }
  }

  const rawSolvedByIndex = new Map<number, {
    incDeg: number;
    aziDeg: number;
    tfDeg: number;
    gate: {
      mode: AppSettings["geomagnetic"]["sucopGate"]["mode"];
      allowSucop: boolean;
      nextState: "ENABLED" | "DISABLED";
      observability: number;
      predictedAxial: number;
      hasTotalFieldError: boolean;
      totalFieldError: number;
      hasAxialFieldError: boolean;
      axialFieldError: number;
      reasons: string[];
      disagreesLegacy: boolean;
    };
    bzCorrApplied: boolean;
  }>();
  let bridgeUnavailable = false;
  if (rawCandidates.length > 0) {
    try {
      const batch = await computeMwdBatch(
        settings,
        rawCandidates.map((c) => ({ gx: c.gx, gy: c.gy, gz: c.gz, bx: c.bx, by: c.by, bz: c.bz }))
      );
      for (let i = 0; i < rawCandidates.length; i += 1) {
        const solved = batch.results[i];
        if (!solved || batch.errors[i]) {
          if (batch.errors[i]) {
            errors.push(`row ${out[rawCandidates[i].idx].rowIndex}: mwd ${batch.errors[i]}`);
          }
          continue;
        }
        const gate = solved.gate;
        rawSolvedByIndex.set(rawCandidates[i].idx, solved);
        const targetRow = out[rawCandidates[i].idx];
        targetRow.sucopAllow = gate?.allowSucop;
        targetRow.sucopState = gate?.nextState;
        targetRow.sucopMode = gate?.mode;
        targetRow.sucopObservability = gate?.observability;
        targetRow.sucopPredictedAxialNt = gate?.predictedAxial;
        targetRow.sucopTotalFieldErrorNt = gate?.hasTotalFieldError ? gate.totalFieldError : null;
        targetRow.sucopAxialFieldErrorNt = gate?.hasAxialFieldError ? gate.axialFieldError : null;
        targetRow.sucopReasonCodes = (gate?.reasons ?? []).join("|");
        targetRow.sucopDisagreesLegacy = solved.gate.disagreesLegacy;
        targetRow.sucopBzCorrApplied = solved.bzCorrApplied;
        if (gate?.disagreesLegacy) {
          errors.push(`row ${out[rawCandidates[i].idx].rowIndex}: sucop_gate_disagrees_legacy mode=${gate.mode}`);
        }
      }
    } catch (err) {
      bridgeUnavailable = true;
      errors.push(`bridge_unreachable ${settings.bridgeUrl} (check bridge process and CORS)`);
      errors.push(`mwd_batch ${String(err)}`);
    }
  }

  const candidatesByRow = new Map<number, SurveyCandidate>();
  let lastFallbackInc: number | null = null;
  let lastFallbackAzi: number | null = null;
  for (let i = 0; i < out.length; i += 1) {
    const row = out[i];
    if (row.md === null || row.md <= 0) {
      if (row.md !== null && row.md <= 0 && row.skipReason === "no_candidate") {
        row.skipReason = "md_nonpositive";
      }
      continue;
    }
    if (!isSurveyStateAllowed(row.rigState)) {
      if (row.skipReason === "no_candidate") {
        row.skipReason = "rig_state_gated";
      }
      lastFallbackInc = null;
      lastFallbackAzi = null;
      continue;
    }
    const rawSolved = rawSolvedByIndex.get(i);
    if (rawSolved) {
      candidatesByRow.set(i, {
        rowIdx: i,
        rowIndex: row.rowIndex,
        md: row.md,
        incDeg: rawSolved.incDeg,
        aziDeg: rawSolved.aziDeg,
        tfDeg: rawSolved.tfDeg,
        source: "raw_mwd"
      });
      lastFallbackInc = null;
      lastFallbackAzi = null;
      continue;
    }
    if (enableRawSensorSurveys && rawPresentRows.has(i)) {
      if (row.skipReason === "no_candidate") {
        row.skipReason = "raw_present_no_solution";
      }
      lastFallbackInc = null;
      lastFallbackAzi = null;
      continue;
    }
    if (enableFallbackSurveys && row.incDeg !== null && row.aziDeg !== null) {
      const incChanged = lastFallbackInc === null || Math.abs(row.incDeg - lastFallbackInc) > 0.005;
      const aziChanged = lastFallbackAzi === null || aziDiffDeg(row.aziDeg, lastFallbackAzi) > 0.005;
      lastFallbackInc = row.incDeg;
      lastFallbackAzi = row.aziDeg;
      if (incChanged || aziChanged) {
        candidatesByRow.set(i, {
          rowIdx: i,
          rowIndex: row.rowIndex,
          md: row.md,
          incDeg: row.incDeg,
          aziDeg: row.aziDeg,
          tfDeg: row.toolfaceDeg,
          source: "fallback_inc_azi"
        });
      }
    }
  }

  const sidetrackSurveys = new Map<number, AcceptedSurvey[]>();
  sidetrackSurveys.set(0, []);
  const sidetrackMeta = new Map<number, { tieOnRowIdx: number | null; parentSidetrackId: number | null; kickoffMd: number | null }>();
  sidetrackMeta.set(0, { tieOnRowIdx: null, parentSidetrackId: null, kickoffMd: null });
  let currentSidetrack = 0;
  let lastAccepted: AcceptedSurvey | null = null;
  let sidetrackProbe: SurveyCandidate[] = [];

  for (let i = 0; i < out.length; i += 1) {
    out[i].sidetrackId = currentSidetrack;
    const candidate = candidatesByRow.get(i);
    if (!candidate) continue;

    const acceptIntoCurrent = (): void => {
      const meta = sidetrackMeta.get(currentSidetrack) ?? { tieOnRowIdx: null, parentSidetrackId: null, kickoffMd: null };
      const accepted: AcceptedSurvey = {
        ...candidate,
        sidetrackId: currentSidetrack,
        tieOnRowIdx: meta.tieOnRowIdx,
        parentSidetrackId: meta.parentSidetrackId,
        kickoffMd: meta.kickoffMd,
        isSidetrackKickoff: false
      };
      if (!sidetrackSurveys.has(currentSidetrack)) sidetrackSurveys.set(currentSidetrack, []);
      sidetrackSurveys.get(currentSidetrack)?.push(accepted);
      out[i].surveyAccepted = true;
      out[i].surveySkipped = false;
      out[i].skipReason = null;
      out[i].surveySource = candidate.source;
      out[i].sidetrackId = currentSidetrack;
      out[i].tieOnRowIdx = accepted.tieOnRowIdx;
      out[i].parentSidetrackId = accepted.parentSidetrackId;
      out[i].kickoffMd = accepted.kickoffMd;
      out[i].isSidetrackKickoff = false;
      out[i].incComputedDeg = candidate.incDeg;
      out[i].aziComputedDeg = candidate.aziDeg;
      out[i].tfComputedDeg = candidate.tfDeg;
      lastAccepted = accepted;
      sidetrackProbe = [];
    };

    if (!lastAccepted) {
      acceptIntoCurrent();
      continue;
    }

    if (candidate.md > lastAccepted.md) {
      const closeRepeat =
        candidate.md-lastAccepted.md <= 8 &&
        Math.abs(candidate.incDeg - lastAccepted.incDeg) <= 0.1 &&
        aziDiffDeg(candidate.aziDeg, lastAccepted.aziDeg) <= 0.1;

      if (closeRepeat) {
        out[i].surveyAccepted = false;
        out[i].surveySkipped = true;
        out[i].skipReason = "repeat_within_8m";
        out[i].surveySource = candidate.source;
        out[i].incComputedDeg = lastAccepted.incDeg;
        out[i].aziComputedDeg = lastAccepted.aziDeg;
        out[i].tfComputedDeg = lastAccepted.tfDeg;
        continue;
      }
      acceptIntoCurrent();
      continue;
    }

    // Potential sidetrack: backward/equal MD candidate. Keep as resurvey until branch evidence is strong enough.
    out[i].surveySource = candidate.source;
    out[i].surveySkipped = true;
    out[i].surveyAccepted = false;
    out[i].skipReason = "resurvey_or_sidetrack_probe";
    if (sidetrackProbe.length === 0) {
      sidetrackProbe.push(candidate);
    } else {
      const lastProbe = sidetrackProbe[sidetrackProbe.length - 1];
      if (candidate.md > lastProbe.md) {
        sidetrackProbe.push(candidate);
      } else {
        sidetrackProbe = [candidate];
      }
    }

    if (sidetrackProbe.length >= SIDETRACK_PROBE_MIN_COUNT) {
      const parentSidetrack = currentSidetrack;
      const newSidetrack = currentSidetrack + 1;
      const kickoffProbe = sidetrackProbe[0];
      const kickoffRow = out[kickoffProbe.rowIdx];
      const probeRows = sidetrackProbe.map((probe) => out[probe.rowIdx]);
      if (!canStartSidetrack(kickoffRow, probeRows)) {
        for (const probe of sidetrackProbe) {
          out[probe.rowIdx].skipReason = "sidetrack_start_gated";
          out[probe.rowIdx].incComputedDeg = lastAccepted.incDeg;
          out[probe.rowIdx].aziComputedDeg = lastAccepted.aziDeg;
          out[probe.rowIdx].tfComputedDeg = lastAccepted.tfDeg;
        }
        sidetrackProbe = [];
        continue;
      }
      const kickoffMd = kickoffProbe.md;
      const tieOn = lastTieOnFromSidetrackAncestry(sidetrackSurveys, sidetrackMeta, parentSidetrack, kickoffMd);
      if (!tieOn) {
        const lastProbe = sidetrackProbe[sidetrackProbe.length - 1];
        for (const probe of sidetrackProbe) {
          out[probe.rowIdx].skipReason = "resurvey_artifact_no_tie_on";
        }
        errors.push(
          `sidetrack_probe_rejected_no_tie_on parent_sidetrack=${parentSidetrack} kickoff_md=${kickoffMd.toFixed(3)} first_row=${sidetrackProbe[0].rowIndex} last_row=${lastProbe.rowIndex}`
        );
        sidetrackProbe = [];
        continue;
      }
      const kickoffAndAfter = sidetrackProbe;

      currentSidetrack = newSidetrack;
      sidetrackSurveys.set(currentSidetrack, []);
      sidetrackMeta.set(currentSidetrack, {
        tieOnRowIdx: tieOn.rowIdx,
        parentSidetrackId: parentSidetrack,
        kickoffMd
      });
      for (const probe of kickoffAndAfter) {
        const accepted: AcceptedSurvey = {
          ...probe,
          sidetrackId: currentSidetrack,
          tieOnRowIdx: tieOn.rowIdx,
          parentSidetrackId: parentSidetrack,
          kickoffMd,
          isSidetrackKickoff: probe.rowIdx === kickoffProbe.rowIdx
        };
        sidetrackSurveys.get(currentSidetrack)?.push(accepted);
        out[probe.rowIdx].sidetrackId = currentSidetrack;
        out[probe.rowIdx].surveyAccepted = true;
        out[probe.rowIdx].surveySkipped = false;
        out[probe.rowIdx].skipReason = null;
        out[probe.rowIdx].surveySource = probe.source;
        out[probe.rowIdx].tieOnRowIdx = accepted.tieOnRowIdx;
        out[probe.rowIdx].parentSidetrackId = accepted.parentSidetrackId;
        out[probe.rowIdx].kickoffMd = accepted.kickoffMd;
        out[probe.rowIdx].isSidetrackKickoff = accepted.isSidetrackKickoff;
        out[probe.rowIdx].incComputedDeg = probe.incDeg;
        out[probe.rowIdx].aziComputedDeg = probe.aziDeg;
        out[probe.rowIdx].tfComputedDeg = probe.tfDeg;
      }
      lastAccepted = sidetrackSurveys.get(currentSidetrack)?.at(-1) ?? null;
      sidetrackProbe = [];
    } else {
      out[i].incComputedDeg = lastAccepted.incDeg;
      out[i].aziComputedDeg = lastAccepted.aziDeg;
      out[i].tfComputedDeg = lastAccepted.tfDeg;
    }
  }

  const topologySignature = serializeSidetrackTopology(sidetrackMeta, sidetrackSurveys);
  const levels = buildRecalcLevels(out, sidetrackMeta, sidetrackSurveys);
  const topologyMatchesPass =
    options?.matchTopologySignature === undefined || options.matchTopologySignature === topologySignature;
  const useParallelRecalc =
    levels !== null && topologyMatchesPass && !options?.forceSequentialRecalc;

  const solvedByRow = new Map<number, SolvedSurvey>();
  const sortedSidetrackIds = [...sidetrackSurveys.keys()].sort((a, b) => a - b);

  const processOneSidetrack = async (sidetrackId: number): Promise<void> => {
    const surveys = sidetrackSurveys.get(sidetrackId) ?? [];
    if (surveys.length === 0) return;

    let anchor = {
      md: settings.anchor.md,
      inc: settings.anchor.incDeg,
      azi: settings.anchor.aziDeg,
      tvd: settings.anchor.tvd,
      ns: settings.anchor.ns,
      ew: settings.anchor.ew,
      vsec: 0
    };
    const meta = sidetrackMeta.get(sidetrackId) ?? { tieOnRowIdx: null, parentSidetrackId: null, kickoffMd: null };
    const tieOnRowIdx = meta.tieOnRowIdx;
    if (sidetrackId > 0 && tieOnRowIdx === null) {
      errors.push(
        `sidetrack_${sidetrackId}_tie_on_unresolved parent_sidetrack=${meta.parentSidetrackId ?? -1} kickoff_md=${
          meta.kickoffMd !== null ? meta.kickoffMd.toFixed(3) : "unknown"
        }`
      );
    }
    if (tieOnRowIdx !== null) {
      const tied = solvedByRow.get(tieOnRowIdx);
      if (tied) {
        anchor = {
          md: tied.md,
          inc: tied.incDeg,
          azi: tied.aziDeg,
          tvd: tied.tvd,
          ns: tied.ns,
          ew: tied.ew,
          vsec: tied.vsec
        };
      } else {
        errors.push(
          `sidetrack_${sidetrackId}_tie_on_not_solved row_idx=${tieOnRowIdx} kickoff_md=${
            meta.kickoffMd !== null ? meta.kickoffMd.toFixed(3) : "unknown"
          }`
        );
      }
    }

    let hasNonIncreasingMd = false;
    for (let i = 1; i < surveys.length; i += 1) {
      if (surveys[i].md <= surveys[i - 1].md) {
        hasNonIncreasingMd = true;
        errors.push(
          `sidetrack_${sidetrackId}_nonincreasing_md prev_row_idx=${surveys[i - 1].rowIdx} row_idx=${surveys[i].rowIdx} prev_md=${surveys[
            i - 1
          ].md.toFixed(3)} md=${surveys[i].md.toFixed(3)}`
        );
        break;
      }
    }
    if (hasNonIncreasingMd) {
      return;
    }
    if (surveys[0].md <= anchor.md) {
      errors.push(
        `sidetrack_${sidetrackId}_first_survey_not_after_anchor first_row_idx=${surveys[0].rowIdx} first_md=${surveys[0].md.toFixed(3)} anchor_md=${anchor.md.toFixed(3)}`
      );
      return;
    }

    if (bridgeUnavailable) {
      errors.push(`sidetrack_${sidetrackId} skipped bridge unavailable`);
      return;
    }

    try {
      const solved = await recalcChainFromAnchor(
        settings,
        surveys.map((s) => ({
          md: s.md,
          inc: s.incDeg,
          azi: s.aziDeg
        })),
        {
          md: anchor.md,
          inc: anchor.inc,
          azi: anchor.azi,
          tvd: anchor.tvd,
          ns: anchor.ns,
          ew: anchor.ew,
          vSec: anchor.vsec
        }
      );

      for (let i = 0; i < surveys.length; i += 1) {
        const s = surveys[i];
        const solvedStation = solved[i];
        if (!solvedStation) continue;
        solvedByRow.set(s.rowIdx, {
          rowIdx: s.rowIdx,
          md: solvedStation.md,
          incDeg: solvedStation.inc,
          aziDeg: solvedStation.azi,
          tvd: solvedStation.tvd ?? 0,
          ns: solvedStation.ns ?? 0,
          ew: solvedStation.ew ?? 0,
          vsec: solvedStation.vSec ?? 0
        });
      }
    } catch (err) {
      errors.push(`sidetrack_${sidetrackId}_recalc ${String(err)}`);
    }
  };

  if (useParallelRecalc && levels !== null) {
    for (const level of levels) {
      await mapWithConcurrency(level, RECALC_PARALLEL_LIMIT, (sidetrackId) => processOneSidetrack(sidetrackId));
    }
  } else {
    for (const sidetrackId of sortedSidetrackIds) {
      await processOneSidetrack(sidetrackId);
    }
  }

  // Fill coordinates: accepted surveys use solved coordinates; non-survey rows project live from rolling known states.
  const lastSolvedBySidetrack = new Map<number, SolvedSurvey>();
  const lastProjectionBaseBySidetrack = new Map<number, SolvedSurvey>();
  const lastBitProjectionBySidetrack = new Map<number, SolvedSurvey>();
  const lastAcceptedNearBitBySidetrack = new Map<number, NearBitSample>();
  const rollingSlideDlsBySidetrack = new Map<number, number>();
  const rollingRotaryBySidetrack = new Map<number, RotaryTendency>();
  const lastToolfaceFrameBySidetrack = new Map<number, "GTF" | "MTF">();
  const lastMdBySidetrack = new Map<number, number>();
  const frameThresholds: InclinationFrameHysteresis = {
    toGtfDeg: settings.nearBitProjection.toolfaceSwitchToGtfIncDeg,
    toMtfDeg: Math.min(
      settings.nearBitProjection.toolfaceSwitchToMtfIncDeg,
      settings.nearBitProjection.toolfaceSwitchToGtfIncDeg
    )
  };
  lastMdBySidetrack.set(0, settings.anchor.md);
  for (const [sidetrackId, meta] of sidetrackMeta.entries()) {
    if (sidetrackId === 0 || meta.tieOnRowIdx === null) continue;
    const tied = solvedByRow.get(meta.tieOnRowIdx);
    if (tied) {
      lastMdBySidetrack.set(sidetrackId, tied.md);
    }
  }
  for (let i = 0; i < out.length; i += 1) {
    const solved = solvedByRow.get(i);
    if (solved) {
      updateRollingSlideDls(rollingSlideDlsBySidetrack, out[i].sidetrackId, lastSolvedBySidetrack.get(out[i].sidetrackId), solved);
      updateRollingRotaryTendency(
        rollingRotaryBySidetrack,
        out[i].sidetrackId,
        lastBitProjectionBySidetrack.get(out[i].sidetrackId) ?? lastProjectionBaseBySidetrack.get(out[i].sidetrackId),
        solved,
        settings.nearBitProjection.maxRotaryBuildDegPer30m,
        settings.nearBitProjection.maxRotaryTurnDegPer30m
      );
      out[i].incComputedDeg = solved.incDeg;
      out[i].aziComputedDeg = solved.aziDeg;
      out[i].tvd = solved.tvd;
      out[i].ns = solved.ns;
      out[i].ew = solved.ew;
      out[i].vsec = solved.vsec;
      const prevMd = lastMdBySidetrack.get(out[i].sidetrackId);
      out[i].cl = prevMd !== undefined && solved.md >= prevMd ? solved.md - prevMd : null;
      lastMdBySidetrack.set(out[i].sidetrackId, solved.md);
      lastSolvedBySidetrack.set(out[i].sidetrackId, solved);
      lastProjectionBaseBySidetrack.set(out[i].sidetrackId, solved);
      lastBitProjectionBySidetrack.set(out[i].sidetrackId, solved);
      continue;
    }

    const md = out[i].md;
    const base = lastProjectionBaseBySidetrack.get(out[i].sidetrackId) ?? lastSolvedBySidetrack.get(out[i].sidetrackId);
    if (md !== null && base && out[i].rigState === "DRILLING") {
      const nearBitInc = out[i].nearBitIncDeg;
      const prevNearBit = lastAcceptedNearBitBySidetrack.get(out[i].sidetrackId);
      const nearBitToBitM = resolveNearBitToBitM(out[i]);
      const bitMd = out[i].bitDepthM;
      const sensorMd = bitMd !== null && nearBitToBitM !== null ? bitMd - nearBitToBitM : null;
      const hasNearBitValue = nearBitInc !== null && Number.isFinite(nearBitInc);
      const hasNewNearBitInc =
        hasNearBitValue &&
        (prevNearBit === undefined || Math.abs(nearBitInc - prevNearBit.incDeg) > NEARBIT_INC_NEW_SAMPLE_EPS_DEG);
      const nearBitRateOk = (() => {
        if (!hasNearBitValue) return false;
        if (!hasNewNearBitInc) return true;
        if (!prevNearBit) return true;
        if (sensorMd === null || sensorMd <= prevNearBit.sensorMd) return false;
        const rate = (Math.abs(nearBitInc - prevNearBit.incDeg) / (sensorMd - prevNearBit.sensorMd)) * 30;
        return Number.isFinite(rate) && rate <= settings.nearBitProjection.maxNearBitIncRateDegPer30m;
      })();
      const nearBitEligible =
        settings.nearBitProjection.enabled &&
        hasNewNearBitInc &&
        nearBitRateOk &&
        rowHasNearBitIncAndToolface(out[i]) &&
        nearBitToBitM !== null &&
        nearBitToBitM <= settings.nearBitProjection.maxNearBitToBitM &&
        bitMd !== null &&
        bitMd > md &&
        sensorMd !== null &&
        sensorMd >= base.md;

      if (nearBitEligible) {
        const historicalSurveyPoints = collectSurveyHistoryForOffset(out, solvedByRow, i, out[i].sidetrackId);
        const nearBitIncOffsetDeg = computeNearBitIncOffset(out[i].toolfaceDeg!, sensorMd!, historicalSurveyPoints);
        const adjustedNearBitIncDeg = out[i].nearBitIncDeg! + nearBitIncOffsetDeg;
        const sensorStation = solveIntermediateStationAtMd(
          base,
          sensorMd,
          settings.vsaDeg
        );
        const dlsSlide = resolveSlideDlsForNearBitProjection(
          sensorStation,
          bitMd!,
          adjustedNearBitIncDeg,
          rollingSlideDlsBySidetrack.get(out[i].sidetrackId) ?? settings.nearBitProjection.defaultSlideDlsDegPer30m
        );
        const prevSurveyIncDeg = lastSolvedBySidetrack.get(out[i].sidetrackId)?.incDeg ?? base.incDeg;
        const toolfaceFrame = inferredToolfaceFrame(
          prevSurveyIncDeg,
          frameThresholds,
          lastToolfaceFrameBySidetrack.get(out[i].sidetrackId)
        );
        lastToolfaceFrameBySidetrack.set(out[i].sidetrackId, toolfaceFrame);
        const rotary = rollingRotaryBySidetrack.get(out[i].sidetrackId);
        const normalizedTfDeg = normalizeToolfaceDeg(out[i].toolfaceDeg!, toolfaceFrame);
        const p = projectNearBitToBit(sensorStation, bitMd!, settings.vsaDeg, {
          nearBitIncDeg: adjustedNearBitIncDeg,
          toolfaceDeg: out[i].toolfaceDeg!,
          rpm: out[i].rpm,
          dlsSlideDegPer30m: dlsSlide,
          nearBitToBitM: nearBitToBitM!,
          toolfaceFrame,
          holdAziDeg: base.aziDeg,
          rotaryBuildDegPer30m: clampAbs(rotary?.buildDegPer30m ?? 0, settings.nearBitProjection.maxRotaryBuildDegPer30m),
          rotaryTurnDegPer30m: clampAbs(rotary?.turnDegPer30m ?? 0, settings.nearBitProjection.maxRotaryTurnDegPer30m),
          rotateRpmBelow: DEAD_RECKON_ROTATE_RPM_BELOW,
          rotateRpmAbove: DEAD_RECKON_ROTATE_RPM_ABOVE
        });
        out[i].tvd = p.tvd;
        out[i].ns = p.ns;
        out[i].ew = p.ew;
        out[i].vsec = p.vsec;
        out[i].incComputedDeg = p.incDeg;
        out[i].aziComputedDeg = p.aziDeg;
        out[i].projFrameUsed = toolfaceFrame;
        out[i].projToolfaceUsedDeg = normalizedTfDeg;
        out[i].projIncOffsetDeg = nearBitIncOffsetDeg;
        const beta = doglegAngleRad(
          degToRad(sensorStation.incDeg),
          degToRad(sensorStation.aziDeg),
          degToRad(p.incDeg),
          degToRad(p.aziDeg)
        );
        out[i].projDlsDegPer30m = bitMd! > sensorStation.md ? radToDeg(beta) * (30 / (bitMd! - sensorStation.md)) : 0;
        const wb = projectTangentFromSurvey(base, bitMd!, settings.vsaDeg);
        out[i].deltaTvdWellboreM = p.tvd - wb.tvd;
        out[i].deltaNsWellboreM = p.ns - wb.ns;
        out[i].deltaEwWellboreM = p.ew - wb.ew;
        out[i].deltaVsecWellboreM = p.vsec - wb.vsec;
        lastAcceptedNearBitBySidetrack.set(out[i].sidetrackId, { incDeg: nearBitInc!, sensorMd: sensorMd! });
        out[i].isProjection = true;
        const prevMd = lastMdBySidetrack.get(out[i].sidetrackId);
        out[i].cl = prevMd !== undefined ? md - prevMd : null;
        lastMdBySidetrack.set(out[i].sidetrackId, md);
        const projectedSensorBase: SolvedSurvey = {
          rowIdx: out[i].rowIndex,
          md: sensorMd!,
          incDeg: sensorStation.incDeg,
          aziDeg: sensorStation.aziDeg,
          tvd: sensorStation.tvd,
          ns: sensorStation.ns,
          ew: sensorStation.ew,
          vsec: sensorStation.vsec
        };
        const projectedBitBase: SolvedSurvey = {
          rowIdx: out[i].rowIndex,
          md: bitMd!,
          incDeg: p.incDeg,
          aziDeg: p.aziDeg,
          tvd: p.tvd,
          ns: p.ns,
          ew: p.ew,
          vsec: p.vsec
        };
        updateRollingRotaryTendency(
          rollingRotaryBySidetrack,
          out[i].sidetrackId,
          lastBitProjectionBySidetrack.get(out[i].sidetrackId) ?? base,
          projectedBitBase,
          settings.nearBitProjection.maxRotaryBuildDegPer30m,
          settings.nearBitProjection.maxRotaryTurnDegPer30m
        );
        lastProjectionBaseBySidetrack.set(out[i].sidetrackId, projectedSensorBase);
        lastBitProjectionBySidetrack.set(out[i].sidetrackId, projectedBitBase);
      }
    }
  }
  return { topologySignature };
}

function buildPreparedRows(settings: AppSettings, rows: RawRow[], bitLeadM: number): ComputedRow[] {
  return rows.map((row) => ({
    ...row,
    md: row.bitDepthM === null ? null : row.bitDepthM - bitLeadM,
    gammaMd: null,
    bhaId: null,
    cl: null,
    surveySkipped: true,
    skipReason: "no_candidate",
    surveySource: "none",
    surveyAccepted: false,
    isProjection: false,
    sidetrackId: 0,
    tieOnRowIdx: null,
    parentSidetrackId: null,
    kickoffMd: null,
    isSidetrackKickoff: false,
    gravTotalMg: null,
    magTotalNt: null,
    dipDeg: null,
    qcDebug: null,
    sucopAllow: null,
    sucopState: null,
    sucopMode: null,
    sucopObservability: null,
    sucopPredictedAxialNt: null,
    sucopTotalFieldErrorNt: null,
    sucopAxialFieldErrorNt: null,
    sucopReasonCodes: null,
    sucopDisagreesLegacy: null,
    sucopBzCorrApplied: null,
    incComputedDeg: null,
    aziComputedDeg: null,
    tfComputedDeg: null,
    projFrameUsed: null,
    projToolfaceUsedDeg: null,
    projDlsDegPer30m: null,
    projIncOffsetDeg: null,
    deltaTvdWellboreM: null,
    deltaNsWellboreM: null,
    deltaEwWellboreM: null,
    deltaVsecWellboreM: null,
    tvd: null,
    ns: null,
    ew: null,
    vsec: null,
    rigState: "OTHER",
    rigSubState: "UNKNOWN",
    rigStateCode: 99,
    rigStateConfidence: 0,
    rigStateReason: "not_classified"
  }));
}

function classifyRigStates(out: ComputedRow[]): void {
  for (let i = 0; i < out.length; i += 1) {
    const prev = i > 0 ? out[i - 1] : null;
    const rig = classifyRigState(out[i], prev);
    out[i].rigState = rig.state;
    out[i].rigSubState = rig.subState;
    out[i].rigStateCode = rig.code;
    out[i].rigStateConfidence = rig.confidence;
    out[i].rigStateReason = rig.reason;
  }
}

export async function processRows(
  settings: AppSettings,
  rows: RawRow[],
  opts?: ProcessRowsOptions
): Promise<ProcessResult> {
  const errors: string[] = [];
  const bitLeadBootstrap = bootstrapBitLeadM(settings);
  const pass1 = buildPreparedRows(settings, rows, bitLeadBootstrap);
  classifyRigStates(pass1);
  const pass1Errors: string[] = [];
  const { topologySignature: topologyPass1 } = await computeSurveysFromPreparedRows(settings, pass1, pass1Errors, undefined, {
    forceSequentialRecalc: opts?.forceSequentialRecalc
  });

  const bhaList = settings.bhaConfigs.length > 0 ? settings.bhaConfigs : legacyBhaConfigsFromSettings(settings);
  const sortedBhas = sortBHAsByStartRow(bhaList, pass1);
  const pumpDerived = buildPumpFlowDerivedStates(rows, settings.surveyDepth);

  const pass2 = buildPreparedRows(settings, rows, bitLeadBootstrap);
  classifyRigStates(pass2);
  for (let i = 0; i < pass2.length; i += 1) {
    pass2[i].sidetrackId = pass1[i].sidetrackId;
  }

  const bhaByRowIdx: (BHAWithStartRow | undefined)[] = [];
  for (let i = 0; i < pass2.length; i += 1) {
    const bha = bhaForRowIndex(sortedBhas, i);
    if (!bha) continue;
    bhaByRowIdx[i] = bha;
    pass2[i].bhaId = bha.id;
    pass2[i].md = resolveSurveyDepthM(i, pass2, bha, settings, pumpDerived);
    pass2[i].gammaMd = gammaMdFromSurveyMd(pass2[i].md, bha);
  }

  const soForRow = (rowIdx: number): SensorOrientation => {
    const b = bhaByRowIdx[rowIdx];
    return b?.sensorOrientation ?? settings.sensorOrientation;
  };

  await computeSurveysFromPreparedRows(settings, pass2, errors, soForRow, {
    matchTopologySignature: topologyPass1,
    forceSequentialRecalc: opts?.forceSequentialRecalc
  });
  return { rows: pass2, errors };
}
