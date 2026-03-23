import { describe, expect, it } from "vitest";
import { mapWitsFrameToRow, parseWitsLine } from "../data/wits";

describe("wits parser", () => {
  it("parses record lines", () => {
    const r = parseWitsLine("02301234.5\r\n");
    expect(r).toEqual({ recordId: "0230", value: "1234.5" });
  });

  it("maps frame to internal row", () => {
    const row = mapWitsFrameToRow(
      [
        { recordId: "0230", value: "10.5" },
        { recordId: "1201", value: "1.1" }
      ],
      [
        { internalField: "bitDepthM", recordId: "0230" },
        { internalField: "gx", recordId: "1201" }
      ],
      0,
      [-999.25]
    );
    expect(row.bitDepthM).toBe(10.5);
    expect(row.gx).toBe(1.1);
  });
});
