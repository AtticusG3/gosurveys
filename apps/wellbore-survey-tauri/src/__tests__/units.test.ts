import { describe, expect, it } from "vitest";
import { degToRad, radToDeg, vsecIncrementM } from "../compute/units";

describe("unit conversions", () => {
  it("roundtrips degrees and radians", () => {
    const deg = 123.456;
    expect(radToDeg(degToRad(deg))).toBeCloseTo(deg, 10);
  });

  it("projects displacement onto the section azimuth", () => {
    expect(vsecIncrementM(3, 4, 0)).toBeCloseTo(3);
    expect(vsecIncrementM(3, 4, 90)).toBeCloseTo(4);
    expect(vsecIncrementM(3, 4, 180)).toBeCloseTo(-3);
  });
});
