/**
 * deriveRealtimeSignals: canonical preprocessing layer (canonical_trajectory_projection_definitions.txt sec 4).
 * Builds DerivedRealtimeSignals from a RealtimeWindow (recent rows) and survey anchor for AdvanceMD.
 */

import type { ComputedRow } from "../data/types";
import { parseRowTimeMs } from "./bhaSurvey";
import { degToRad, radToDeg } from "./units";

export type QualityFlag = "GOOD" | "USABLE" | "DEGRADED" | "STALE" | "INVALID" | "MISSING";

export type RigStateDerived =
  | "DRILLING_SLIDE"
  | "DRILLING_ROTATE"
  | "DRILLING_UNKNOWN"
  | "OFF_BOTTOM"
  | "CONNECTION"
  | "REAMING"
  | "TRIPPING"
  | "UNKNOWN";

export interface SignalMeta {
  source: string;
  sampleTimeMs: number;
  receivedTimeMs?: number;
  quality: QualityFlag;
  freshnessMs?: number;
  notes?: readonly string[];
}

export interface ValueWithMeta<T> {
  value: T | null;
  meta: SignalMeta;
}

export interface RealtimeSample {
  readonly id: string;
  readonly sampleTimeMs: number;
  readonly rowIndex: number;
  depthBitM: number | null;
  depthHoleM: number | null;
  incNearBitRawDeg: number | null;
  toolfaceRawDeg: number | null;
  rpm: number | null;
  ropMPerHr: number | null;
  pumpTotalLpm: number | null;
  /** Coarse rig state from pipeline (for TRIPPING etc. when RPM/ROP ambiguous). */
  rigStateHint?: ComputedRow["rigState"];
  rigSubStateHint?: ComputedRow["rigSubState"];
}

export interface RealtimeWindow {
  readonly latest: RealtimeSample;
  readonly recent: readonly RealtimeSample[];
}

export interface SlideIntervalDerived {
  readonly id: string;
  readonly startTimeMs: number;
  readonly endTimeMs: number;
  readonly startDepthBitM: number;
  readonly endDepthBitM: number;
  readonly advanceMdM: number;
  readonly toolfaceAvgDeg: number;
  readonly incNearBitDeltaDeg: number;
  readonly curvatureObservedDegPer30m: number;
  readonly stableSampleCount: number;
  readonly tfStdDevDeg: number;
}

export interface DerivedRealtimeSignals {
  rigState: ValueWithMeta<RigStateDerived>;
  advanceMd: ValueWithMeta<number>;
  incNearBitComp?: ValueWithMeta<number>;
  activeSlideInterval: SlideIntervalDerived | null;
  lastCompletedSlideInterval: SlideIntervalDerived | null;
  toolfaceAvgActive?: ValueWithMeta<number>;
  incNearBitDeltaActive?: ValueWithMeta<number>;
  curvatureObservedActive?: ValueWithMeta<number>;
}

export interface SurveyAnchorForDerivation {
  mdM: number;
}

export interface DerivationPolicyRuntime {
  rpmSlideMax: number;
  rpmRotateMin: number;
  minRopForDrilling: number;
  minStableSlideSamples: number;
  minStableSlideDurationMs: number;
  minStableSlideAdvanceM: number;
  tfStabilityToleranceDeg: number;
  maxAllowedSampleGapMs: number;
  compensationMode: "NONE" | "PASS_THROUGH_FLAGGED" | "TF_BEND_HEURISTIC" | "EMPIRICAL_RESPONSE_MODEL";
  slideDeltaStartTrimSamples: number;
  slideDeltaEndTrimSamples: number;
  pumpOnLpm: number;
}

export interface DeriveContext {
  surveyAnchor: SurveyAnchorForDerivation;
  latestRow: ComputedRow;
  windowRows: readonly ComputedRow[];
  evaluationTimeMs: number;
  staleSignalThresholdMs: number;
  motorBendDeg: number | null;
  incNearBitCompKb: number;
  derivationPolicy: DerivationPolicyRuntime;
  maxProjectionAdvanceM: number;
}

function meta(
  source: string,
  sampleTimeMs: number,
  quality: QualityFlag,
  notes: string[] = []
): SignalMeta {
  return { source, sampleTimeMs, quality, notes: notes.length ? notes : undefined };
}

function isStale(sampleTimeMs: number, evaluationTimeMs: number, thresholdMs: number): boolean {
  return evaluationTimeMs - sampleTimeMs > thresholdMs;
}

