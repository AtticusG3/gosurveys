import { describe, expect, it } from "vitest";
import {
  bhaForRowIndex,
  buildPumpFlowDerivedStates,
  resolveSurveyDepthM,
  sortBHAsByStartRow
} from "../compute/bhaSurvey";
import { defaultSettings } from "../settings/defaults";
import type { AppSettings, BHAConfig, ComputedRow, RawRow } from "../data/types";

function row(partial: Partial<RawRow> & Pick<RawRow, "rowIndex">): RawRow {
  return {
    rowIndex: partial.rowIndex,
    timestamp: partial.timestamp ?? "",
    holeDepthM: partial.holeDepthM ?? null,
    bitDepthM: partial.bitDepthM ?? null,
    ropMPerHr: partial.ropMPerHr ?? null,
    rpm: partial.rpm ?? null,
    torque: partial.torque ?? null,
    pumpRate1Lpm: partial.pumpRate1Lpm ?? null,
    pumpRate2Lpm: partial.pumpRate2Lpm ?? null,
    pumpRate3Lpm: partial.pumpRate3Lpm ?? null,
    pumpRateTotalLpm: partial.pumpRateTotalLpm ?? null,
    gx: partial.gx ?? null,
    gy: partial.gy ?? null,
    gz: partial.gz ?? null,
    bx: partial.bx ?? null,
    by: partial.by ?? null,
    bz: partial.bz ?? null,
    incDeg: partial.incDeg ?? null,
    aziDeg: partial.aziDeg ?? null,
    toolfaceDeg: partial.toolfaceDeg ?? null,
    nearBitIncDeg: partial.nearBitIncDeg ?? null,
    source: partial.source ?? "csv"
  };
}

function computedFromRaw(r: RawRow): ComputedRow {
  return {
    ...r,
    md: r.bitDepthM,
    gammaMd: null,
    bhaId: null,
    cl: null,
    surveySkipped: true,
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
    rigState: "OTHER",
    rigSubState: "UNKNOWN",
    rigStateCode: 99,
    rigStateConfidence: 0,
    rigStateReason: ""
  } as ComputedRow;
}

describe("sortBHAsByStartRow", () => {
  it("clamps first BHA start to row 0 when configured start is after dataset", () => {
    const rows: ComputedRow[] = [computedFromRaw(row({ rowIndex: 0, timestamp: "2025-01-01T10:00:00Z", bitDepthM: 1 }))];
    const future: BHAConfig = {
      id: "late",
      name: "Late",
      bitLeadM: 0,
      gammaLeadM: 0,
      toolMode: "flow-on",
      sensorOrientation: defaultSettings.sensorOrientation,
      startMode: "datetime",
      startDateTime: "2099-01-01T00:00:00Z"
    };
    const sorted = sortBHAsByStartRow([future], rows);
    expect(sorted[0].startRowIdx).toBe(0);
  });

  it("assigns later datetime to later rows; second BHA after dataset gets startRowIdx = length", () => {
    const rows: ComputedRow[] = [
      computedFromRaw(row({ rowIndex: 0, timestamp: "2025-01-01T10:00:00Z", bitDepthM: 100 })),
      computedFromRaw(row({ rowIndex: 1, timestamp: "2025-01-01T10:05:00Z", bitDepthM: 101 }))
    ];
    const a: BHAConfig = {
      id: "a",
      name: "A",
      bitLeadM: 0,
      gammaLeadM: 0,
      toolMode: "flow-on",
      sensorOrientation: defaultSettings.sensorOrientation,
      startMode: "datetime",
      startDateTime: "2025-01-01T10:10:00Z"
    };
    const b: BHAConfig = {
      id: "b",
      name: "B",
      bitLeadM: 0,
      gammaLeadM: 0,
      toolMode: "flow-on",
      sensorOrientation: defaultSettings.sensorOrientation,
      startMode: "datetime",
      startDateTime: "2025-01-01T10:00:00Z"
    };
    const sorted = sortBHAsByStartRow([a, b], rows);
    expect(sorted[0].id).toBe("b");
    expect(sorted[0].startRowIdx).toBe(0);
    // start after last row -> startRowIdx = length; not clamped (only first BHA is clamped to 0)
    expect(sorted[1].startRowIdx).toBe(2);
  });
});

describe("resolveSurveyDepthM flow-off", () => {
  it("uses last pumps-off bit depth within lookback", () => {
    const settings: AppSettings = {
      ...defaultSettings,
      surveyDepth: { maxFlowOffLookbackMinutes: 60, pumpOnLpm: 200, pumpOffLpm: 180 }
    };
    const bha = {
      id: "x",
      name: "X",
      bitLeadM: 2,
      gammaLeadM: 0,
      toolMode: "flow-off" as const,
      sensorOrientation: defaultSettings.sensorOrientation,
      startMode: "datetime" as const,
      startRowIdx: 0
    };
    const rawRows = [
      row({ rowIndex: 0, timestamp: "2025-01-01T10:00:00Z", bitDepthM: 500, pumpRateTotalLpm: 0 }),
      row({ rowIndex: 1, timestamp: "2025-01-01T10:01:00Z", bitDepthM: 505, pumpRateTotalLpm: 300 }),
      row({ rowIndex: 2, timestamp: "2025-01-01T10:02:00Z", bitDepthM: 510, pumpRateTotalLpm: 0 })
    ];
    const computed = rawRows.map(computedFromRaw);
    const pumpDerived = buildPumpFlowDerivedStates(rawRows, settings.surveyDepth);
    const depth = resolveSurveyDepthM(2, computed, bha, settings, pumpDerived);
    expect(depth).toBe(500 - 2);
  });

  it("falls back to survey bit depth when no pump-off in window", () => {
    const settings: AppSettings = {
      ...defaultSettings,
      surveyDepth: { maxFlowOffLookbackMinutes: 60, pumpOnLpm: 200, pumpOffLpm: 180 }
    };
    const bha = {
      id: "x",
      name: "X",
      bitLeadM: 1,
      gammaLeadM: 0,
      toolMode: "flow-off" as const,
      sensorOrientation: defaultSettings.sensorOrientation,
      startMode: "datetime" as const,
      startRowIdx: 0
    };
    const rawRows = [
      row({ rowIndex: 0, timestamp: "2025-01-01T10:00:00Z", bitDepthM: 100, pumpRateTotalLpm: 300 }),
      row({ rowIndex: 1, timestamp: "2025-01-01T10:01:00Z", bitDepthM: 110, pumpRateTotalLpm: 300 })
    ];
    const computed = rawRows.map(computedFromRaw);
    const pumpDerived = buildPumpFlowDerivedStates(rawRows, settings.surveyDepth);
    const depth = resolveSurveyDepthM(1, computed, bha, settings, pumpDerived);
    expect(depth).toBe(110 - 1);
  });
});

describe("bhaForRowIndex", () => {
  it("returns first BHA when all starts are after row (clamped)", () => {
    const sorted = sortBHAsByStartRow(
      [
        {
          id: "1",
          name: "BHA 1",
          bitLeadM: 0,
          gammaLeadM: 0,
          toolMode: "flow-on",
          sensorOrientation: defaultSettings.sensorOrientation,
          startMode: "datetime",
          startDateTime: "2099-01-01T00:00:00Z"
        }
      ],
      [computedFromRaw(row({ rowIndex: 0, bitDepthM: 1 }))]
    );
    const chosen = bhaForRowIndex(sorted, 0);
    expect(chosen?.id).toBe("1");
  });
});
