/**
 * Bit projection engine: tangent, trend-over-N, 2D IncNearBitComp blend, 3D slide dead reckoning,
 * hybrid selection. Naming follows canonical_trajectory_projection_definitions.txt and
 * formal_projection_method_contracts_and_confidence_scoring_model.txt.
 */

import type { DerivedRealtimeSignals, RigStateDerived, SlideIntervalDerived } from "./deriveRealtimeSignals";
import { degToRad, radToDeg } from "./units";
import {
  buildProjectionFrame,
  curvatureDegPer30mToRadPerM,
  integrateConstantCurvatureNED,
  linearSlopeIncOverMd,
  vsecIncrementM,
  wrapAziDeg
} from "./projectionMath";

export type ProjectionMethodId = "tangent" | "trend_n" | "inc_near_bit_comp_2d" | "slide_3d";

export type ProjectionConfidenceClass = "HIGH" | "MEDIUM" | "LOW" | "FALLBACK";

export interface ProjectionEligibility {
  ok: boolean;
  reasons: string[];
  warnings: string[];
}

export interface ProjectionAssumption {
  code: string;
  detail: string;
}

export interface ProjectionInputUsage {
  usedSurveyBase: boolean;
  usedRecentSurveys: boolean;
  usedAdvanceMd: boolean;
  usedIncNearBitComp: boolean;
  usedIncNearBitDelta: boolean;
  usedToolfaceAvg: boolean;
  usedCurvatureObserved: boolean;
  usedActiveSlideInterval: boolean;
  usedCompletedSlideInterval: boolean;
}

export interface ProjectionDiagnostics {
  advanceMdM: number | null;
  estimatedCurvatureDegPer30m: number | null;
  averageToolfaceDeg: number | null;
  recentSurveyCount: number;
  staleSignals: string[];
  degradedSignals: string[];
  notes: string[];
}

export interface PenaltyEntry {
  code: string;
  points: number;
  detail: string;
}

export interface ProjectionConfidenceBreakdown {
  totalScore: number;
  confidenceClass: ProjectionConfidenceClass;
  evidenceScore: number;
  geometryScore: number;
  freshnessScore: number;
  stabilityScore: number;
  distanceScore: number;
  penalties: PenaltyEntry[];
}

export interface ProjectionState {
  mdProjM: number;
  incProjDeg: number | null;
  aziProjDeg: number | null;
  northProjM: number;
  eastProjM: number;
  tvdProjM: number;
}

export interface ProjectionResult {
  methodId: ProjectionMethodId;
  eligible: ProjectionEligibility;
  state: ProjectionState | null;
  confidence: ProjectionConfidenceBreakdown;
  assumptions: ProjectionAssumption[];
  inputUsage: ProjectionInputUsage;
  diagnostics: ProjectionDiagnostics;
}

export interface ProjectionPolicyRuntime {
  maxProjectionAdvanceM: number;
  maxAllowedSampleGapMs: number;
  trendMinRecentSurveys: number;
  trendMaxAziSpanDeg: number;
  inc2dBlendWeight: number;
  slideMinRpmForRotate: number;
  slideMaxRpmForSlide: number;
  minRopMPerHrForDrilling: number;
  /** Motor bend (deg) for TF-bend heuristic; null skips cos(TF) term. */
  motorBendDeg: number | null;
  /** k_b in IncNearBitComp = IncNearBitRaw - k_b * Bend * cos(TF). */
  incNearBitCompKb: number;
}

const emptyUsage = (): ProjectionInputUsage => ({
  usedSurveyBase: false,
  usedRecentSurveys: false,
  usedAdvanceMd: false,
  usedIncNearBitComp: false,
  usedIncNearBitDelta: false,
  usedToolfaceAvg: false,
  usedCurvatureObserved: false,
  usedActiveSlideInterval: false,
  usedCompletedSlideInterval: false
});

function classifyConfidence(score: number): ProjectionConfidenceClass {
  if (score >= 80) return "HIGH";
  if (score >= 60) return "MEDIUM";
  if (score >= 35) return "LOW";
  return "FALLBACK";
}