function pumpTotal(row: ComputedRow): number | null {
  if (row.pumpRateTotalLpm !== null && Number.isFinite(row.pumpRateTotalLpm)) {
    return Math.max(0, row.pumpRateTotalLpm);
  }
  let t = 0;
  let any = false;
  for (const p of [row.pumpRate1Lpm, row.pumpRate2Lpm, row.pumpRate3Lpm]) {
    if (p !== null && Number.isFinite(p)) {
      t += Math.max(0, p);
      any = true;
    }
  }
  return any ? t : null;
}

function inferredOnBottom(row: ComputedRow): boolean | null {
  if (row.bitDepthM === null || row.holeDepthM === null) return null;
  return row.holeDepthM - row.bitDepthM <= 1.5;
}

function rowToSample(row: ComputedRow): RealtimeSample {
  const t = parseRowTimeMs(row.timestamp, row.rowIndex);
  return {
    id: `rt-${row.rowIndex}`,
    sampleTimeMs: t,
    rowIndex: row.rowIndex,
    depthBitM: row.md,
    depthHoleM: row.holeDepthM,
    incNearBitRawDeg: row.nearBitIncDeg,
    toolfaceRawDeg: row.toolfaceDeg,
    rpm: row.rpm,
    ropMPerHr: row.ropMPerHr,
    pumpTotalLpm: pumpTotal(row),
    rigStateHint: row.rigState,
    rigSubStateHint: row.rigSubState
  };
}

export function buildRealtimeWindow(rows: readonly ComputedRow[], latest: ComputedRow): RealtimeWindow {
  const recent = rows.map((r) => rowToSample(r));
  return { latest: rowToSample(latest), recent };
}

export function deriveAdvanceMd(
  anchorMd: number,
  depthBitM: number | null,
  depthMeta: SignalMeta,
  maxAdvanceM: number
): ValueWithMeta<number> {
  if (depthBitM === null || !Number.isFinite(depthBitM)) {
    return { value: null, meta: { ...depthMeta, quality: "MISSING", notes: ["DepthBit missing"] } };
  }
  if (depthMeta.quality === "STALE") {
    return { value: null, meta: depthMeta };
  }
  const raw = depthBitM - anchorMd;
  if (!Number.isFinite(raw)) {
    return { value: null, meta: { ...depthMeta, quality: "INVALID", notes: ["AdvanceMD non-finite"] } };
  }
  if (raw < 0) {
    return { value: null, meta: { ...depthMeta, quality: "INVALID", notes: ["AdvanceMD negative"] } };
  }
  const notes: string[] = [];
  let quality: QualityFlag = depthMeta.quality === "GOOD" || depthMeta.quality === "USABLE" ? depthMeta.quality : "USABLE";
  if (raw > maxAdvanceM) {
    quality = "DEGRADED";
    notes.push("AdvanceMD exceeds policy.maxProjectionAdvanceM");
  }
  return {
    value: raw,
    meta: {
      ...depthMeta,
      quality,
      notes: notes.length ? [...(depthMeta.notes ?? []), ...notes] : depthMeta.notes
    }
  };
}

export function classifyRigStateFromRow(
  row: RealtimeSample,
  evaluationTimeMs: number,
  staleMs: number,
  d: DerivationPolicyRuntime
): ValueWithMeta<RigStateDerived> {
  const notes: string[] = [];
  let quality: QualityFlag = "USABLE";
  const tMeta = meta("classifyRigState", row.sampleTimeMs, "GOOD");

  if (row.rigStateHint === "TRIPPING") {
    return { value: "TRIPPING", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality: "USABLE", notes } };
  }
  if (row.rigStateHint === "OUT_OF_HOLE") {
    notes.push("Pipeline rig state OUT_OF_HOLE");
    return { value: "OFF_BOTTOM", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality: "USABLE", notes } };
  }
  if (row.rigStateHint === "CONNECTION") {
    return { value: "CONNECTION", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality: "USABLE", notes } };
  }

  const onBottom = inferredOnBottomFromSample(row);
  const pumpsOn = row.pumpTotalLpm !== null ? row.pumpTotalLpm >= d.pumpOnLpm : true;
  if (row.pumpTotalLpm === null) {
    notes.push("Pump rate missing; pumps treated as on for classification");
    quality = "DEGRADED";
  }

  const rpm = row.rpm ?? null;
  const rop = row.ropMPerHr ?? null;

  if (onBottom === false) {
    return { value: "OFF_BOTTOM", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality: "GOOD", notes } };
  }

  if (onBottom === null) {
    notes.push("onBottom unknown (depth null)");
    return { value: "UNKNOWN", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality: "DEGRADED", notes } };
  }

  if (!pumpsOn && onBottom !== true) {
    return { value: "CONNECTION", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality, notes } };
  }

  const drilling = rop != null && rop > d.minRopForDrilling;

  if (row.rigStateHint === "DRILLING" && onBottom === true && pumpsOn) {
    if (row.rigSubStateHint === "SLIDE_DRILLING") {
      notes.push("Aligned with pipeline SLIDE_DRILLING");
      return { value: "DRILLING_SLIDE", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality: "GOOD", notes } };
    }
    if (row.rigSubStateHint === "ROTARY_DRILLING") {
      notes.push("Aligned with pipeline ROTARY_DRILLING");
      return { value: "DRILLING_ROTATE", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality: "GOOD", notes } };
    }
  }

  if (onBottom === true && pumpsOn && drilling) {
    if (rpm != null && rpm <= d.rpmSlideMax) {
      return { value: "DRILLING_SLIDE", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality: "GOOD", notes } };
    }
    if (rpm != null && rpm >= d.rpmRotateMin) {
      return { value: "DRILLING_ROTATE", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality: "GOOD", notes } };
    }
    notes.push("Drilling detected but RPM does not clearly indicate slide or rotate");
    return { value: "DRILLING_UNKNOWN", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality, notes } };
  }

  notes.push("Insufficient evidence for specific rig state");
  return { value: "UNKNOWN", meta: { ...tMeta, sampleTimeMs: row.sampleTimeMs, quality: "DEGRADED", notes } };
}

