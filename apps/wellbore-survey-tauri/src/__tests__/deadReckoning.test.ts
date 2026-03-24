import { describe, expect, it } from "vitest";
import { degToRad, radToDeg } from "../compute/units";
import {
  classifySteeringMode,
  doglegAngleFromSeverity,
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
});
