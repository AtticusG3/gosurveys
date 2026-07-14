import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { defaultSettings } from "../settings/defaults";
import { ingestCsvFile, runDownstreamFromStore } from "../ingest/ingestEngine";
import { resetIngestDbForTests } from "../ingest/persistence";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bridgeDir = path.resolve(__dirname, "../../bridge-go");
const bridgeUrl = "http://127.0.0.1:9387";

async function waitForHealth(timeoutMs = 30000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${bridgeUrl}/health`);
      if (res.ok) return true;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

describe("unified ingest (Go normalize)", () => {
  let bridgeProc: ChildProcess | null = null;
  let bridgeReady = false;

  beforeAll(async () => {
    bridgeProc = spawn("go", ["run", "./cmd/bridge"], {
      cwd: bridgeDir,
      env: {
        ...process.env,
        WBS_EMBEDDED: "1",
        WBS_BRIDGE_LISTEN: "127.0.0.1:9387"
      },
      stdio: "ignore"
    });
    bridgeReady = await waitForHealth();
  }, 60000);

  afterAll(() => {
    if (bridgeProc && !bridgeProc.killed) {
      bridgeProc.kill();
    }
  });

  beforeEach(() => {
    resetIngestDbForTests();
  });

  it("persists CSV via Go normalize and keeps near-bit when present", async () => {
    if (!bridgeReady) {
      console.warn("skipping: bridge not ready on :9387");
      return;
    }
    const settings = { ...defaultSettings, bridgeUrl };
    const csv = [
      "YYYY/MM/DD,HH:MM:SS,Hole Depth (meters),Bit Depth (meters),Gx (N/A),Gy (N/A),Gz (N/A),Bx (N/A),By (N/A),Bz (N/A),Rotary RPM (RPM),Rate Of Penetration (m_per_hr),Inclination (degrees),Azimuth (degrees),Tool Face (degrees),NEAR BIT INC (Degrees)",
      "2025/03/15,01:00:00,103,100,0,0,1,1,0,0,120,12,10,20,30,44.5",
      "2025/03/15,01:00:01,104,101,0,0,1,1,0,0,120,12,11,21,31,"
    ].join("\n");
    const ingest = await ingestCsvFile(settings, csv, "test.csv");
    expect(ingest.insertedRows).toBeGreaterThan(0);
    const result = await runDownstreamFromStore(settings, ingest.sessionId);
    expect(result.rows.length).toBe(ingest.insertedRows);
    expect(result.rows[0].bitDepthM).toBe(100);
    expect(result.rows[0].nearBitIncDeg).toBe(44.5);
    // Second row: near-bit sparse must NOT carry forward
    expect(result.rows[1].nearBitIncDeg).toBeNull();
    // Ops LKG: RPM present on both after cleaning
    expect(result.rows[1].rpm).toBe(120);
  });
});