function emptyDiag(): ProjectionDiagnostics {
  return {
    advanceMdM: null,
    estimatedCurvatureDegPer30m: null,
    averageToolfaceDeg: null,
    recentSurveyCount: 0,
    staleSignals: [],
    degradedSignals: [],
    notes: []
  };
}

function ineligibleResult(
  methodId: ProjectionMethodId,
  reasons: string[],
  warnings: string[]
): ProjectionResult {
  return {
    methodId,
    eligible: { ok: false, reasons, warnings },
    state: null,
    confidence: {
      totalScore: 0,
      confidenceClass: "FALLBACK",
      evidenceScore: 0,
      geometryScore: 0,
      freshnessScore: 0,
      stabilityScore: 0,
      distanceScore: 0,
      penalties: [{ code: "INELIGIBLE", points: 0, detail: "Method is not eligible" }]
    },
    assumptions: [],
    inputUsage: emptyUsage(),
    diagnostics: { ...emptyDiag(), notes: reasons }
  };
}

function tangentPosition(
  baseNorth: number,
  baseEast: number,
  baseTvd: number,
  incDeg: number,
  aziDeg: number,
  advanceM: number,
  vsaDeg: number
): Pick<ProjectionState, "northProjM" | "eastProjM" | "tvdProjM"> {
  const inc = degToRad(incDeg);
  const azi = degToRad(aziDeg);
  const dTvd = advanceM * Math.cos(inc);
  const dNs = advanceM * Math.sin(inc) * Math.cos(azi);
  const dEw = advanceM * Math.sin(inc) * Math.sin(azi);
  return {
    northProjM: baseNorth + dNs,
    eastProjM: baseEast + dEw,
    tvdProjM: baseTvd + dTvd
  };
}

function scoreAssembly(
  evidence: number,
  geometry: number,
  freshness: number,
  stability: number,
  distance: number,
  penalties: PenaltyEntry[]
): { total: number; penalties: PenaltyEntry[] } {
  const raw = 0.3 * evidence + 0.2 * geometry + 0.15 * freshness + 0.2 * stability + 0.15 * distance;
  const pen = penalties.reduce((s, p) => s + p.points, 0);
  return { total: Math.max(0, Math.min(100, raw - pen)), penalties };
}

export function canRunTangent(advanceM: number | null): ProjectionEligibility {
  const reasons: string[] = [];
  if (advanceM === null || !Number.isFinite(advanceM)) reasons.push("Missing AdvanceMD");
  else if (advanceM < 0) reasons.push("AdvanceMD negative");
  return { ok: reasons.length === 0, reasons, warnings: [] };
}

export function projectTangent(
  baseMd: number,
  baseIncDeg: number,
  baseAziDeg: number,
  baseNorth: number,
  baseEast: number,
  baseTvd: number,
  baseVsec: number,
  advanceM: number,
  policy: ProjectionPolicyRuntime,
  vsaDeg: number
): ProjectionResult {
  const el = canRunTangent(advanceM);
  const usage = emptyUsage();
  usage.usedSurveyBase = true;
  usage.usedAdvanceMd = el.ok;
  const assumptions: ProjectionAssumption[] = [
    { code: "TANGENT_HOLD_ATTITUDE", detail: "IncProj and AziProj held at IncSurvey and AziSurvey_base" },
    { code: "TANGENT_STRAIGHT", detail: "Position along TangentSurvey_base only" }
  ];
  const diag = emptyDiag();
  diag.advanceMdM = advanceM;
  diag.recentSurveyCount = 0;

  if (!el.ok) {
    return { ...ineligibleResult("tangent", el.reasons, el.warnings), inputUsage: usage, assumptions, diagnostics: diag };
  }

  const penalties: PenaltyEntry[] = [];
  if (advanceM > policy.maxProjectionAdvanceM) {
    penalties.push({
      code: "P03",
      points: 20,
      detail: "AdvanceMD exceeds policy.maxProjectionAdvanceM"
    });
  }
  penalties.push({ code: "P08", points: 0, detail: "Tangent capped at MEDIUM by policy" });

  const pos = tangentPosition(baseNorth, baseEast, baseTvd, baseIncDeg, baseAziDeg, advanceM, vsaDeg);
  const distScore = 100 * Math.max(0, 1 - advanceM / Math.max(policy.maxProjectionAdvanceM, 1e-6));
  const ev = 100;
  const geom = 60;
  const fresh = 80;
  const stab = 100;
  const { total, penalties: p2 } = scoreAssembly(ev, geom, fresh, stab, distScore, penalties);
  let totalCapped = total;
  let conf = classifyConfidence(totalCapped);
  if (conf === "HIGH") {
    conf = "MEDIUM";
    totalCapped = Math.min(totalCapped, 79);
  }

  const state: ProjectionState = {
    mdProjM: baseMd + advanceM,
    incProjDeg: baseIncDeg,
    aziProjDeg: baseAziDeg,
    ...pos
  };

  return {
    methodId: "tangent",
    eligible: el,
    state,
    confidence: {
      totalScore: totalCapped,
      confidenceClass: conf,
      evidenceScore: ev,
      geometryScore: geom,
      freshnessScore: fresh,
      stabilityScore: stab,
      distanceScore: distScore,
      penalties: p2
    },
    assumptions,
    inputUsage: usage,
    diagnostics: diag
  };
}