export function computedRowToSampleWithRig(row: ComputedRow): RealtimeSample {
  return rowToSample(row);
}

function inferredOnBottomFromSample(row: RealtimeSample): boolean | null {
  if (row.depthBitM === null || row.depthHoleM === null) return null;
  return row.depthHoleM - row.depthBitM <= 1.5;
}

function circularMeanDeg(anglesDeg: number[]): number {
  if (anglesDeg.length === 0) return 0;
  let sx = 0;
  let sy = 0;
  for (const a of anglesDeg) {
    const r = degToRad(a);
    sx += Math.cos(r);
    sy += Math.sin(r);
  }
  const n = anglesDeg.length;
  return radToDeg(Math.atan2(sy / n, sx / n));
}

function circularStdDevDeg(anglesDeg: number[]): number {
  if (anglesDeg.length === 0) return Infinity;
  let sx = 0;
  let sy = 0;
  for (const a of anglesDeg) {
    const r = degToRad(a);
    sx += Math.cos(r);
    sy += Math.sin(r);
  }
  const n = anglesDeg.length;
  const xb = sx / n;
  const yb = sy / n;
  const rlen = Math.hypot(xb, yb);
  if (rlen <= 1e-15 || rlen >= 1) return 0;
  return Math.sqrt(Math.max(0, -2 * Math.log(rlen)));
}

function median(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  if (s.length % 2 === 1) return s[m];
  return (s[m - 1] + s[m]) / 2;
}

function isStableSlideEligibleSample(
  s: RealtimeSample,
  evaluationTimeMs: number,
  staleMs: number,
  d: DerivationPolicyRuntime
): boolean {
  if (s.depthBitM === null || s.toolfaceRawDeg === null || s.incNearBitRawDeg === null) return false;
  const onBottom = inferredOnBottomFromSample(s);
  if (onBottom !== true) return false;
  const pumpsOn = s.pumpTotalLpm !== null ? s.pumpTotalLpm >= d.pumpOnLpm : true;
  if (!pumpsOn) return false;
  const rop = s.ropMPerHr;
  if (rop === null || rop <= d.minRopForDrilling) return false;
  if (s.rpm !== null && s.rpm > d.rpmSlideMax) return false;
  if (isStale(s.sampleTimeMs, evaluationTimeMs, staleMs)) return false;
  return true;
}

function trimSlideRun<T>(run: T[], startTrim: number, endTrim: number): T[] {
  if (run.length <= startTrim + endTrim) return [];
  return run.slice(startTrim, run.length - endTrim);
}

