import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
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
  let binDir = "";

  beforeAll(async () => {
    // Built, not `go run`: killing `go run` on Windows leaves its child holding the port for the next run.
    binDir = mkdtempSync(path.join(tmpdir(), "bridge-test-"));
    const exe = path.join(binDir, "bridge.exe");
    execFileSync("go", ["build", "-o", exe, "./cmd/bridge"], { cwd: bridgeDir });
    bridgeProc = spawn(exe, [], {
      env: {
        ...process.env,
        WBS_EMBEDDED: "1",
        WBS_BRIDGE_LISTEN: "127.0.0.1:9387"
      },
      stdio: "ignore"
    });
    expect(await waitForHealth(), "bridge did not start on :9387").toBe(true);
  }, 120000);

  afterAll(async () => {
    if (bridgeProc && bridgeProc.exitCode === null) {
      const exited = new Promise((resolve) => bridgeProc?.once("exit", resolve));
      bridgeProc.kill();
      await exited;
    }
    if (binDir) rmSync(binDir, { recursive: true, force: true, maxRetries: 5 });
  });

  beforeEach(() => {
    resetIngestDbForTests();
  });

  it("persists CSV via Go normalize and keeps near-bit when present", async () => {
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

  it("projects from a survey using the live engine", async () => {
    const settings = { ...defaultSettings, bridgeUrl, enableRawSensorSurveys: false };
    const row = (s: number, depth: number, nearBit: string): string =>
      `15/03/2025,01:00:0${s},${depth},${depth},120,12,45,90,30,${nearBit}`;
    const csv = [
      "YYYY/MM/DD,HH:MM:SS,Hole Depth (meters),Bit Depth (meters),Rotary RPM (RPM),Rate Of Penetration (m_per_hr),Inclination (degrees),Azimuth (degrees),Tool Face (degrees),NEAR BIT INC (Degrees)",
      row(0, 100, ""), row(1, 110, "47"), row(2, 110.5, "")
    ].join("\n");
    const ingest = await ingestCsvFile(settings, csv, "projection.csv");
    const { rows, errors } = await runDownstreamFromStore(settings, ingest.sessionId);
    expect(errors).toEqual([]);
    expect(rows[0].surveyAccepted).toBe(true);
    expect(rows.slice(1).map((r) => r.projectionMethodId)).toEqual(["inc_near_bit_comp_2d", "tangent"]);
    expect(rows[1].incComputedDeg).toBeCloseTo(46.3); // 65% of the way from 45 to 47
    expect(rows[1].tvd! - rows[0].tvd!).toBeCloseTo(10 * Math.cos((45.65 * Math.PI) / 180), 2);
    expect(rows[2].incComputedDeg).toBeCloseTo(45);
  });
});