export function canRunTrendN(recentCount: number, policy: ProjectionPolicyRuntime): ProjectionEligibility {
  const reasons: string[] = [];
  if (recentCount < policy.trendMinRecentSurveys) {
    reasons.push(`Need at least ${policy.trendMinRecentSurveys} recent surveys`);
  }
  return { ok: reasons.length === 0, reasons, warnings: [] };
}

export function projectTrendN(
  baseMd: number,
  baseIncDeg: number,
  baseAziDeg: number,
  baseNorth: number,
  baseEast: number,
  baseTvd: number,
  baseVsec: number,
  advanceM: number,
  recentStations: Array<{ md: number; incDeg: number; aziDeg: number }>,
  policy: ProjectionPolicyRuntime,
  vsaDeg: number
): ProjectionResult {
  const usage = emptyUsage();
  usage.usedSurveyBase = true;
  usage.usedRecentSurveys = true;
  usage.usedAdvanceMd = advanceM !== null && Number.isFinite(advanceM) && advanceM >= 0;
  const el = canRunTrendN(recentStations.length, policy);
  const tangentEl = canRunTangent(advanceM);
  const diag = emptyDiag();
  diag.advanceMdM = advanceM;
  diag.recentSurveyCount = recentStations.length;

  if (!tangentEl.ok || !el.ok) {
    const reasons = [...tangentEl.reasons, ...el.reasons];
    return {
      ...ineligibleResult("trend_n", reasons, [...tangentEl.warnings, ...el.warnings]),
      inputUsage: usage,
      diagnostics: diag
    };
  }

  const chain = [...recentStations, { md: baseMd, incDeg: baseIncDeg, aziDeg: baseAziDeg }];
  const md = chain.map((s) => s.md);
  const inc = chain.map((s) => s.incDeg);
  const azi = chain.map((s) => s.aziDeg);
  const bInc = linearSlopeIncOverMd(md, inc);
  const bAzi = linearSlopeIncOverMd(md, azi);

  let aziSpan = 0;
  for (let i = 1; i < azi.length; i += 1) {
    let d = Math.abs(azi[i] - azi[i - 1]) % 360;
    if (d > 180) d = 360 - d;
    aziSpan = Math.max(aziSpan, d);
  }

  const penalties: PenaltyEntry[] = [];
  if (advanceM > policy.maxProjectionAdvanceM) {
    penalties.push({ code: "P03", points: 15, detail: "Advance beyond policy" });
  }
  if (aziSpan > policy.trendMaxAziSpanDeg) {
    penalties.push({
      code: "P07",
      points: 12,
      detail: "Large azimuth span; scalar azi trend may be unreliable"
    });
  }

  const incProj = baseIncDeg + (bInc !== null ? bInc * advanceM : 0);
  const aziProj = wrapAziDeg(baseAziDeg + (bAzi !== null ? bAzi * advanceM : 0));
  const incClamped = Math.max(0, Math.min(180, incProj));

  const pos = tangentPosition(baseNorth, baseEast, baseTvd, incClamped, aziProj, advanceM, vsaDeg);

  const density = recentStations.length / Math.max(policy.trendMinRecentSurveys, 1);
  const evidence = Math.min(100, 40 + 40 * Math.min(1, density) + 20 * Math.min(1, density));
  const geom = 75;
  const fresh = 70;
  const residualHint = bInc !== null ? Math.min(1, Math.abs(bInc) * 30) : 0.5;
  const stab = Math.max(40, 100 - residualHint * 40);
  const distScore = 100 * Math.max(0, 1 - advanceM / Math.max(policy.maxProjectionAdvanceM, 1e-6));
  const { total, penalties: p2 } = scoreAssembly(evidence, geom, fresh, stab, distScore, penalties);

  return {
    methodId: "trend_n",
    eligible: { ok: true, reasons: [], warnings: el.warnings },
    state: {
      mdProjM: baseMd + advanceM,
      incProjDeg: incClamped,
      aziProjDeg: aziProj,
      ...pos
    },
    confidence: {
      totalScore: total,
      confidenceClass: classifyConfidence(total),
      evidenceScore: evidence,
      geometryScore: geom,
      freshnessScore: fresh,
      stabilityScore: stab,
      distanceScore: distScore,
      penalties: p2
    },
    assumptions: [
      { code: "TREND_LINEAR", detail: "IncSurvey and AziSurvey linear in MD over recent window" },
      { code: "TREND_SHORT", detail: "Short-horizon only; invalid if steering regime changed" }
    ],
    inputUsage: usage,
    diagnostics: diag
  };
}

