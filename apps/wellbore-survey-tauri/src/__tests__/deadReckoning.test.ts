import { describe, expect, it } from "vitest";
import { degToRad, radToDeg } from "../compute/units";
import {
  computeNearBitIncOffset,
  classifySteeringMode,
  doglegAngleFromSeverity,
  getToolfaceQuadrant,
  normalizeGravityToolfaceRad,
  normalizeMagneticToolfaceRad,
  projectNearBitToBit,
  slidingIncAziAfterDogleg,
  solveIntermediateStationAtMd,
  rpmBlendWeight
} from "../compute/deadReckoning";

describe("deadReckoning", () => {
  it("sliding zero dogleg is identity (survey.dead_reckon_test)", () => {
    const { inc, azi } = slidingIncAziAfterDogleg(degToRad(40), degToRad(100), 0, 0);
    expect(inc).toBeCloseTo(degToRad(40), 9);
    expect(azi).toBeCloseTo(degToRad(100), 9);
  });

  it("dogleg from severity 9 deg/30m over 30m is 9 deg", () => {
    const b = doglegAngleFromSeverity(30, 9, true);
    expect(radToDeg(b)).toBeCloseTo(9, 6);
  });

  it("projectNearBitToBit advances TVD for slide mode", () => {
    const base = {
      md: 1000,
      incDeg: 30,
      aziDeg: 45,
      tvd: 800,
      ns: 10,
      ew: 5,
      vsec: 0
    };
    const sensor = solveIntermediateStationAtMd(base, 1058, 0);
    const p = projectNearBitToBit(sensor, 1060, 0, {
      nearBitIncDeg: 30,
      toolfaceDeg: 0,
      rpm: 0,
      dlsSlideDegPer30m: 2,
      nearBitToBitM: 2,
      toolfaceFrame: "GTF",
      rotateRpmBelow: 20,
      rotateRpmAbove: 45
    });
    expect(p.tvd).toBeGreaterThan(base.tvd);
  });

  it("rotate mode ignores toolface steering", () => {
    const sensor = { md: 1000, incDeg: 30, aziDeg: 45, tvd: 800, ns: 0, ew: 0, vsec: 0 };
    const p1 = projectNearBitToBit(sensor, 1002, 0, {
      nearBitIncDeg: 32,
      toolfaceDeg: 0,
      rpm: 100,
      dlsSlideDegPer30m: 12,
      nearBitToBitM: 2,
      toolfaceFrame: "GTF",
      rotaryBuildDegPer30m: 0,
      rotaryTurnDegPer30m: 0,
      rotateRpmBelow: 20,
      rotateRpmAbove: 45
    });
    const p2 = projectNearBitToBit(sensor, 1002, 0, {
      nearBitIncDeg: 32,
      toolfaceDeg: 180,
      rpm: 100,
      dlsSlideDegPer30m: 12,
      nearBitToBitM: 2,
      toolfaceFrame: "GTF",
      rotaryBuildDegPer30m: 0,
      rotaryTurnDegPer30m: 0,
      rotateRpmBelow: 20,
      rotateRpmAbove: 45
    });
    expect(p1.aziDeg).toBeCloseTo(p2.aziDeg, 10);
    expect(p1.incDeg).toBeCloseTo(p2.incDeg, 10);
  });

  it("rpmBlendWeight is 0 below band and 1 above", () => {
    expect(rpmBlendWeight(10, 20, 45)).toBe(0);
    expect(rpmBlendWeight(50, 20, 45)).toBe(1);
  });

  it("classifySteeringMode returns mixed in transition band", () => {
    expect(classifySteeringMode(10, 20, 45)).toBe("SLIDE");
    expect(classifySteeringMode(30, 20, 45)).toBe("MIXED");
    expect(classifySteeringMode(60, 20, 45)).toBe("ROTATE");
  });

  it("rotate mode applies rotary turn tendency from held azimuth", () => {
    const sensor = { md: 1000, incDeg: 35, aziDeg: 120, tvd: 800, ns: 0, ew: 0, vsec: 0 };
    const p = projectNearBitToBit(sensor, 1003, 0, {
      nearBitIncDeg: 35,
      toolfaceDeg: 10,
      rpm: 120,
      dlsSlideDegPer30m: 8,
      nearBitToBitM: 3,
      toolfaceFrame: "GTF",
      holdAziDeg: 90,
      rotaryBuildDegPer30m: 0,
      rotaryTurnDegPer30m: 6,
      rotateRpmBelow: 20,
      rotateRpmAbove: 45
    });
    expect(p.aziDeg).toBeCloseTo(90.6, 6);
  });

  it("magnetic and gravity toolface paths are both explicit and finite", () => {
    const gtf = normalizeGravityToolfaceRad(degToRad(20));
    const mtf = normalizeMagneticToolfaceRad(degToRad(20));
    expect(Number.isFinite(gtf)).toBe(true);
    expect(Number.isFinite(mtf)).toBe(true);
    expect(gtf).toBeGreaterThan(0);
    expect(mtf).toBeGreaterThan(0);
  });

  it("maps toolface wraparound into quadrants", () => {
    expect(getToolfaceQuadrant(0)).toBe("Q1");
    expect(getToolfaceQuadrant(359)).toBe("Q1");
    expect(getToolfaceQuadrant(90)).toBe("Q2");
    expect(getToolfaceQuadrant(180)).toBe("Q3");
    expect(getToolfaceQuadrant(270)).toBe("Q4");
  });

  it("returns negative offset for known overbuild bias in sliding", () => {
    const history = [
      { md: 1000, incDeg: 10.0, aziDeg: 20, nearBitIncDeg: 12.0, toolfaceDeg: 10, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1030, incDeg: 10.1, aziDeg: 20, nearBitIncDeg: 12.1, toolfaceDeg: 20, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1060, incDeg: 10.2, aziDeg: 20, nearBitIncDeg: 12.2, toolfaceDeg: 15, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1090, incDeg: 10.3, aziDeg: 20, nearBitIncDeg: 12.3, toolfaceDeg: 5, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1120, incDeg: 10.4, aziDeg: 20, nearBitIncDeg: 12.4, toolfaceDeg: 355, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false }
    ];
    const offset = computeNearBitIncOffset(0, 1130, history);
    expect(offset).toBeLessThan(-0.2);
  });

  it("returns near-zero offset for neutral historical response", () => {
    const history = [
      { md: 1000, incDeg: 12.0, aziDeg: 30, nearBitIncDeg: 12.0, toolfaceDeg: 95, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1030, incDeg: 12.0, aziDeg: 30, nearBitIncDeg: 12.0, toolfaceDeg: 100, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1060, incDeg: 12.0, aziDeg: 30, nearBitIncDeg: 12.0, toolfaceDeg: 85, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1090, incDeg: 12.0, aziDeg: 30, nearBitIncDeg: 12.0, toolfaceDeg: 90, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false }
    ];
    const offset = computeNearBitIncOffset(90, 1100, history);
    expect(Math.abs(offset)).toBeLessThan(0.2);
  });

  it("falls back to zero with sparse historical data", () => {
    const history = [
      { md: 1000, incDeg: 10, aziDeg: 20, nearBitIncDeg: 11, toolfaceDeg: 0, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1030, incDeg: 10.2, aziDeg: 20, nearBitIncDeg: 11.1, toolfaceDeg: 5, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1060, incDeg: 10.4, aziDeg: 20, nearBitIncDeg: 11.2, toolfaceDeg: 10, rigState: "DRILLING", rigSubState: "ROTARY_DRILLING", isProjection: false }
    ];
    const offset = computeNearBitIncOffset(0, 1070, history);
    expect(offset).toBe(0);
  });

  it("falls back to last 300m average when quadrant match is too sparse", () => {
    const history = [
      { md: 1120, incDeg: 20.0, aziDeg: 40, nearBitIncDeg: 22.0, toolfaceDeg: 90, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1150, incDeg: 20.1, aziDeg: 40, nearBitIncDeg: 22.1, toolfaceDeg: 95, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1180, incDeg: 20.2, aziDeg: 40, nearBitIncDeg: 22.2, toolfaceDeg: 100, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1210, incDeg: 20.3, aziDeg: 40, nearBitIncDeg: 22.3, toolfaceDeg: 85, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false },
      { md: 1240, incDeg: 20.4, aziDeg: 40, nearBitIncDeg: 22.4, toolfaceDeg: 92, rigState: "DRILLING", rigSubState: "SLIDE_DRILLING", isProjection: false }
    ];
    // Current TF in Q1. History samples are Q2, so strict quadrant bucket is empty.
    // Fallback should still compute from last 300m window.
    const offset = computeNearBitIncOffset(0, 1250, history);
    expect(offset).toBeLessThan(-0.2);
  });
});
