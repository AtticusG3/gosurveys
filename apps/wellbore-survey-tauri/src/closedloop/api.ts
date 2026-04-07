// ---------------------------------------------------------------------------
// Closed-loop optimisation API client – calls the Go bridge HTTP endpoints
// registered in bridge-go/cmd/bridge/closedloop.go
// ---------------------------------------------------------------------------

import type {
  CandidateRecord,
  ClosedLoopStatus,
  ComparisonReport,
  DatasetManifest,
  EvaluationOptions,
  OptimizationResult,
  OverlayConfig,
  PromotionResult,
  PromotionStatus,
  ReplayResult,
  ScoreResult,
} from "./types";

const TIMEOUT_MS = 30_000;

export interface ClosedLoopDatasetRow {
  timestampMs: number;
  md: number;
  inc: number;
  azi: number;
  tvd: number;
  ns: number;
  ew: number;
  bitDepthM: number;
  holeDepthM: number;
  gx: number;
  gy: number;
  gz: number;
  bx: number;
  by: number;
  bz: number;
  rpm: number;
  ropMPerHr: number;
  dlsDeg30m: number;
  toolfaceDeg: number;
  isSurvey: boolean;
  qualityFlag: string;
}

export interface ClosedLoopDatasetRegistrationRequest {
  manifest: {
    id?: string;
    name: string;
    description: string;
    version: string;
    qualityStats: {
      totalRows: number;
      validRows: number;
      excludedRows: number;
      nullSentinel: number;
    };
  };
  wells: Array<{
    wellId: string;
    rows: ClosedLoopDatasetRow[];
  }>;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function postJson<TReq, TReply>(url: string, body: TReq): Promise<TReply> {
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`closedloop_http_${res.status}`);
  return (await res.json()) as TReply;
}

async function getJson<TReply>(url: string): Promise<TReply> {
  const res = await fetchWithTimeout(url, {});
  if (!res.ok) throw new Error(`closedloop_http_${res.status}`);
  return (await res.json()) as TReply;
}

// GET /api/closedloop/status
export async function fetchClosedLoopStatus(
  bridgeUrl: string,
): Promise<ClosedLoopStatus> {
  return getJson<ClosedLoopStatus>(`${bridgeUrl}/api/closedloop/status`);
}

// GET /api/closedloop/datasets
export async function listDatasets(
  bridgeUrl: string,
): Promise<DatasetManifest[]> {
  return getJson<DatasetManifest[]>(`${bridgeUrl}/api/closedloop/datasets`);
}

// POST /api/closedloop/datasets
export async function registerDataset(
  bridgeUrl: string,
  req: ClosedLoopDatasetRegistrationRequest,
): Promise<{ id: string; accepted: boolean }> {
  return postJson<ClosedLoopDatasetRegistrationRequest, { id: string; accepted: boolean }>(
    `${bridgeUrl}/api/closedloop/datasets`,
    req,
  );
}

// POST /api/closedloop/datasets/synthetic
export async function generateSyntheticDataset(
  bridgeUrl: string,
): Promise<DatasetManifest> {
  return postJson<Record<string, never>, DatasetManifest>(
    `${bridgeUrl}/api/closedloop/datasets/synthetic`,
    {},
  );
}

// POST /api/closedloop/replay
// Tested via dynamic import in closedloop.test.ts (stubs must load first).
// fallow-ignore-next-line unused-export
export async function runReplay(
  bridgeUrl: string,
  datasetId: string,
  overlayConfigId?: string,
): Promise<ReplayResult> {
  return postJson<{ datasetId: string; overlayConfigId?: string }, ReplayResult>(
    `${bridgeUrl}/api/closedloop/replay`,
    { datasetId, overlayConfigId },
  );
}

// POST /api/closedloop/evaluate
export async function runEvaluation(
  bridgeUrl: string,
  datasetId: string,
  overlay?: OverlayConfig,
  opts?: EvaluationOptions,
): Promise<ScoreResult> {
  const reqBody: {
    datasetId: string;
    overlayConfig?: OverlayConfig;
    residualMode?: string;
    residualGain?: number;
  } = { datasetId, overlayConfig: overlay };
  if (opts?.residualMode === "linear") {
    reqBody.residualMode = "linear";
    if (opts.residualGain != null) reqBody.residualGain = opts.residualGain;
  }
  return postJson<typeof reqBody, ScoreResult>(
    `${bridgeUrl}/api/closedloop/evaluate`,
    reqBody,
  );
}

// POST /api/closedloop/optimize
export async function runOptimization(
  bridgeUrl: string,
  datasetId: string,
  strategy: string,
  maxIterations: number,
): Promise<OptimizationResult> {
  return postJson<
    { datasetId: string; strategy: string; maxIterations: number },
    OptimizationResult
  >(`${bridgeUrl}/api/closedloop/optimize`, {
    datasetId,
    strategy,
    maxIterations,
  });
}

// GET /api/closedloop/candidates
export async function listCandidates(
  bridgeUrl: string,
): Promise<CandidateRecord[]> {
  return getJson<CandidateRecord[]>(`${bridgeUrl}/api/closedloop/candidates`);
}

// POST /api/closedloop/candidates/{id}/promote
export async function promoteCandidate(
  bridgeUrl: string,
  candidateId: string,
  status: PromotionStatus,
  enforceGuardrails = true,
): Promise<PromotionResult> {
  const url = `${bridgeUrl}/api/closedloop/candidates/${candidateId}/promote`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, enforceGuardrails }),
  });
  const data = (await res.json()) as PromotionResult & { error?: string };
  if (res.status === 422) {
    return {
      ok: false,
      decision: data.decision ?? {
        allowed: false,
        reasons: ["promotion rejected by server"],
        guardrails_passed: false,
      },
    };
  }
  if (!res.ok) throw new Error(`closedloop_http_${res.status}`);
  return data;
}

// POST /api/closedloop/compare
export async function compareCandidate(
  bridgeUrl: string,
  candidateId: string,
): Promise<ComparisonReport> {
  return postJson<{ candidateId: string }, ComparisonReport>(
    `${bridgeUrl}/api/closedloop/compare`,
    { candidateId },
  );
}
