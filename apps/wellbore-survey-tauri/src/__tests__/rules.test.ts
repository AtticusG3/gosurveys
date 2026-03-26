import { describe, expect, it } from "vitest";
import { shouldSkipSurvey } from "../data/rules";
import type { RawRow } from "../data/types";

function row(patch: Partial<RawRow>): RawRow {
  return {
    rowIndex: 0,
    timestamp: "",
    holeDepthM: 2,
    bitDepthM: 1,
    ropMPerHr: 1,
    rpm: 1,
    torque: null,
    pumpRate1Lpm: null,
    pumpRate2Lpm: null,
    pumpRate3Lpm: null,
    pumpRateTotalLpm: null,
    gx: 1,
    gy: 2,
    gz: 3,
    bx: 4,
    by: 5,
    bz: 6,
    incDeg: null,
    aziDeg: null,
    toolfaceDeg: null,
    nearBitIncDeg: null,
    source: "csv",
    ...patch
  };
}

describe("survey rules", () => {
  it("skips when vectors are null", () => {
    const d = shouldSkipSurvey(row({ gx: null }), null);
    expect(d.skipSurvey).toBe(true);
    expect(d.reason).toBe("null_vectors");
  });

  it("skips repeated vectors", () => {
    const prev = row({});
    const curr = row({});
    const d = shouldSkipSurvey(curr, prev);
    expect(d.skipSurvey).toBe(true);
    expect(d.reason).toBe("repeat_vectors");
  });
});
