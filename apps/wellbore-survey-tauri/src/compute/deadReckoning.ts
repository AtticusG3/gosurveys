/**
 * Two-segment near-bit projection model:
 *   A) solve sensor station from survey chain
 *   B) dead-reckon local sensor->bit interval using near-bit inc + toolface
 */
import { degToRad, radToDeg } from "./units";
import {
  doglegAngleRad,
  minimumCurvature,
  projectTangentFromSurvey,
  type SolvedStationDeg
} from "./minimumCurvature";

const COURSE_LENGTH_M = 30;

export type ToolfaceFrame = "GTF" | "MTF";
export type SteeringMode = "SLIDE" | "ROTATE" | "MIXED";
export type Quadrant = "Q1" | "Q2" | "Q3" | "Q4";

export interface SurveyPoint {
  md: number;
  incDeg: number;
  aziDeg: number;
  nearBitIncDeg: number | null;
  toolfaceDeg: number | null;
  rigState: string;
  rigSubState?: string | null;
  isProjection?: boolean;
}

/** Match survey.RPMBlendWeight: weight toward rotate in [0,1]. */
export function rpmBlendWeight(rpm: number, rotateBelowRpm: number, rotateAboveRpm: number): number {
  if (rotateAboveRpm <= rotateBelowRpm) {
    return rpm >= rotateAboveRpm ? 1 : 0;
  }
  if (rpm <= rotateBelowRpm) return 0;
  if (rpm >= rotateAboveRpm) return 1;
  return (rpm - rotateBelowRpm) / (rotateAboveRpm - rotateBelowRpm);
}

function normalize0To2Pi(a: number): number {
  const twoPi = 2 * Math.PI;
  let x = a;
  while (x < 0) x += twoPi;
  while (x >= twoPi) x -= twoPi;
  return x;
}

function lerp(a: number, b: number, w: number): number {
  return a + (b - a) * w;
}

function lerpWrappedAngle(a: number, b: number, w: number): number {
  let d = b - a;
  const twoPi = 2 * Math.PI;
  while (d > Math.PI) d -= twoPi;
  while (d <= -Math.PI) d += twoPi;
  return normalize0To2Pi(a + d * w);
}

function normalizeDeg360(a: number): number {
  let x = a % 360;
  if (x < 0) x += 360;
  return x;
}

export function getToolfaceQuadrant(tfDeg: number): Quadrant {
  const tf = normalizeDeg360(tfDeg);
  if (tf >= 315 || tf < 45) return "Q1";
  if (tf < 135) return "Q2";
  if (tf < 225) return "Q3";
  return "Q4";
}

function isSlidingState(point: SurveyPoint): boolean {
  if (point.rigState === "SLIDING") return true;
  if (point.rigSubState === "SLIDE_DRILLING") return true;
  return false;
}

/**
 * Compute a dynamic near-bit inclination correction from historical sliding response.
 * Positive offset increases projected build tendency; negative offset reduces it.
 */