function buildSlideInterval(
  run: RealtimeSample[],
  runIndex: number,
  d: DerivationPolicyRuntime
): SlideIntervalDerived | null {
  if (run.length < d.minStableSlideSamples) return null;
  const start = run[0];
  const end = run[run.length - 1];
  const durationMs = end.sampleTimeMs - start.sampleTimeMs;
  if (durationMs < d.minStableSlideDurationMs) return null;
  const startDepth = start.depthBitM!;
  const endDepth = end.depthBitM!;
  const advance = endDepth - startDepth;
  if (advance < d.minStableSlideAdvanceM) return null;

  const tfValues = run.map((x) => x.toolfaceRawDeg!).filter((v) => v != null && Number.isFinite(v));
  const incValues = run.map((x) => x.incNearBitRawDeg!).filter((v) => v != null && Number.isFinite(v));
  if (tfValues.length < d.minStableSlideSamples || incValues.length < d.minStableSlideSamples) return null;

  const tfStdDevDeg = circularStdDevDeg(tfValues);
  if (tfStdDevDeg > d.tfStabilityToleranceDeg) return null;

  const toolfaceAvgDeg = circularMeanDeg(tfValues);

  const trimmed = trimSlideRun(run, d.slideDeltaStartTrimSamples, d.slideDeltaEndTrimSamples);
  if (trimmed.length < 2) return null;

  const k = Math.min(d.minStableSlideSamples, Math.floor(trimmed.length / 2));
  const startSeg = trimmed.slice(0, k);
  const endSeg = trimmed.slice(-k);
  const startInc = median(startSeg.map((x) => x.incNearBitRawDeg!));
  const endInc = median(endSeg.map((x) => x.incNearBitRawDeg!));
  if (startInc === null || endInc === null) return null;

  const incDelta = endInc - startInc;
  const curvatureObservedDegPer30m = advance > 0 ? (incDelta / advance) * 30 : NaN;
  if (!Number.isFinite(curvatureObservedDegPer30m)) return null;

  return {
    id: `slide-${runIndex}-${start.sampleTimeMs}-${end.sampleTimeMs}`,
    startTimeMs: start.sampleTimeMs,
    endTimeMs: end.sampleTimeMs,
    startDepthBitM: startDepth,
    endDepthBitM: endDepth,
    advanceMdM: advance,
    toolfaceAvgDeg,
    incNearBitDeltaDeg: incDelta,
    curvatureObservedDegPer30m,
    stableSampleCount: run.length,
    tfStdDevDeg
  };
}

function detectSlideIntervals(
  recent: readonly RealtimeSample[],
  evaluationTimeMs: number,
  staleMs: number,
  d: DerivationPolicyRuntime
): SlideIntervalDerived[] {
  const runs: RealtimeSample[][] = [];
  let current: RealtimeSample[] = [];
  for (const sample of recent) {
    if (isStableSlideEligibleSample(sample, evaluationTimeMs, staleMs, d)) {
      if (
        current.length > 0 &&
        sample.sampleTimeMs - current[current.length - 1].sampleTimeMs > d.maxAllowedSampleGapMs
      ) {
        runs.push(current);
        current = [];
      }
      current.push(sample);
    } else if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  }
  if (current.length > 0) runs.push(current);

  const out: SlideIntervalDerived[] = [];
  for (let i = 0; i < runs.length; i += 1) {
    const interval = buildSlideInterval(runs[i], i, d);
    if (interval) out.push(interval);
  }
  return out;
}

function selectActiveSlideInterval(
  intervals: readonly SlideIntervalDerived[],
  evaluationTimeMs: number,
  maxGapMs: number
): SlideIntervalDerived | null {
  if (intervals.length === 0) return null;
  const latest = intervals[intervals.length - 1];
  const ageMs = evaluationTimeMs - latest.endTimeMs;
  return ageMs <= maxGapMs ? latest : null;
}

function selectLastCompletedSlideInterval(intervals: readonly SlideIntervalDerived[]): SlideIntervalDerived | null {
  if (intervals.length === 0) return null;
  return intervals[intervals.length - 1];
}

export function deriveIncNearBitCompValue(
  rawDeg: number,
  toolfaceDeg: number | null,
  motorBendDeg: number | null,
  kb: number,
  mode: DerivationPolicyRuntime["compensationMode"]
): { value: number | null; quality: QualityFlag; notes: string[] } {
  const notes: string[] = [];
  if (mode === "NONE") {
    return { value: null, quality: "MISSING", notes: ["compensationMode NONE"] };
  }
  if (mode === "PASS_THROUGH_FLAGGED") {
    return {
      value: rawDeg,
      quality: "DEGRADED",
      notes: ["Pass-through heuristic only; no compensation applied"]
    };
  }
  if (mode === "EMPIRICAL_RESPONSE_MODEL") {
    return {
      value: rawDeg,
      quality: "DEGRADED",
      notes: ["Empirical response model not implemented; pass-through used"]
    };
  }
  if (mode === "TF_BEND_HEURISTIC") {
    const tf = toolfaceDeg;
    const bend = motorBendDeg;
    if (tf == null || bend == null || !Number.isFinite(tf) || !Number.isFinite(bend)) {
      return {
        value: rawDeg,
        quality: "DEGRADED",
        notes: ["Missing TF or bend; heuristic compensation not fully applied"]
      };
    }
    const compensated = rawDeg - kb * bend * Math.cos(degToRad(tf));
    return {
      value: compensated,
      quality: "USABLE",
      notes: ["TF_BEND_HEURISTIC compensation applied"]
    };
  }
  return { value: null, quality: "MISSING", notes: [] };
}

