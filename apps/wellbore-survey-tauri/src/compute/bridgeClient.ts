import { bTotalGaussFromNanotesla, degToRad, radToDeg } from "./units";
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
  gate: {
    mode: AppSettings["geomagnetic"]["sucopGate"]["mode"];
    enableObservability: number;
    disableObservability: number;
    useMinPredictedAxialField: boolean;
    minPredictedAxialField: number;
    useMaxTotalFieldError: boolean;
    maxTotalFieldError: number;
    useMaxAxialFieldError: boolean;
    maxAxialFieldError: number;
    hasPreviousState: boolean;
    previousState: "ENABLED" | "DISABLED";
  };
}

export interface SucopGateDiagnostics {
  mode: AppSettings["geomagnetic"]["sucopGate"]["mode"];
  allowSucop: boolean;
  nextState: "ENABLED" | "DISABLED";
  observability: number;
  predictedAxial: number;
  hasTotalFieldError: boolean;
  totalFieldError: number;
  hasAxialFieldError: boolean;
  axialFieldError: number;
  reasons: string[];
  dotProduct: number;
  disagreesLegacy: boolean;
}

interface MwdReply {
  toolface: number;
  inc: number;
  aziRaw: number;
  aziCorrected: number;
  bzCorr: number;
  bzCorrApplied: boolean;
  gate: SucopGateDiagnostics;
}

export interface MwdSolvedResult {
  tfDeg: number;
  incDeg: number;
  aziDeg: number;
  gate: SucopGateDiagnostics;
  bzCorrApplied: boolean;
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
    vSec: number;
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
const MWD_BATCH_TIMEOUT_MS = 180000;
const MWD_BATCH_CHUNK_SIZE = 256;

async function postJson<TReq, TReply>(url: string, body: TReq, timeoutMs = BRIDGE_TIMEOUT_MS): Promise<TReply> {
  const maxAttempts = 2;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
      const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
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
        await new Promise((resolve) => globalThis.setTimeout(resolve, 200));
      }
    } finally {
      globalThis.clearTimeout(timer);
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
}): Promise<MwdSolvedResult> {
  const gate = settings.geomagnetic.sucopGate;
  const req: MwdRequest = {
    gx: row.gx,
    gy: row.gy,
    gz: row.gz,
    bx: row.bx,
    by: row.by,
    bz: row.bz,
    btotal: bTotalGaussFromNanotesla(settings.geomagnetic.bTotal),
    dipAngle: degToRad(settings.geomagnetic.dipAngleDeg),
    decl: degToRad(settings.geomagnetic.declinationDeg),
    gridconv: degToRad(settings.geomagnetic.gridConvergenceDeg),
    lat: degToRad(settings.geomagnetic.latitudeDeg),
    lon: degToRad(settings.geomagnetic.longitudeDeg),
    applyAxial: settings.geomagnetic.applyAxial,
    gate: {
      mode: gate.mode,
      enableObservability: gate.enableObservability,
      disableObservability: gate.disableObservability,
      useMinPredictedAxialField: gate.useMinPredictedAxialField,
      minPredictedAxialField: gate.minPredictedAxialField,
      useMaxTotalFieldError: gate.useMaxTotalFieldError,
      maxTotalFieldError: gate.maxTotalFieldError,
      useMaxAxialFieldError: gate.useMaxAxialFieldError,
      maxAxialFieldError: gate.maxAxialFieldError,
      hasPreviousState: false,
      previousState: "DISABLED"
    }
  };
  const reply = await postJson<MwdRequest, MwdReply>(`${settings.bridgeUrl}/api/mwd-station`, req);
  return {
    tfDeg: radToDeg(reply.toolface),
    incDeg: radToDeg(reply.inc),
    aziDeg: radToDeg(reply.aziCorrected),
    gate: reply.gate,
    bzCorrApplied: reply.bzCorrApplied
  };
}