export function computeNearBitIncOffset(
  currentToolfaceDeg: number,
  referenceMd: number,
  surveyHistory: SurveyPoint[]
): number {
  const minSamples = 3;
  const fallbackWindowM = 300;
  if (!Number.isFinite(currentToolfaceDeg) || !Number.isFinite(referenceMd)) return 0;
  if (surveyHistory.length < 2) return 0;

  const quadrant = getToolfaceQuadrant(currentToolfaceDeg);
  const sorted = [...surveyHistory]
    .filter((p) => Number.isFinite(p.md) && Number.isFinite(p.incDeg) && Number.isFinite(p.aziDeg))
    .sort((a, b) => a.md - b.md);
  const strictOffsets: Array<{ md: number; offsetDeg: number }> = [];
  const fallbackOffsets: Array<{ md: number; offsetDeg: number }> = [];

  for (let i = 0; i < sorted.length - 1; i += 1) {
    const start = sorted[i];
    const end = sorted[i + 1];
    if (start.isProjection || end.isProjection) continue;
    if (!isSlidingState(start)) continue;
    if (!(end.md > start.md)) continue;
    if (start.nearBitIncDeg === null || start.toolfaceDeg === null) continue;
    if (!Number.isFinite(start.nearBitIncDeg) || !Number.isFinite(start.toolfaceDeg)) continue;

    const dls = impliedDlsDegPer30mBetweenStations(
      { md: start.md, incDeg: start.incDeg, aziDeg: start.aziDeg },
      { md: end.md, incDeg: end.incDeg, aziDeg: end.aziDeg }
    );
    const beta = doglegAngleFromSeverity(end.md - start.md, dls, true);
    const predicted = slidingIncAziAfterDogleg(
      degToRad(start.nearBitIncDeg),
      degToRad(start.aziDeg),
      beta,
      normalizeGravityToolfaceRad(degToRad(start.toolfaceDeg))
    );
    const actualIncChange = end.incDeg - start.incDeg;
    const predictedIncChange = radToDeg(predicted.inc) - start.incDeg;
    const sample = { md: start.md, offsetDeg: actualIncChange - predictedIncChange };
    if (getToolfaceQuadrant(start.toolfaceDeg) === quadrant) {
      strictOffsets.push(sample);
    }
    if (start.md >= referenceMd - fallbackWindowM && start.md <= referenceMd) {
      fallbackOffsets.push(sample);
    }
  }

  const resolveOffset = (samples: Array<{ md: number; offsetDeg: number }>): number | null => {
    if (samples.length < minSamples) return null;
    const mean = samples.reduce((acc, s) => acc + s.offsetDeg, 0) / samples.length;
    const variance = samples.reduce((acc, s) => acc + (s.offsetDeg - mean) ** 2, 0) / samples.length;
    const sigma = Math.sqrt(Math.max(0, variance));
    const filtered =
      sigma > 1e-9
        ? samples.filter((s) => Math.abs(s.offsetDeg - mean) <= 2 * sigma)
        : samples;
    if (filtered.length < minSamples) return null;
    const weighted = filtered.reduce(
      (acc, s) => {
        const distance = Math.abs(referenceMd - s.md);
        const w = 1 / (1 + distance / 90);
        return { sum: acc.sum + s.offsetDeg * w, weight: acc.weight + w };
      },
      { sum: 0, weight: 0 }
    );
    if (weighted.weight <= 0) return null;
    return weighted.sum / weighted.weight;
  };

  const strict = resolveOffset(strictOffsets);
  const fallback = resolveOffset(fallbackOffsets);
  const offset = strict ?? fallback;
  if (offset === null) return 0;

  return Math.max(-5, Math.min(5, offset));
}

/** survey.DoglegAngleFromSeverity */
export function doglegAngleFromSeverity(deltaMD: number, dlsDegPerCL: number, isMetric: boolean): number {
  const cl = isMetric ? COURSE_LENGTH_M : 100;
  if (cl <= 0 || deltaMD <= 0) return 0;
  return degToRad(dlsDegPerCL) * (deltaMD / cl);
}

/** survey.SlidingIncAziAfterDogleg */
export function slidingIncAziAfterDogleg(
  inc1: number,
  azi1: number,
  beta: number,
  toolfaceHS: number
): { inc: number; azi: number } {
  if (beta <= 0) {
    return { inc: inc1, azi: normalize0To2Pi(azi1) };
  }
  let cosI2 = Math.cos(inc1) * Math.cos(beta) - Math.sin(inc1) * Math.sin(beta) * Math.cos(toolfaceHS);
  cosI2 = Math.max(-1, Math.min(1, cosI2));
  const inc2 = Math.acos(cosI2);
  const sinI2 = Math.sin(inc2);
  let dA: number;
  if (sinI2 > 1e-12) {
    const sArg = Math.sin(beta) * Math.sin(toolfaceHS);
    const cArg = Math.sin(inc1) * Math.cos(beta) + Math.cos(inc1) * Math.sin(beta) * Math.cos(toolfaceHS);
    dA = Math.atan2(sArg, cArg);
  } else {
    dA = 0;
  }
  return { inc: inc2, azi: normalize0To2Pi(azi1 + dA) };
}

