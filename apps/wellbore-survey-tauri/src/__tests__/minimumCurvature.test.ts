import { describe, expect, it } from "vitest";
import { degToRad } from "../compute/units";
import { minimumCurvature, projectMinimumCurvatureBetween } from "../compute/minimumCurvature";

describe("minimumCurvature", () => {
  it("matches drillingformulas-style example (survey.survey_test)", () => {
    const md1 = 3500;
    const md2 = 3600;
    const i1 = degToRad(15);
    const a1 = degToRad(20);
    const i2 = degToRad(25);
    const a2 = degToRad(45);
    const mc = minimumCurvature(md1, i1, a1, md2, i2, a2);
    const tol = 0.06;
    expect(Math.abs(mc.dns - 27.22)).toBeLessThan(tol);
    expect(Math.abs(mc.dew - 19.45)).toBeLessThan(tol);
    expect(Math.abs(mc.dTvd - 94.01)).toBeLessThan(tol);
  });

  it("partial MC path sums to full segment at midpoint MD", () => {
    const md1 = 3500;
    const md2 = 3600;
    const i1 = degToRad(15);
    const a1 = degToRad(20);
    const i2 = degToRad(25);
    const a2 = degToRad(45);
    const full = minimumCurvature(md1, i1, a1, md2, i2, a2);
    const base = { md: md1, incDeg: 15, aziDeg: 20, tvd: 0, ns: 0, ew: 0, vsec: 0 };
    const next = { md: md2, incDeg: 25, aziDeg: 45, tvd: full.dTvd, ns: full.dns, ew: full.dew, vsec: 0 };
    const midMd = 3550;
    const part = projectMinimumCurvatureBetween(base, midMd, next, 0);
    expect(part).not.toBeNull();
    const mc1 = minimumCurvature(md1, i1, a1, midMd, degToRad(part!.incDeg), degToRad(part!.aziDeg));
    const mc2 = minimumCurvature(
      midMd,
      degToRad(part!.incDeg),
      degToRad(part!.aziDeg),
      md2,
      i2,
      a2
    );
    expect(part!.tvd).toBeCloseTo(mc1.dTvd, 6);
    expect(part!.ns).toBeCloseTo(mc1.dns, 6);
    expect(part!.ew).toBeCloseTo(mc1.dew, 6);
    expect(mc1.dTvd + mc2.dTvd).toBeCloseTo(full.dTvd, 4);
    expect(mc1.dns + mc2.dns).toBeCloseTo(full.dns, 4);
    expect(mc1.dew + mc2.dew).toBeCloseTo(full.dew, 4);
  });
});
