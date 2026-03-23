import { describe, expect, it } from "vitest";
import { degToRad, radToDeg } from "../compute/units";

describe("unit conversions", () => {
  it("roundtrips degrees and radians", () => {
    const deg = 123.456;
    expect(radToDeg(degToRad(deg))).toBeCloseTo(deg, 10);
  });
});