export async function computeMwdBatch(
  settings: AppSettings,
  rows: Array<{ gx: number; gy: number; gz: number; bx: number; by: number; bz: number }>
): Promise<{ results: Array<MwdSolvedResult | null>; errors: string[] }> {
  if (rows.length === 0) {
    return { results: [], errors: [] };
  }
  const gate = settings.geomagnetic.sucopGate;
  const makeReq = (batchRows: typeof rows) => ({
    rows: batchRows,
    btotal: bTotalGaussFromNanotesla(settings.geomagnetic.bTotal),
    dipAngle: degToRad(settings.geomagnetic.dipAngleDeg),
    decl: degToRad(settings.geomagnetic.declinationDeg),
    gridconv: degToRad(settings.geomagnetic.gridConvergenceDeg),
    lat: degToRad(settings.geomagnetic.latitudeDeg),
    lon: degToRad(settings.geomagnetic.longitudeDeg),
    applyAxial: settings.geomagnetic.applyAxial,
    gate: {
      mode: gate.mode,
      enableObservability: gate.enableObservability,
      disableObservability: gate.disableObservability,
      useMinPredictedAxialField: gate.useMinPredictedAxialField,
      minPredictedAxialField: gate.minPredictedAxialField,
      useMaxTotalFieldError: gate.useMaxTotalFieldError,
      maxTotalFieldError: gate.maxTotalFieldError,
      useMaxAxialFieldError: gate.useMaxAxialFieldError,
      maxAxialFieldError: gate.maxAxialFieldError,
      hasPreviousState: false,
      previousState: "DISABLED" as const
    }
  });

  const allResults: Array<MwdSolvedResult | null> = new Array(rows.length).fill(null);
  const allErrors: string[] = new Array(rows.length).fill("");
  for (let offset = 0; offset < rows.length; offset += MWD_BATCH_CHUNK_SIZE) {
    const batchRows = rows.slice(offset, offset + MWD_BATCH_CHUNK_SIZE);
    const req = makeReq(batchRows);
    const reply = await postJson<
      typeof req,
      { results: MwdReply[]; errors: string[] }
    >(`${settings.bridgeUrl}/api/mwd-batch`, req, MWD_BATCH_TIMEOUT_MS);
    for (let i = 0; i < batchRows.length; i += 1) {
      const err = reply.errors[i];
      const globalIndex = offset + i;
      if (err) {
        allErrors[globalIndex] = err;
        allResults[globalIndex] = null;
        continue;
      }
      const r = reply.results[i];
      if (!r) {
        allErrors[globalIndex] = "empty_mwd_reply";
        allResults[globalIndex] = null;
        continue;
      }
      allResults[globalIndex] = {
        tfDeg: radToDeg(r.toolface),
        incDeg: radToDeg(r.inc),
        aziDeg: radToDeg(r.aziCorrected),
        gate: r.gate,
        bzCorrApplied: r.bzCorrApplied
      };
    }
  }
  return { results: allResults, errors: allErrors };
}

export async function recalcChain(settings: AppSettings, stations: ChainStation[]): Promise<ChainStation[]> {
  return recalcChainFromAnchor(settings, stations, {
    md: settings.anchor.md,
    inc: settings.anchor.incDeg,
    azi: settings.anchor.aziDeg,
    tvd: settings.anchor.tvd,
    ns: settings.anchor.ns,
    ew: settings.anchor.ew,
    vSec: 0
  });
}

