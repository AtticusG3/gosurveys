import { describe, expect, it } from "vitest";
import { mapWitsFrameToRow, parseWitsLine } from "../data/wits";

describe("wits parser", () => {
  it("parses record lines", () => {
    const r = parseWitsLine("02301234.5\r\n");
    expect(r).toEqual({ recordId: "0230", value: "1234.5" });
  });

  it("maps frame to internal row including attitude when mapped", () => {
    const row = mapWitsFrameToRow(
      [
        { recordId: "0230", value: "10.5" },
        { recordId: "1201", value: "1.1" },
        { recordId: "0113", value: "12.3" },
        { recordId: "0114", value: "45.6" },
        { recordId: "0115", value: "90" }
      ],
      [
        { internalField: "bitDepthM", recordId: "0230" },
        { internalField: "gx", recordId: "1201" },
        { internalField: "incDeg", recordId: "0113" },
        { internalField: "aziDeg", recordId: "0114" },
        { internalField: "toolfaceDeg", recordId: "0115" }
      ],
      0,
      [-999.25]
    );
    expect(row.bitDepthM).toBe(10.5);
    expect(row.gx).toBe(1.1);
    expect(row.incDeg).toBe(12.3);
    expect(row.aziDeg).toBe(45.6);
    expect(row.toolfaceDeg).toBe(90);
  });
});
