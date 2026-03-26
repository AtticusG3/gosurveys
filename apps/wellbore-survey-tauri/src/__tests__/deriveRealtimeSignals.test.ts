import { describe, expect, it } from "vitest";
import { deriveRealtimeSignals } from "../compute/deriveRealtimeSignals";
import type { ComputedRow } from "../data/types";
import { defaultDerivationPolicy, defaultProjectionPolicy } from "../settings/defaults";

function baseRow(patch: Partial<ComputedRow> & Pick<ComputedRow, "rowIndex">): ComputedRow {
  const r = patch.rowIndex;
  const {
    rowIndex: _ri,
    timestamp: ts,
    holeDepthM: hd,
    bitDepthM: bd,
    ropMPerHr: rop,
    rpm: rpmV,
    pumpRate1Lpm: p1,
    toolfaceDeg: tf,
    nearBitIncDeg: nb,
    md: mdV,
    rigState: rs,
    rigSubState: rss
  } = patch;
  return {
    rowIndex: r,
    timestamp: ts ?? `2025-01-01T12:00:${String(r).padStart(2, "0")}Z`,
    holeDepthM: hd ?? 110,
    bitDepthM: bd ?? 100,
    ropMPerHr: rop ?? 10,
    rpm: rpmV ?? 10,
    torque: null,
    pumpRate1Lpm: p1 ?? 300,
    pumpRate2Lpm: null,
    pumpRate3Lpm: null,
    pumpRateTotalLpm: null,
    gx: null,
    gy: null,
    gz: null,
    bx: null,
    by: null,
    bz: null,
    incDeg: 10,
    aziDeg: 20,
    toolfaceDeg: tf ?? 90,
    nearBitIncDeg: nb ?? 10,
    source: "csv",
    md: mdV ?? 100,
    gammaMd: null,
    bhaId: null,
    cl: null,
    surveySkipped: false,
    skipReason: null,
    surveySource: "none",
    surveyAccepted: false,
    isProjection: false,
    projectionAdvanceMdM: null,
    projectionMethodId: null,
    projectionConfidenceClass: null,
    projectionConfidenceScore: null,
    projectionSelectionReason: null,
    derivedRigState: null,
    derivedAdvanceMdM: null,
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
    tvd: null,
    ns: null,
    ew: null,
    vsec: null,
    rigState: rs ?? "DRILLING",
    rigSubState: rss ?? "SLIDE_DRILLING",
    rigStateCode: 2,
    rigStateConfidence: 0.8,
    rigStateReason: "test"
  };
}

describe("deriveRealtimeSignals", () => {
  it("detects stabilized slide interval and CurvatureObserved from median segments", () => {
    const der = { ...defaultDerivationPolicy, minStableSlideDurationMs: 0, minStableSlideAdvanceM: 0.05 };
    const rows: ComputedRow[] = [];
    for (let i = 0; i < 6; i += 1) {
      rows.push(
        baseRow({
          rowIndex: i,
          timestamp: `2025-01-01T12:00:0${i}Z`,
          md: 100 + i * 0.2,
          bitDepthM: 100 + i * 0.2,
          holeDepthM: 100.5 + i * 0.2,
          nearBitIncDeg: 10 + i * 0.5,
          toolfaceDeg: 88 + i * 0.1,
          rpm: 10,
          ropMPerHr: 10,
          pumpRate1Lpm: 300
        })
      );
    }
    const latest = rows[rows.length - 1];
    const out = deriveRealtimeSignals({
      surveyAnchor: { mdM: 99 },
      latestRow: latest,
      windowRows: rows,
      evaluationTimeMs: Date.parse(latest.timestamp),
      staleSignalThresholdMs: 600_000,
      motorBendDeg: null,
      incNearBitCompKb: 1,
      derivationPolicy: {
        rpmSlideMax: defaultProjectionPolicy.slideMaxRpmForSlide,
        rpmRotateMin: defaultProjectionPolicy.slideMinRpmForRotate,
        minRopForDrilling: defaultProjectionPolicy.minRopMPerHrForDrilling,
        minStableSlideSamples: der.minStableSlideSamples,
        minStableSlideDurationMs: der.minStableSlideDurationMs,
        minStableSlideAdvanceM: der.minStableSlideAdvanceM,
        tfStabilityToleranceDeg: der.tfStabilityToleranceDeg,
        maxAllowedSampleGapMs: der.maxAllowedSampleGapMs,
        compensationMode: "PASS_THROUGH_FLAGGED",
        slideDeltaStartTrimSamples: der.slideDeltaStartTrimSamples,
        slideDeltaEndTrimSamples: der.slideDeltaEndTrimSamples,
        pumpOnLpm: 200
      },
      maxProjectionAdvanceM: 200
    });
    expect(out.lastCompletedSlideInterval).not.toBeNull();
    expect(out.activeSlideInterval).not.toBeNull();
    const iv = out.lastCompletedSlideInterval!;
    expect(iv.advanceMdM).toBeCloseTo(1.0, 5);
    expect(iv.curvatureObservedDegPer30m).toBeGreaterThan(0);
    expect(out.curvatureObservedActive?.value).toBeCloseTo(iv.curvatureObservedDegPer30m, 5);
  });

  it("returns no slide interval when RPM too high", () => {
    const rows: ComputedRow[] = [];
    for (let i = 0; i < 5; i += 1) {
      rows.push(
        baseRow({
          rowIndex: i,
          timestamp: `2025-01-01T12:01:0${i}Z`,
          md: 200 + i * 0.1,
          bitDepthM: 200 + i * 0.1,
          rpm: 100,
          ropMPerHr: 10,
          nearBitIncDeg: 12,
          toolfaceDeg: 45
        })
      );
    }
    const latest = rows[rows.length - 1];
    const out = deriveRealtimeSignals({
      surveyAnchor: { mdM: 199 },
      latestRow: latest,
      windowRows: rows,
      evaluationTimeMs: Date.parse(latest.timestamp),
      staleSignalThresholdMs: 600_000,
      motorBendDeg: null,
      incNearBitCompKb: 1,
      derivationPolicy: {
        rpmSlideMax: 20,
        rpmRotateMin: 45,
        minRopForDrilling: 0.25,
        minStableSlideSamples: 4,
        minStableSlideDurationMs: 0,
        minStableSlideAdvanceM: 0,
        tfStabilityToleranceDeg: 25,
        maxAllowedSampleGapMs: 120_000,
        compensationMode: "NONE",
        slideDeltaStartTrimSamples: 1,
        slideDeltaEndTrimSamples: 1,
        pumpOnLpm: 200
      },
      maxProjectionAdvanceM: 200
    });
    expect(out.lastCompletedSlideInterval).toBeNull();
    expect(out.activeSlideInterval).toBeNull();
  });
});
