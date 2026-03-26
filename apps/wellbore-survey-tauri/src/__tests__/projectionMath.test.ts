import { describe, expect, it } from "vitest";
import {
  buildProjectionFrame,
  frameOrthogonalityMaxDot,
  integrateConstantCurvatureNED,
  tangentNEDFromIncAzi,
  vsecIncrementM
} from "../compute/projectionMath";
import { degToRad } from "../compute/units";

describe("projectionMath", () => {
  it("tangent NED matches straight-hole expectation (down only)", () => {
    const t = tangentNEDFromIncAzi(0, 0);
    expect(t.x).toBeCloseTo(0, 10);
    expect(t.y).toBeCloseTo(0, 10);
    expect(t.z).toBeCloseTo(1, 10);
  });

  it("projection frame is orthogonal for oblique angle", () => {
    const f = buildProjectionFrame(degToRad(35), degToRad(120));
    expect(f).not.toBeNull();
    expect(frameOrthogonalityMaxDot(f!)).toBeLessThan(1e-8);
  });

  it("vsec increment matches tangent projection delta", () => {
    const vsa = 15;
    const inc = degToRad(30);
    const azi = degToRad(40);
    const L = 10;
    const dNs = L * Math.sin(inc) * Math.cos(azi);
    const dEw = L * Math.sin(inc) * Math.sin(azi);
    expect(vsecIncrementM(dNs, dEw, vsa)).toBeCloseTo(dNs * Math.cos(degToRad(vsa)) + dEw * Math.sin(degToRad(vsa)), 10);
  });

  it("zero curvature integration matches tangent hold", () => {
    const out = integrateConstantCurvatureNED(0, 0, 0, degToRad(25), degToRad(10), 12, 0, 0);
    const t = tangentNEDFromIncAzi(degToRad(25), degToRad(10));
    expect(out.north).toBeCloseTo(12 * t.x, 6);
    expect(out.east).toBeCloseTo(12 * t.y, 6);
    expect(out.tvd).toBeCloseTo(12 * t.z, 6);
  });
});