export function canRunInc2d(
  advanceM: number | null,
  incNearBitCompDeg: number | null
): ProjectionEligibility {
  const reasons: string[] = [];
  if (advanceM === null || !Number.isFinite(advanceM) || advanceM < 0) reasons.push("Invalid AdvanceMD");
  if (incNearBitCompDeg === null || !Number.isFinite(incNearBitCompDeg)) {
    reasons.push("Missing IncNearBitComp");
  }
  return { ok: reasons.length === 0, reasons, warnings: [] };
}

export function projectIncNearBitComp2d(
  baseMd: number,
  baseIncDeg: number,
  baseAziDeg: number,
  baseNorth: number,
  baseEast: number,
  baseTvd: number,
  advanceM: number,
  incNearBitCompDeg: number,
  policy: ProjectionPolicyRuntime,
  vsaDeg: number
): ProjectionResult {
  const usage = emptyUsage();
  usage.usedSurveyBase = true;
  usage.usedAdvanceMd = true;
  usage.usedIncNearBitComp = true;
  const el = canRunInc2d(advanceM, incNearBitCompDeg);
  const diag = emptyDiag();
  diag.advanceMdM = advanceM;

  if (!el.ok) {
    return { ...ineligibleResult("inc_near_bit_comp_2d", el.reasons, el.warnings), inputUsage: usage, diagnostics: diag };
  }

  const w = Math.max(0, Math.min(1, policy.inc2dBlendWeight));
  const incProj = (1 - w) * baseIncDeg + w * incNearBitCompDeg;
  const incClamped = Math.max(0, Math.min(180, incProj));
  const pos = tangentPosition(baseNorth, baseEast, baseTvd, incClamped, baseAziDeg, advanceM, vsaDeg);

  const penalties: PenaltyEntry[] = [{ code: "P08", points: 0, detail: "2D method capped at MEDIUM" }];
  if (advanceM > policy.maxProjectionAdvanceM) {
    penalties.push({ code: "P03", points: 18, detail: "Advance beyond policy" });
  }
  if (advanceM < 0.5) {
    penalties.push({ code: "P06", points: 8, detail: "Very short advance; inc blend noisy" });
  }

  const evidence = 35 + 25 + 40;
  const geom = 55;
  const fresh = 65;
  const stab = 70;
  const distScore = 100 * Math.max(0, 1 - advanceM / Math.max(policy.maxProjectionAdvanceM, 1e-6));
  const { total, penalties: p2 } = scoreAssembly(evidence, geom, fresh, stab, distScore, penalties);
  let totalCapped = total;
  let cls = classifyConfidence(totalCapped);
  if (cls === "HIGH") {
    cls = "MEDIUM";
    totalCapped = Math.min(totalCapped, 79);
  }

  return {
    methodId: "inc_near_bit_comp_2d",
    eligible: el,
    state: {
      mdProjM: baseMd + advanceM,
      incProjDeg: incClamped,
      aziProjDeg: baseAziDeg,
      ...pos
    },
    confidence: {
      totalScore: totalCapped,
      confidenceClass: cls,
      evidenceScore: evidence,
      geometryScore: geom,
      freshnessScore: fresh,
      stabilityScore: stab,
      distanceScore: distScore,
      penalties: p2
    },
    assumptions: [
      { code: "INC2D_BLEND", detail: "Blended IncSurvey toward IncNearBitComp; AziProj held at base" },
      { code: "INC2D_NOT_3D", detail: "Not a full 3D steering solution" }
    ],
    inputUsage: usage,
    diagnostics: diag
  };
}