/** survey.RotatingIncAziFromRates */
export function rotatingIncAziFromRates(
  inc1: number,
  azi1: number,
  deltaMD: number,
  buildDegPerCL: number,
  turnDegPerCL: number,
  isMetric: boolean
): { inc: number; azi: number } {
  const cl = isMetric ? COURSE_LENGTH_M : 100;
  if (deltaMD <= 0 || cl <= 0) {
    return { inc: inc1, azi: normalize0To2Pi(azi1) };
  }
  const dInc = degToRad(buildDegPerCL) * (deltaMD / cl);
  const dAzi = degToRad(turnDegPerCL) * (deltaMD / cl);
  const inc2 = Math.max(0, Math.min(Math.PI, inc1 + dInc));
  return { inc: inc2, azi: normalize0To2Pi(azi1 + dAzi) };
}

/** Explicit gravity-toolface normalization used for local sliding closure. */
export function normalizeGravityToolfaceRad(tf: number): number {
  const eps = 1e-10;
  if (Number.isNaN(tf) || !Number.isFinite(tf)) return eps;
  let x = normalize0To2Pi(tf);
  if (x < eps || x > 2 * Math.PI - eps) return eps;
  if (Math.abs(x - Math.PI) < eps) {
    return x <= Math.PI ? Math.PI - eps : Math.PI + eps;
  }
  return x;
}

/** Explicit magnetic-toolface normalization branch for real-time MWD feeds. */
export function normalizeMagneticToolfaceRad(tf: number): number {
  const eps = 1e-10;
  if (Number.isNaN(tf) || !Number.isFinite(tf)) return eps;
  let x = normalize0To2Pi(tf);
  if (x < eps || x > 2 * Math.PI - eps) return eps;
  if (Math.abs(x - Math.PI) < eps) {
    return x <= Math.PI ? Math.PI - eps : Math.PI + eps;
  }
  return x;
}

function normalizeToolfaceRad(tf: number, frame: ToolfaceFrame): number {
  if (frame === "MTF") return normalizeMagneticToolfaceRad(tf);
  return normalizeGravityToolfaceRad(tf);
}

export function normalizeToolfaceDeg(toolfaceDeg: number, frame: ToolfaceFrame): number {
  return radToDeg(normalizeToolfaceRad(degToRad(toolfaceDeg), frame));
}

/** DLS (deg/30 m) implied by the surveyed minimum-curvature dogleg between two stations. */
export function impliedDlsDegPer30mBetweenStations(
  base: { md: number; incDeg: number; aziDeg: number },
  next: { md: number; incDeg: number; aziDeg: number }
): number {
  const span = next.md - base.md;
  if (span <= 0) return 0;
  const beta = doglegAngleRad(
    degToRad(base.incDeg),
    degToRad(base.aziDeg),
    degToRad(next.incDeg),
    degToRad(next.aziDeg)
  );
  return radToDeg(beta) * (30 / span);
}

export function classifySteeringMode(
  rpm: number | null,
  rotateRpmBelow: number,
  rotateRpmAbove: number
): SteeringMode {
  const w = rpmBlendWeight(rpm ?? 0, rotateRpmBelow, rotateRpmAbove);
  if (w <= 0) return "SLIDE";
  if (w >= 1) return "ROTATE";
  return "MIXED";
}

/** Solve coherent sensor station at target MD from base chain state (live tangent forward). */
export function solveIntermediateStationAtMd(
  base: SolvedStationDeg,
  targetMd: number,
  vsaDeg: number
): SolvedStationDeg {
  if (!(targetMd > base.md)) return { ...base };

  const p = projectTangentFromSurvey(base, targetMd, vsaDeg);
  return {
    ...base,
    md: targetMd,
    tvd: p.tvd,
    ns: p.ns,
    ew: p.ew,
    vsec: p.vsec,
    incDeg: p.incDeg,
    aziDeg: p.aziDeg
  };
}