export function deriveRealtimeSignals(ctx: DeriveContext): DerivedRealtimeSignals {
  const {
    surveyAnchor,
    latestRow,
    windowRows,
    evaluationTimeMs,
    staleSignalThresholdMs,
    motorBendDeg,
    incNearBitCompKb,
    derivationPolicy: d,
    maxProjectionAdvanceM
  } = ctx;

  const latest = computedRowToSampleWithRig(latestRow);
  const depthBit = latest.depthBitM;
  const depthStale = isStale(latest.sampleTimeMs, evaluationTimeMs, staleSignalThresholdMs);
  const depthMeta = meta(
    "realtime.depthBit",
    latest.sampleTimeMs,
    depthStale ? "STALE" : "GOOD",
    depthStale ? ["DepthBit stale"] : []
  );

  const advanceMd =
    depthBit !== null && !depthStale
      ? deriveAdvanceMd(surveyAnchor.mdM, depthBit, depthMeta, maxProjectionAdvanceM)
      : deriveAdvanceMd(
          surveyAnchor.mdM,
          depthBit,
          {
            ...depthMeta,
            quality: depthStale ? "STALE" : depthMeta.quality,
            notes: depthStale ? ["DepthBit stale"] : depthMeta.notes
          },
          maxProjectionAdvanceM
        );

  const rigState = classifyRigStateFromRow(latest, evaluationTimeMs, staleSignalThresholdMs, d);

  let incNearBitComp: ValueWithMeta<number> | undefined;
  const rawInc = latest.incNearBitRawDeg;
  if (rawInc != null && Number.isFinite(rawInc)) {
    const rawStale = isStale(latest.sampleTimeMs, evaluationTimeMs, staleSignalThresholdMs);
    if (rawStale) {
      incNearBitComp = {
        value: null,
        meta: meta("deriveIncNearBitComp", latest.sampleTimeMs, "STALE", ["IncNearBitRaw stale; IncNearBitComp not derived"])
      };
    } else {
      const comp = deriveIncNearBitCompValue(
        rawInc,
        latest.toolfaceRawDeg,
        motorBendDeg,
        incNearBitCompKb,
        d.compensationMode
      );
      if (comp.value !== null) {
        incNearBitComp = {
          value: comp.value,
          meta: meta("deriveIncNearBitComp", latest.sampleTimeMs, comp.quality, comp.notes)
        };
      }
    }
  }

  const recentSamples = windowRows.map((r) => computedRowToSampleWithRig(r));
  const slideIntervals = detectSlideIntervals(recentSamples, evaluationTimeMs, staleSignalThresholdMs, d);
  const activeSlideInterval = selectActiveSlideInterval(slideIntervals, evaluationTimeMs, d.maxAllowedSampleGapMs);
  const lastCompletedSlideInterval = selectLastCompletedSlideInterval(slideIntervals);

  let toolfaceAvgActive: ValueWithMeta<number> | undefined;
  let incNearBitDeltaActive: ValueWithMeta<number> | undefined;
  let curvatureObservedActive: ValueWithMeta<number> | undefined;
  if (activeSlideInterval) {
    toolfaceAvgActive = {
      value: activeSlideInterval.toolfaceAvgDeg,
      meta: meta("deriveRealtimeSignals.activeSlide", activeSlideInterval.endTimeMs, "GOOD", [
        "Derived from stabilized slide interval circular mean"
      ])
    };
    incNearBitDeltaActive = {
      value: activeSlideInterval.incNearBitDeltaDeg,
      meta: meta("deriveRealtimeSignals.activeSlide", activeSlideInterval.endTimeMs, "GOOD", [
        "Median start/end segment delta over stabilized slide interval"
      ])
    };
    curvatureObservedActive = {
      value: activeSlideInterval.curvatureObservedDegPer30m,
      meta: meta("deriveRealtimeSignals.activeSlide", activeSlideInterval.endTimeMs, "GOOD", [
        "Derived from IncNearBitDelta / slide advance"
      ])
    };
  }

  return {
    rigState,
    advanceMd,
    incNearBitComp,
    activeSlideInterval,
    lastCompletedSlideInterval,
    toolfaceAvgActive,
    incNearBitDeltaActive,
    curvatureObservedActive
  };
}