function selectSlideIntervalForProjection(
  derived: DerivedRealtimeSignals,
  evaluationTimeMs: number,
  maxGapMs: number
): { interval: SlideIntervalDerived | null; usedActive: boolean } {
  if (derived.activeSlideInterval) {
    return { interval: derived.activeSlideInterval, usedActive: true };
  }
  const last = derived.lastCompletedSlideInterval;
  if (!last) return { interval: null, usedActive: false };
  const ageMs = evaluationTimeMs - last.endTimeMs;
  if (ageMs <= maxGapMs * 2) {
    return { interval: last, usedActive: false };
  }
  return { interval: null, usedActive: false };
}

function slideContextFromDerived(
  derived: DerivedRealtimeSignals,
  evaluationTimeMs: number,
  policy: ProjectionPolicyRuntime
): {
  slideLike: boolean;
  toolfaceDeg: number | null;
  curvatureDegPer30m: number | null;
  usedActiveInterval: boolean;
  usedCompletedInterval: boolean;
} {
  const rs = derived.rigState.value;
  const { interval, usedActive } = selectSlideIntervalForProjection(derived, evaluationTimeMs, policy.maxAllowedSampleGapMs);
  if (!interval) {
    return {
      slideLike: false,
      toolfaceDeg: null,
      curvatureDegPer30m: null,
      usedActiveInterval: false,
      usedCompletedInterval: false
    };
  }
  const curv = interval.curvatureObservedDegPer30m;
  const tf = interval.toolfaceAvgDeg;
  let slideLike = false;
  if (rs === "DRILLING_SLIDE") {
    slideLike = true;
  } else if (rs === "DRILLING_UNKNOWN" || rs === "DRILLING_ROTATE") {
    const ageMs = evaluationTimeMs - interval.endTimeMs;
    slideLike = usedActive || ageMs <= policy.maxAllowedSampleGapMs;
  }
  return {
    slideLike,
    toolfaceDeg: Number.isFinite(tf) ? tf : null,
    curvatureDegPer30m: Number.isFinite(curv) ? curv : null,
    usedActiveInterval: usedActive,
    usedCompletedInterval: !usedActive && interval !== null
  };
}

export function canRunSlide3d(
  advanceM: number | null,
  curvatureDegPer30m: number | null,
  toolfaceDeg: number | null,
  slideLike: boolean,
  hasStabilizedSlideInterval: boolean
): ProjectionEligibility {
  const reasons: string[] = [];
  const warnings: string[] = [];
  if (!hasStabilizedSlideInterval) reasons.push("No stabilized SlideInterval from deriveRealtimeSignals");
  if (!slideLike) reasons.push("RigState not compatible with slide_3d");
  if (advanceM === null || !Number.isFinite(advanceM) || advanceM < 0) reasons.push("Invalid AdvanceMD");
  if (curvatureDegPer30m === null || !Number.isFinite(curvatureDegPer30m)) reasons.push("Missing CurvatureObserved");
  if (toolfaceDeg === null || !Number.isFinite(toolfaceDeg)) reasons.push("Missing ToolfaceAvg");
  return { ok: reasons.length === 0, reasons, warnings };
}