export interface NearBitProjectionOpts {
  nearBitIncDeg: number;
  toolfaceDeg: number;
  rpm: number | null;
  dlsSlideDegPer30m: number;
  nearBitToBitM: number;
  toolfaceFrame: ToolfaceFrame;
  holdAziDeg?: number | null;
  rotaryBuildDegPer30m?: number | null;
  rotaryTurnDegPer30m?: number | null;
  rotateRpmBelow: number;
  rotateRpmAbove: number;
}

/**
 * Project only over local sensor->bit interval.
 */
export function projectNearBitToBit(
  sensor: SolvedStationDeg,
  bitMd: number,
  vsaDeg: number,
  opts: NearBitProjectionOpts
): { tvd: number; ns: number; ew: number; vsec: number; incDeg: number; aziDeg: number } {
  const deltaMD = bitMd - sensor.md;
  if (deltaMD <= 0 || !(opts.nearBitToBitM > 0)) {
    return {
      tvd: sensor.tvd,
      ns: sensor.ns,
      ew: sensor.ew,
      vsec: sensor.vsec,
      incDeg: sensor.incDeg,
      aziDeg: sensor.aziDeg
    };
  }

  const heldAziDeg = opts.holdAziDeg ?? sensor.aziDeg;
  const sensorAzi = degToRad(heldAziDeg);
  const incStart = degToRad(opts.nearBitIncDeg);
  const tf = normalizeToolfaceRad(degToRad(opts.toolfaceDeg), opts.toolfaceFrame);
  const mode = classifySteeringMode(opts.rpm, opts.rotateRpmBelow, opts.rotateRpmAbove);
  const w = rpmBlendWeight(opts.rpm ?? 0, opts.rotateRpmBelow, opts.rotateRpmAbove);

  const betaSlide = doglegAngleFromSeverity(deltaMD, opts.dlsSlideDegPer30m, true);
  const slide = slidingIncAziAfterDogleg(incStart, sensorAzi, betaSlide, tf);

  const rotate = rotatingIncAziFromRates(
    incStart,
    sensorAzi,
    deltaMD,
    opts.rotaryBuildDegPer30m ?? 0,
    opts.rotaryTurnDegPer30m ?? 0,
    true
  );

  let inc2: number;
  let azi2: number;
  if (mode === "SLIDE") {
    inc2 = slide.inc;
    azi2 = slide.azi;
  } else if (mode === "ROTATE") {
    inc2 = rotate.inc;
    azi2 = rotate.azi;
  } else {
    inc2 = lerp(slide.inc, rotate.inc, w);
    azi2 = lerpWrappedAngle(slide.azi, rotate.azi, w);
  }

  // Important: MC starts at sensor station with local near-bit start attitude.
  const mc = minimumCurvature(sensor.md, incStart, sensorAzi, bitMd, inc2, azi2);
  const vsa = degToRad(vsaDeg);
  const dns = mc.dns;
  const dew = mc.dew;
  const dVsec = dns * Math.cos(vsa) + dew * Math.sin(vsa);

  return {
    tvd: sensor.tvd + mc.dTvd,
    ns: sensor.ns + dns,
    ew: sensor.ew + dew,
    vsec: sensor.vsec + dVsec,
    incDeg: radToDeg(inc2),
    aziDeg: radToDeg(azi2)
  };
}

/**
 * Resolve slide DLS for local near-bit projection in live mode.
 */
export function resolveSlideDlsForNearBitProjection(
  sensor: SolvedStationDeg,
  bitMd: number,
  nearBitIncDeg: number,
  defaultSlideDlsDegPer30m = 0.5
): number {
  const localDeltaMd = bitMd - sensor.md;
  if (localDeltaMd <= 0) return defaultSlideDlsDegPer30m;

  const incBuild = Math.abs(nearBitIncDeg - sensor.incDeg);
  const dlsLocal = (incBuild / localDeltaMd) * COURSE_LENGTH_M;
  return Math.max(dlsLocal, defaultSlideDlsDegPer30m);
}