export async function recalcChainFromAnchor(
  settings: AppSettings,
  stations: ChainStation[],
  anchor: { md: number; inc: number; azi: number; tvd: number; ns: number; ew: number; vSec: number }
): Promise<ChainStation[]> {
  const req: RecalcRequest = {
    anchor: {
      md: anchor.md,
      inc: degToRad(anchor.inc),
      azi: degToRad(anchor.azi),
      tvd: anchor.tvd,
      ns: anchor.ns,
      ew: anchor.ew,
      vSec: anchor.vSec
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

/** Sparse channel sample from Go ingest.NormalizeBatch. */
export interface NormalizeChannelSample {
  id: string;
  value: number;
  present: boolean;
  observedAtMs: number;
  ageMs: number;
  quality: string;
}

export interface NormalizeFrameIn {
  eventTimeMs: number;
  receiveTimeMs: number;
  sourceOrdinal: number;
  sourceType: string;
  sessionStartedAtMs?: number;
  timestampDisplay: string;
  timestampFallback?: boolean;
  channels: Array<{ id: string; value: number }>;
}

export interface NormalizedFrameOut {
  eventTimeMs: number;
  receiveTimeMs: number;
  sourceOrdinal: number;
  sourceType: string;
  timestampDisplay: string;
  dedupKey: string;
  qualityFlags: number;
  channels: NormalizeChannelSample[];
}

export interface NormalizeRejection {
  stage: string;
  reasonCode: string;
  detail?: string;
  sourceOrdinal: number;
  eventTimeMs: number;
}

export interface NormalizeCheckpoint {
  lkg: Array<{ id: string; value: number; observedAtMs: number }>;
  lastEventMs: number;
  lastSig?: number[];
  lastSigValid?: boolean[];
  hasLastEmitted: boolean;
}

export interface NormalizeBatchConfig {
  sentinels?: number[];
  opsLkgTtlMs?: number;
  witsWarmupMs?: number;
  rulesVersion?: number;
}

export interface NormalizeBatchResult {
  frames: NormalizedFrameOut[];
  rejects: NormalizeRejection[];
  checkpoint: NormalizeCheckpoint;
}

const NORMALIZE_BATCH_TIMEOUT_MS = 180000;
const NORMALIZE_BATCH_CHUNK_SIZE = 2000;

export async function normalizeBatch(
  settings: AppSettings,
  frames: NormalizeFrameIn[],
  config: NormalizeBatchConfig = {},
  startCheckpoint?: NormalizeCheckpoint | null
): Promise<NormalizeBatchResult> {
  if (frames.length === 0) {
    return {
      frames: [],
      rejects: [],
      checkpoint: startCheckpoint ?? { lkg: [], lastEventMs: 0, hasLastEmitted: false }
    };
  }

  const cfg = {
    sentinels: config.sentinels ?? settings.csvSentinels ?? [-999.25],
    opsLkgTtlMs: config.opsLkgTtlMs ?? settings.projection?.staleSignalThresholdMs ?? 300_000,
    witsWarmupMs: config.witsWarmupMs ?? 3000,
    rulesVersion: config.rulesVersion ?? 1
  };

  let checkpoint: NormalizeCheckpoint | null | undefined = startCheckpoint ?? null;
  const allFrames: NormalizedFrameOut[] = [];
  const allRejects: NormalizeRejection[] = [];

  for (let offset = 0; offset < frames.length; offset += NORMALIZE_BATCH_CHUNK_SIZE) {
    const chunk = frames.slice(offset, offset + NORMALIZE_BATCH_CHUNK_SIZE);
    const req = {
      frames: chunk,
      config: cfg,
      checkpoint: checkpoint ?? undefined
    };
    const reply = await postJson<typeof req, NormalizeBatchResult>(
      `${settings.bridgeUrl}/api/normalize-batch`,
      req,
      NORMALIZE_BATCH_TIMEOUT_MS
    );
    allFrames.push(...reply.frames);
    allRejects.push(...reply.rejects);
    checkpoint = reply.checkpoint;
  }

  return {
    frames: allFrames,
    rejects: allRejects,
    checkpoint: checkpoint ?? { lkg: [], lastEventMs: 0, hasLastEmitted: false }
  };
}

/** One Go ProjectionContext item (degrees / metres; camelCase JSON). */
export interface ProjectAheadContext {
  base: {
    md: number;
    incDeg: number;
    aziDeg: number;
    northM: number;
    eastM: number;
    tvdM: number;
    vSecM: number;
  };
  recentSurveys: Array<{
    md: number;
    incDeg: number;
    aziDeg: number;
    northM?: number;
    eastM?: number;
    tvdM?: number;
    vSecM?: number;
  }>;
  realtime: {
    latest: ProjectAheadRealtimeSample;
    recent: ProjectAheadRealtimeSample[];
  };
  policy: {
    maxProjectionAdvanceM: number;
    maxAllowedSampleGapMs: number;
    trendMinRecentSurveys: number;
    trendMaxAziSpanDeg: number;
    inc2dBlendWeight: number;
    slideMinRpmForRotate: number;
    slideMaxRpmForSlide: number;
    minRopMPerHrForDrilling: number;
    motorBendDeg: number | null;
    incNearBitCompKb: number;
    staleSignalThresholdMs: number;
    telemetryLagSec: number;
  };
  derivation: {
    rpmSlideMax: number;
    rpmRotateMin: number;
    minRopForDrilling: number;
    minStableSlideSamples: number;
    minStableSlideDurationMs: number;
    minStableSlideAdvanceM: number;
    tfStabilityToleranceDeg: number;
    maxAllowedSampleGapMs: number;
    compensationMode: string;
    slideDeltaStartTrimSamples: number;
    slideDeltaEndTrimSamples: number;
    pumpOnLpm: number;
  };
  evaluationTimeMs: number;
  vsaDeg: number;
  pdp: {
    dlsDegPerCL: number;
    mode: number;
    nearBitIncRad: number;
    nearBitToolfaceHSRad: number;
    rpm: number;
    ropMPerHr: number;
    useMetricMD: boolean;
  };
}

export interface ProjectAheadRealtimeSample {
  id: string;
  sampleTimeMs: number;
  depthBitM: number | null;
  depthHoleM: number | null;
  incNearBitRawDeg: number | null;
  toolfaceRawDeg: number | null;
  rpm: number | null;
  ropMPerHr: number | null;
  pumpTotalLpm: number | null;
  rigStateHint?: string;
  rigSubStateHint?: string;
}

export interface ProjectAheadResult {
  methodId: string;
  eligible: { ok: boolean; reasons: string[]; warnings: string[] };
  state: {
    mdProjM: number;
    incProjDeg: number | null;
    aziProjDeg: number | null;
    northProjM: number;
    eastProjM: number;
    tvdProjM: number;
  } | null;
  confidence: {
    totalScore: number;
    confidenceClass: string;
  };
}

export interface ProjectAheadEngineOutput {
  primary: ProjectAheadResult;
  alternates: ProjectAheadResult[];
  selectionReason: string;
  derived: {
    rigState: { valid: boolean; value: string };
    advanceMd: { valid: boolean; value: number };
  };
}

const PROJECT_AHEAD_TIMEOUT_MS = 120000;
const PROJECT_AHEAD_CHUNK = 64;

export async function projectAheadBatch(
  settings: AppSettings,
  items: ProjectAheadContext[]
): Promise<ProjectAheadEngineOutput[]> {
  if (items.length === 0) return [];
  const all: ProjectAheadEngineOutput[] = new Array(items.length);
  for (let offset = 0; offset < items.length; offset += PROJECT_AHEAD_CHUNK) {
    const chunk = items.slice(offset, offset + PROJECT_AHEAD_CHUNK);
    const reply = await postJson<{ items: ProjectAheadContext[] }, { outputs: ProjectAheadEngineOutput[] }>(
      `${settings.bridgeUrl}/api/project-ahead-batch`,
      { items: chunk },
      PROJECT_AHEAD_TIMEOUT_MS
    );
    for (let i = 0; i < chunk.length; i += 1) {
      all[offset + i] = reply.outputs[i];
    }
  }
  return all;
}