export function projectSlide3d(
  baseMd: number,
  baseIncDeg: number,
  baseAziDeg: number,
  baseNorth: number,
  baseEast: number,
  baseTvd: number,
  advanceM: number,
  curvatureDegPer30m: number,
  toolfaceDeg: number,
  slideLike: boolean,
  usedActiveInterval: boolean,
  usedCompletedInterval: boolean,
  policy: ProjectionPolicyRuntime,
  vsaDeg: number
): ProjectionResult {
  const usage = emptyUsage();
  usage.usedSurveyBase = true;
  usage.usedAdvanceMd = true;
  usage.usedToolfaceAvg = true;
  usage.usedCurvatureObserved = true;
  usage.usedActiveSlideInterval = usedActiveInterval;
  usage.usedCompletedSlideInterval = usedCompletedInterval;

  const hasInterval = usedActiveInterval || usedCompletedInterval;
  const el = canRunSlide3d(advanceM, curvatureDegPer30m, toolfaceDeg, slideLike, hasInterval);
  const diag = emptyDiag();
  diag.advanceMdM = advanceM;
  diag.estimatedCurvatureDegPer30m = curvatureDegPer30m;
  diag.averageToolfaceDeg = toolfaceDeg;

  if (!el.ok) {
    return { ...ineligibleResult("slide_3d", el.reasons, el.warnings), inputUsage: usage, diagnostics: diag };
  }

  const penalties: PenaltyEntry[] = [];
  if (advanceM > policy.maxProjectionAdvanceM) {
    penalties.push({ code: "P03", points: 22, detail: "Advance beyond policy" });
  }
  if (usedCompletedInterval && !usedActiveInterval) {
    penalties.push({ code: "P05", points: 12, detail: "Post-slide continuation using last completed interval only" });
  }

  const k = curvatureDegPer30mToRadPerM(curvatureDegPer30m);
  const tfRad = degToRad(toolfaceDeg);
  const integ = integrateConstantCurvatureNED(
    baseNorth,
    baseEast,
    baseTvd,
    degToRad(baseIncDeg),
    degToRad(baseAziDeg),
    advanceM,
    k,
    tfRad
  );

  const dNs = integ.north - baseNorth;
  const dEw = integ.east - baseEast;
  const dV = vsecIncrementM(dNs, dEw, vsaDeg);

  const frame = buildProjectionFrame(degToRad(baseIncDeg), degToRad(baseAziDeg));
  if (!frame || frame.blendWeight < 0.25) {
    penalties.push({ code: "P04", points: 25, detail: "Near-vertical or weak high-side blend" });
  }

  const evidence = 95;
  const geom = frame ? 85 : 55;
  const fresh = usedActiveInterval ? 90 : usedCompletedInterval ? 72 : 55;
  const stab = usedActiveInterval ? 85 : usedCompletedInterval ? 65 : 50;
  const distScore = 100 * Math.max(0, 1 - advanceM / Math.max(policy.maxProjectionAdvanceM, 1e-6));
  const { total, penalties: p2 } = scoreAssembly(evidence, geom, fresh, stab, distScore, penalties);

  return {
    methodId: "slide_3d",
    eligible: el,
    state: {
      mdProjM: baseMd + advanceM,
      incProjDeg: radToDeg(integ.incRad),
      aziProjDeg: wrapAziDeg(radToDeg(integ.aziRad)),
      northProjM: integ.north,
      eastProjM: integ.east,
      tvdProjM: integ.tvd
    },
    confidence: {
      totalScore: total,
      confidenceClass: classifyConfidence(total),
      evidenceScore: evidence,
      geometryScore: geom,
      freshnessScore: fresh,
      stabilityScore: stab,
      distanceScore: distScore,
      penalties: p2
    },
    assumptions: [
      { code: "SLIDE_CONST_K", detail: "Constant CurvatureObserved over AdvanceMD" },
      { code: "SLIDE_TF_DIR", detail: "ToolfaceAvg maps to curvature direction in local frame" }
    ],
    inputUsage: usage,
    diagnostics: { ...diag, notes: [`vsec_delta_m=${dV.toFixed(4)}`] }
  };
}

