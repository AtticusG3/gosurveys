import { degToRad, radToDeg } from "./units";
import type { AppSettings } from "../data/types";

interface MwdRequest {
  gx: number;
  gy: number;
  gz: number;
  bx: number;
  by: number;
  bz: number;
  btotal: number;
  dipAngle: number;
  decl: number;
  gridconv: number;
  lat: number;
  lon: number;
  applyAxial: boolean;
}

interface MwdReply {
  toolface: number;
  inc: number;
  aziRaw: number;
  aziCorrected: number;
  bzCorr: number;
}

export interface ChainStation {
  md: number;
  inc: number;
  azi: number;
  tvd?: number;
  ns?: number;
  ew?: number;
  vSec?: number;
}

interface RecalcRequest {
  anchor: {
    md: number;
    inc: number;
    azi: number;
    tvd: number;
    ns: number;
    ew: number;
  };
  anchorNil: boolean;
  stations: Array<{ md: number; inc: number; azi: number }>;
  vsa: number;
}

interface RecalcReply {
  stations: Array<{
    md: number;
    inc: number;
    azi: number;
    tvd: number;
    ns: number;
    ew: number;
    vSec: number;
  }>;
}

const BRIDGE_TIMEOUT_MS = 8000;

async function postJson<TReq, TReply>(url: string, body: TReq, timeoutMs = BRIDGE_TIMEOUT_MS): Promise<TReply> {
  const maxAttempts = 2;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (!res.ok) {
        throw new Error(`bridge_http_${res.status}`);
      }
      return (await res.json()) as TReply;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await new Promise((resolve) => window.setTimeout(resolve, 200));
      }
    } finally {
      window.clearTimeout(timer);
    }
  }

  const reason = lastErr instanceof Error ? lastErr.message : String(lastErr);
  throw new Error(`bridge_unreachable url=${url} reason=${reason}`);
}

export async function computeMwd(settings: AppSettings, row: {
  gx: number;
  gy: number;
  gz: number;
  bx: number;
  by: number;
  bz: number;
}): Promise<{ tfDeg: number; incDeg: number; aziDeg: number }> {
  const req: MwdRequest = {
    gx: row.gx,
    gy: row.gy,
    gz: row.gz,
    bx: row.bx,
    by: row.by,
    bz: row.bz,
    btotal: settings.geomagnetic.bTotal,
    dipAngle: degToRad(settings.geomagnetic.dipAngleDeg),
    decl: degToRad(settings.geomagnetic.declinationDeg),
    gridconv: degToRad(settings.geomagnetic.gridConvergenceDeg),
    lat: degToRad(settings.geomagnetic.latitudeDeg),
    lon: degToRad(settings.geomagnetic.longitudeDeg),
    applyAxial: settings.geomagnetic.applyAxial
  };
  const reply = await postJson<MwdRequest, MwdReply>(`${settings.bridgeUrl}/api/mwd-station`, req);
  return {
    tfDeg: radToDeg(reply.toolface),
    incDeg: radToDeg(reply.inc),
    aziDeg: radToDeg(reply.aziCorrected)
  };
}

export async function computeMwdBatch(
  settings: AppSettings,
  rows: Array<{ gx: number; gy: number; gz: number; bx: number; by: number; bz: number }>
): Promise<{ results: Array<{ tfDeg: number; incDeg: number; aziDeg: number } | null>; errors: string[] }> {
  if (rows.length === 0) {
    return { results: [], errors: [] };
  }
  const req = {
    rows,
    btotal: settings.geomagnetic.bTotal,
    dipAngle: degToRad(settings.geomagnetic.dipAngleDeg),
    decl: degToRad(settings.geomagnetic.declinationDeg),
    gridconv: degToRad(settings.geomagnetic.gridConvergenceDeg),
    lat: degToRad(settings.geomagnetic.latitudeDeg),
    lon: degToRad(settings.geomagnetic.longitudeDeg),
    applyAxial: settings.geomagnetic.applyAxial
  };
  const reply = await postJson<
    typeof req,
    { results: MwdReply[]; errors: string[] }
  >(`${settings.bridgeUrl}/api/mwd-batch`, req, 180000);
  return {
    results: reply.results.map((r, i) => {
      if (reply.errors[i]) {
        return null;
      }
      return {
        tfDeg: radToDeg(r.toolface),
        incDeg: radToDeg(r.inc),
        aziDeg: radToDeg(r.aziCorrected)
      };
    }),
    errors: reply.errors
  };
}

export async function recalcChain(settings: AppSettings, stations: ChainStation[]): Promise<ChainStation[]> {
  const req: RecalcRequest = {
    anchor: {
      md: settings.anchor.md,
      inc: degToRad(settings.anchor.incDeg),
      azi: degToRad(settings.anchor.aziDeg),
      tvd: settings.anchor.tvd,
      ns: settings.anchor.ns,
      ew: settings.anchor.ew
    },
    anchorNil: false,
    stations: stations.map((s) => ({
      md: s.md,
      inc: degToRad(s.inc),
      azi: degToRad(s.azi)
    })),
    vsa: degToRad(settings.vsaDeg)
  };
  const reply = await postJson<RecalcRequest, RecalcReply>(`${settings.bridgeUrl}/api/recalc-chain`, req);
  return reply.stations.map((s) => ({
    md: s.md,
    inc: radToDeg(s.inc),
    azi: radToDeg(s.azi),
    tvd: s.tvd,
    ns: s.ns,
    ew: s.ew,
    vSec: s.vSec
  }));
}
