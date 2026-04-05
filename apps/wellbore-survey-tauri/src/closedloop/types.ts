// ---------------------------------------------------------------------------
// Closed-loop optimisation types – mirrors closedloop/types/types.go
// ---------------------------------------------------------------------------

export interface DataQualityStats {
  totalRows: number;
  validRows: number;
  excludedRows: number;
  nullSentinel: number;
}

export interface DatasetManifest {
  id: string;
  name: string;
  description: string;
  wellCount: number;
  rowCount: number;
  createdAt: string;
  version: string;
  qualityStats: DataQualityStats;
}

export interface WellRow {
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

export interface WellRecord {
  wellId: string;
  rows: WellRow[];
}

export interface ProjectionSnapshot {
  stepIndex: number;
  wellId: string;
  timestampMs: number;
  fromMd: number;
  projectedMd: number;
  projectedTvd: number;
  projectedNs: number;
  projectedEw: number;
  projectedIncDeg: number;
  projectedAziDeg: number;
  methodUsed: string;
}

export interface TruthMatch {
  projection: ProjectionSnapshot;
  truthMd: number;
  truthTvd: number;
  truthNs: number;
  truthEw: number;
  truthIncDeg: number;
  truthAziDeg: number;
  matchQuality: string;
  mdDelta: number;
}

export interface OverlayConfig {
  id: string;
  version: string;
  description: string;
  parameters: Record<string, number>;
  createdAt: string;
}

export interface ParameterBound {
  name: string;
  min: number;
  max: number;
  step: number;
}

export interface ScoreMetrics {
  meanPositionalErrorM: number;
  meanTvdErrorM: number;
  meanIncErrorDeg: number;
  meanAziErrorDeg: number;
  rmsPositionalErrorM: number;
  maxPositionalErrorM: number;
  medianPositionalErrorM: number;
  p95PositionalErrorM: number;
}

export interface SliceMetric {
  sliceName: string;
  matchCount: number;
  meanPositionalErrorM: number;
  rmsPositionalErrorM: number;
  meanTvdErrorM: number;
  meanIncErrorDeg: number;
  meanAziErrorDeg: number;
}

export interface TailRiskStats {
  worstDecileMeanErrorM: number;
  worstDecileMaxErrorM: number;
  p99PositionalErrorM: number;
  exceedsThresholdCount: number;
  exceedsThresholdPercent: number;
}

export interface GuardrailCheck {
  passed: boolean;
  failures: string[];
  maxAllowedMeanErrorM: number;
  maxAllowedP95ErrorM: number;
  maxAllowedTailRiskM: number;
  minRequiredMatchCount: number;
}

export interface ScoreResult {
  runId: string;
  datasetId: string;
  configId: string;
  scoringVersion: string;
  overallScore: number;
  metrics: ScoreMetrics;
  sliceMetrics: SliceMetric[];
  tailRisk: TailRiskStats;
  guardrails: GuardrailCheck;
  matchCount: number;
  computedAt: string;
}

export type PromotionStatus =
  | "draft"
  | "evaluated"
  | "approved"
  | "active"
  | "rejected"
  | "archived";

export interface CandidateRecord {
  id: string;
  parentId: string;
  datasetId: string;
  datasetVersion: string;
  scoringVersion: string;
  overlayConfig: OverlayConfig;
  residualModelRef: string;
  score: ScoreResult;
  baselineScore?: ScoreResult;
  runtimeMs: number;
  status: PromotionStatus;
  createdAt: string;
  promotedAt?: string;
  promotedBy?: string;
  notes: string;
}

export interface OptimisationRun {
  id: string;
  datasetId: string;
  strategy: string;
  status: string;
  candidates: string[];
  bestScore: number;
  baseScore: number;
  iterations: number;
  startedAt: string;
  completedAt?: string;
  config: unknown;
}

export interface ResidualModel {
  id: string;
  type: string;
  version: string;
  weights: Record<string, number>;
  createdAt: string;
  datasetId: string;
  description: string;
}

export interface ResidualCorrection {
  tvdCorrectionM: number;
  nsCorrectionM: number;
  ewCorrectionM: number;
  incCorrectionDeg: number;
  aziCorrectionDeg: number;
}

export interface SliceComparison {
  sliceName: string;
  baselineMeanErr: number;
  candidateMeanErr: number;
  improvement: number;
}

export interface ComparisonReport {
  baselineScore: ScoreResult;
  candidateScore: ScoreResult;
  candidateId: string;
  scoreDelta: number;
  metricDeltas: ScoreMetrics;
  sliceComparisons: SliceComparison[];
  guardrailsPassed: boolean;
  recommendation: string;
}

// GET /api/closedloop/status response shape
export interface ClosedLoopStatus {
  datasetCount: number;
  candidateCount: number;
  activeCandidate: CandidateRecord | null;
  baselineScore: ScoreResult | null;
  scoringVersion: string;
}

// POST /api/closedloop/replay response shape (from replay.ReplayResult)
export interface WellReplayResult {
  wellId: string;
  snapshots: ProjectionSnapshot[];
}

export interface ReplayResult {
  datasetId: string;
  wellResults: WellReplayResult[];
  totalSnaps: number;
}

// POST /api/closedloop/optimize response shape
export interface OptimizationResult {
  runId: string;
  status: string;
  bestCandidate: CandidateRecord | null;
}

// POST /api/closedloop/candidates/{id}/promote response shape
export interface PromotionResult {
  ok: boolean;
  decision: PromotionDecision;
}

export interface PromotionDecision {
  allowed: boolean;
  reasons: string[];
  guardrails_passed: boolean;
}