export interface ProjectionEngineInput {
  base: {
    md: number;
    incDeg: number;
    aziDeg: number;
    northM: number;
    eastM: number;
    tvdM: number;
    vsecM: number;
  };
  advanceM: number;
  /** From deriveRealtimeSignals only; projection methods must not use raw row channels for slide/comp. */
  derived: DerivedRealtimeSignals;
  evaluationTimeMs: number;
  recentAccepted: Array<{ md: number; incDeg: number; aziDeg: number }>;
  policy: ProjectionPolicyRuntime;
  vsaDeg: number;
}

export interface ProjectionEngineOutput {
  primary: ProjectionResult;
  alternates: ProjectionResult[];
  selectionReason: string;
}

function incNearBitCompFromDerived(derived: DerivedRealtimeSignals): number | null {
  const v = derived.incNearBitComp?.value;
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return v;
}

function rigStateForTieBreak(derived: DerivedRealtimeSignals): RigStateDerived | null {
  return derived.rigState.value;
}

export function runProjectionEngine(input: ProjectionEngineInput): ProjectionEngineOutput {
  const { base, advanceM, derived, evaluationTimeMs, recentAccepted, policy, vsaDeg } = input;
  const slideCtx = slideContextFromDerived(derived, evaluationTimeMs, policy);

  const tangent = projectTangent(
    base.md,
    base.incDeg,
    base.aziDeg,
    base.northM,
    base.eastM,
    base.tvdM,
    base.vsecM,
    advanceM,
    policy,
    vsaDeg
  );
  const trend = projectTrendN(
    base.md,
    base.incDeg,
    base.aziDeg,
    base.northM,
    base.eastM,
    base.tvdM,
    base.vsecM,
    advanceM,
    recentAccepted,
    policy,
    vsaDeg
  );
  const incComp = incNearBitCompFromDerived(derived);
  const inc2d =
    incComp !== null
      ? projectIncNearBitComp2d(
          base.md,
          base.incDeg,
          base.aziDeg,
          base.northM,
          base.eastM,
          base.tvdM,
          advanceM,
          incComp,
          policy,
          vsaDeg
        )
      : ineligibleResult("inc_near_bit_comp_2d", ["Missing IncNearBitComp"], []);

  const slide3d = projectSlide3d(
    base.md,
    base.incDeg,
    base.aziDeg,
    base.northM,
    base.eastM,
    base.tvdM,
    advanceM,
    slideCtx.curvatureDegPer30m ?? 0,
    slideCtx.toolfaceDeg ?? 0,
    slideCtx.slideLike,
    slideCtx.usedActiveInterval,
    slideCtx.usedCompletedInterval,
    policy,
    vsaDeg
  );

  const candidates: ProjectionResult[] = [tangent, trend, inc2d, slide3d].filter((r) => r.eligible.ok && r.state !== null);
  if (candidates.length === 0) {
    return {
      primary: tangent.eligible.ok ? tangent : trend,
      alternates: [],
      selectionReason: "no_eligible_methods_show_best_effort"
    };
  }

  candidates.sort((a, b) => b.confidence.totalScore - a.confidence.totalScore);
  let primary = candidates[0];
  let reason = "highest_confidence_score";

  const slideRes = candidates.find((c) => c.methodId === "slide_3d");
  const trendRes = candidates.find((c) => c.methodId === "trend_n");
  const rs = rigStateForTieBreak(derived);
  const rotating = rs === "DRILLING_ROTATE";
  const sliding = rs === "DRILLING_SLIDE";
  if (sliding && slideRes && trendRes && slideRes.confidence.totalScore + 5 >= trendRes.confidence.totalScore) {
    primary = slideRes;
    reason = "tie_break_prefer_slide_when_slide_like";
  } else if (rotating && trendRes && slideRes && trendRes.confidence.totalScore + 5 >= slideRes.confidence.totalScore) {
    primary = trendRes;
    reason = "tie_break_prefer_trend_when_rotating";
  }

  const alternates = candidates.filter((c) => c.methodId !== primary.methodId);

  return { primary, alternates, selectionReason: reason };
}
