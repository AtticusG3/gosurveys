import { describe, expect, it } from "vitest";
import { parseCsvToRows } from "../data/csv";
import { defaultSettings } from "../settings/defaults";

describe("csv parser", () => {
  it("converts sentinels to null", () => {
    const csv = [
      "YYYY/MM/DD,HH:MM:SS,Hole Depth (meters),Bit Depth (meters),Gx (N/A),Gy (N/A),Gz (N/A),Bx (N/A),By (N/A),Bz (N/A),Rotary RPM (RPM),Rate Of Penetration (m_per_hr),Inclination (degrees),Azimuth (degrees),Tool Face (degrees)",
      "2025/03/15,01:00:00,103,100,-999.25,2,3,4,5,6,120,12,10,20,30"
    ].join("\n");
    const rows = parseCsvToRows(csv, defaultSettings.csvMapping, defaultSettings.csvSentinels);
    expect(rows).toHaveLength(1);
    expect(rows[0].gx).toBeNull();
    expect(rows[0].gy).toBe(2);
  });

  it("supports manual #index mapping", () => {
    const csv = [
      "colA,colB,colC,colD,colE,colF,colG,colH,colI,colJ,colK,colL,colM,colN,colO",
      "2025/03/15,01:00:00,105,100,120,12,1,2,3,4,5,6,10,20,30"
    ].join("\n");
    const rows = parseCsvToRows(
      csv,
      {
        date: "#0",
        time: "#1",
        holeDepthM: "#2",
        bitDepthM: "#3",
        rpm: "#4",
        ropMPerHr: "#5",
        torque: "#14",
        pumpRate1Lpm: "#14",
        pumpRate2Lpm: "#14",
        pumpRate3Lpm: "#14",
        pumpRateTotalLpm: "#14",
        gx: "#6",
        gy: "#7",
        gz: "#8",
        bx: "#9",
        by: "#10",
        bz: "#11",
        inclinationDeg: "#12",
        azimuthDeg: "#13",
        toolfaceDeg: "#14",
        nearBitIncDeg: "#12"
      },
      defaultSettings.csvSentinels
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].timestamp).toBe("2025/03/15 01:00:00");
    expect(rows[0].bitDepthM).toBe(100);
    expect(rows[0].bz).toBe(6);
  });
});
