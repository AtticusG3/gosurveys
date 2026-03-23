import { describe, expect, it } from "vitest";
import { parseCsvToRows } from "../data/csv";
import { defaultSettings } from "../settings/defaults";

describe("csv parser", () => {
  it("converts sentinels to null", () => {
    const csv = [
      "YYYY/MM/DD,HH:MM:SS,Bit Depth (meters),Gx (N/A),Gy (N/A),Gz (N/A),Bx (N/A),By (N/A),Bz (N/A),Rotary RPM (RPM),Rate Of Penetration (m_per_hr),Inclination (degrees),Azimuth (degrees),Tool Face (degrees)",
      "2025/03/15,01:00:00,100,-999.25,2,3,4,5,6,120,12,10,20,30"
    ].join("\n");
    const rows = parseCsvToRows(csv, defaultSettings.csvMapping, defaultSettings.csvSentinels);
    expect(rows).toHaveLength(1);
    expect(rows[0].gx).toBeNull();
    expect(rows[0].gy).toBe(2);
  });

  it("supports manual #index mapping", () => {
    const csv = [
      "colA,colB,colC,colD,colE,colF,colG,colH,colI,colJ,colK,colL,colM,colN",
      "2025/03/15,01:00:00,100,120,12,1,2,3,4,5,6,10,20,30"
    ].join("\n");
    const rows = parseCsvToRows(
      csv,
      {
        date: "#0",
        time: "#1",
        bitDepthM: "#2",
        rpm: "#3",
        ropMPerHr: "#4",
        gx: "#5",
        gy: "#6",
        gz: "#7",
        bx: "#8",
        by: "#9",
        bz: "#10",
        inclinationDeg: "#11",
        azimuthDeg: "#12",
        toolfaceDeg: "#13",
        nearBitIncDeg: "#11"
      },
      defaultSettings.csvSentinels
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].timestamp).toBe("2025/03/15 01:00:00");
    expect(rows[0].bitDepthM).toBe(100);
    expect(rows[0].bz).toBe(6);
  });
});
