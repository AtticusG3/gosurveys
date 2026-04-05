// ---------------------------------------------------------------------------
// Closed-loop optimisation API client – calls the Go bridge HTTP endpoints
// registered in bridge-go/cmd/bridge/closedloop.go
// ---------------------------------------------------------------------------

import type {
  CandidateRecord,
  ClosedLoopStatus,
  ComparisonReport,
  DatasetManifest,
  OptimizationResult,
  OverlayConfig,
  PromotionResult,
  PromotionStatus,
  ReplayResult,
  ScoreResult,
} from "./types";

const TIMEOUT_MS = 30_000;

async function postJson<TReq, TReply>(url: string, body: TReq): Promise<TReply> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`closedloop_http_${res.status}`);
    return (await res.json()) as TReply;
  } finally {
    window.clearTimeout(timer);
  }
}

async function getJson<TReply>(url: string): Promise<TReply> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`closedloop_http_${res.status}`);
    return (await res.json()) as TReply;
  } finally {
    window.clearTimeout(timer);
  }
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
): Promise<ScoreResult> {
  return postJson<{ datasetId: string; overlayConfig?: OverlayConfig }, ScoreResult>(
    `${bridgeUrl}/api/closedloop/evaluate`,
    { datasetId, overlayConfig: overlay },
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
): Promise<PromotionResult> {
  return postJson<{ status: PromotionStatus }, PromotionResult>(
    `${bridgeUrl}/api/closedloop/candidates/${candidateId}/promote`,
    { status },
  );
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
