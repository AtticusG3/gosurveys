import { describe, expect, it, beforeEach } from "vitest";
import { defaultSettings } from "../settings/defaults";
import { ingestCsvFile, runDownstreamFromStore } from "../ingest/ingestEngine";
import { resetIngestDbForTests } from "../ingest/persistence";

describe("unified ingest", () => {
  beforeEach(() => {
    resetIngestDbForTests();
  });

  it("persists CSV via ingest and runs pipeline from store", async () => {
    const csv = [
      "YYYY/MM/DD,HH:MM:SS,Hole Depth (meters),Bit Depth (meters),Gx (N/A),Gy (N/A),Gz (N/A),Bx (N/A),By (N/A),Bz (N/A),Rotary RPM (RPM),Rate Of Penetration (m_per_hr),Inclination (degrees),Azimuth (degrees),Tool Face (degrees)",
      "2025/03/15,01:00:00,103,100,0,0,1,1,0,0,120,12,10,20,30",
      "2025/03/15,01:00:01,104,101,0,0,1,1,0,0,120,12,11,21,31"
    ].join("\n");
    const ingest = await ingestCsvFile(defaultSettings, csv, "test.csv");
    expect(ingest.insertedRows).toBeGreaterThan(0);
    const result = await runDownstreamFromStore(defaultSettings, ingest.sessionId);
    expect(result.rows.length).toBe(ingest.insertedRows);
    expect(result.rows[0].bitDepthM).toBe(100);
  });
});
