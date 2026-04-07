import { describe, it, expect, vi, beforeEach } from "vitest";
import type {
  CandidateRecord,
  ClosedLoopStatus,
  ComparisonReport,
  DatasetManifest,
  GuardrailCheck,
  PromotionStatus,
  ScoreMetrics,
  ScoreResult,
} from "../closedloop/types";

// ---------------------------------------------------------------------------
// Global stubs – the api module references window.setTimeout / clearTimeout
// and fetch, none of which exist in vitest's "node" environment.
// ---------------------------------------------------------------------------

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);
vi.stubGlobal("AbortController", AbortController);
vi.stubGlobal("window", {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>),
});

beforeEach(() => {
  mockFetch.mockReset();
});

// ---------------------------------------------------------------------------
// Helpers – reusable factory data
// ---------------------------------------------------------------------------

function makeScoreMetrics(overrides?: Partial<ScoreMetrics>): ScoreMetrics {
  return {
    meanPositionalErrorM: 1.2,
    meanTvdErrorM: 0.3,
    meanIncErrorDeg: 0.04,
    meanAziErrorDeg: 0.05,
    rmsPositionalErrorM: 1.5,
    maxPositionalErrorM: 4.8,
    medianPositionalErrorM: 1.0,
    p95PositionalErrorM: 3.2,
    ...overrides,
  };
}

function makeGuardrail(overrides?: Partial<GuardrailCheck>): GuardrailCheck {
  return {
    passed: true,
    failures: [],
    maxAllowedMeanErrorM: 5,
    maxAllowedP95ErrorM: 10,
    maxAllowedTailRiskM: 15,
    minRequiredMatchCount: 100,
    ...overrides,
  };
}

function makeScoreResult(overrides?: Partial<ScoreResult>): ScoreResult {
  return {
    runId: "run-1",
    datasetId: "ds-1",
    configId: "cfg-1",
    scoringVersion: "v1",
    overallScore: 0.87,
    metrics: makeScoreMetrics(),
    sliceMetrics: [],
    tailRisk: {
      worstDecileMeanErrorM: 3.1,
      worstDecileMaxErrorM: 5.2,
      p99PositionalErrorM: 4.9,
      exceedsThresholdCount: 2,
      exceedsThresholdPercent: 0.4,
    },
    guardrails: makeGuardrail(),
    matchCount: 500,
    computedAt: "2025-06-01T00:00:00Z",
    ...overrides,
  };
}

function makeCandidate(overrides?: Partial<CandidateRecord>): CandidateRecord {
  return {
    id: "cand-1",
    parentId: "parent-0",
    datasetId: "ds-1",
    datasetVersion: "v1",
    scoringVersion: "v1",
    overlayConfig: {
      id: "oc-1",
      version: "v1",
      description: "test overlay",
      parameters: { alpha: 0.5 },
      createdAt: "2025-06-01T00:00:00Z",
    },
    residualModelRef: "rm-1",
    score: makeScoreResult(),
    runtimeMs: 320,
    status: "evaluated",
    createdAt: "2025-06-01T00:00:00Z",
    notes: "",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. API client tests
// ---------------------------------------------------------------------------

describe("closedloop API client", () => {
  // Dynamic import so the stubbed globals are in place before module loads
  async function api() {
    return import("../closedloop/api");
  }

  const BRIDGE = "http://localhost:9090";

  it("fetchClosedLoopStatus returns typed response", async () => {
    const payload: ClosedLoopStatus = {
      datasetCount: 3,
      candidateCount: 7,
      activeCandidate: null,
      baselineScore: null,
      scoringVersion: "v2",
    };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => payload,
    });

    const { fetchClosedLoopStatus } = await api();
    const result = await fetchClosedLoopStatus(BRIDGE);

    expect(result).toEqual(payload);
    expect(mockFetch).toHaveBeenCalledOnce();
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BRIDGE}/api/closedloop/status`);
  });

  it("generateSyntheticDataset calls correct endpoint", async () => {
    const payload: DatasetManifest = {
      id: "ds-syn-1",
      name: "Synthetic-1",
      description: "auto-generated",
      wellCount: 10,
      rowCount: 500,
      createdAt: "2025-06-01T00:00:00Z",
      version: "v1",
      qualityStats: { totalRows: 500, validRows: 480, excludedRows: 20, nullSentinel: 0 },
    };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => payload,
    });

    const { generateSyntheticDataset } = await api();
    const result = await generateSyntheticDataset(BRIDGE);

    expect(result).toEqual(payload);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BRIDGE}/api/closedloop/datasets/synthetic`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({});
  });

  it("runEvaluation sends correct body", async () => {
    const scorePayload = makeScoreResult();
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => scorePayload,
    });

    const { runEvaluation } = await api();
    const result = await runEvaluation(BRIDGE, "ds-42");

    expect(result).toEqual(scorePayload);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BRIDGE}/api/closedloop/evaluate`);
    const body = JSON.parse(init.body as string);
    expect(body.datasetId).toBe("ds-42");
  });

  it("runEvaluation forwards overlay config when provided", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => makeScoreResult(),
    });

    const overlay = {
      id: "oc-99",
      version: "v2",
      description: "custom",
      parameters: { beta: 1.5 },
      createdAt: "2025-06-01T00:00:00Z",
    };

    const { runEvaluation } = await api();
    await runEvaluation(BRIDGE, "ds-42", overlay);

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.overlayConfig).toEqual(overlay);
  });

  it("runEvaluation sends linear residual options when requested", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => makeScoreResult(),
    });

    const { runEvaluation } = await api();
    await runEvaluation(BRIDGE, "ds-42", undefined, {
      residualMode: "linear",
      residualGain: 0.25,
    });

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.datasetId).toBe("ds-42");
    expect(body.residualMode).toBe("linear");
    expect(body.residualGain).toBe(0.25);
  });

  it("listCandidates returns array", async () => {
    const payload = [makeCandidate(), makeCandidate({ id: "cand-2" })];
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => payload,
    });

    const { listCandidates } = await api();
    const result = await listCandidates(BRIDGE);

    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe("cand-1");
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BRIDGE}/api/closedloop/candidates`);
  });

  it("promoteCandidate sends status correctly", async () => {
    const payload = {
      ok: true,
      decision: { allowed: true, reasons: [], guardrails_passed: true },
    };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => payload,
    });

    const { promoteCandidate } = await api();
    const result = await promoteCandidate(BRIDGE, "cand-77", "approved");

    expect(result).toEqual(payload);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BRIDGE}/api/closedloop/candidates/cand-77/promote`);
    const body = JSON.parse(init.body as string);
    expect(body.status).toBe("approved");
    expect(body.enforceGuardrails).toBe(true);
  });

  it("promoteCandidate forwards enforceGuardrails override", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        decision: { allowed: true, reasons: [], guardrails_passed: true },
      }),
    });

    const { promoteCandidate } = await api();
    await promoteCandidate(BRIDGE, "cand-77", "approved", false);

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.status).toBe("approved");
    expect(body.enforceGuardrails).toBe(false);
  });

  it("promoteCandidate returns ok false on 422 without throwing", async () => {
    const blocked = {
      ok: false,
      decision: {
        allowed: false,
        reasons: ["guardrails did not pass"],
        guardrails_passed: false,
      },
      error: "promotion_guard_failed",
    };
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: async () => blocked,
    });

    const { promoteCandidate } = await api();
    const result = await promoteCandidate(BRIDGE, "cand-77", "approved");

    expect(result.ok).toBe(false);
    expect(result.decision.allowed).toBe(false);
    expect(result.decision.reasons.length).toBeGreaterThan(0);
  });

  it("compareCandidate returns ComparisonReport", async () => {
    const report: ComparisonReport = {
      baselineScore: makeScoreResult({ runId: "base-run" }),
      candidateScore: makeScoreResult({ runId: "cand-run", overallScore: 0.92 }),
      candidateId: "cand-55",
      scoreDelta: -0.05,
      metricDeltas: makeScoreMetrics({
        meanPositionalErrorM: -0.2,
        rmsPositionalErrorM: -0.15,
      }),
      sliceComparisons: [
        { sliceName: "vertical", baselineMeanErr: 1.5, candidateMeanErr: 1.2, improvement: 20 },
      ],
      guardrailsPassed: true,
      recommendation: "promote",
    };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => report,
    });

    const { compareCandidate } = await api();
    const result = await compareCandidate(BRIDGE, "cand-55");

    expect(result.candidateId).toBe("cand-55");
    expect(result.scoreDelta).toBe(-0.05);
    expect(result.guardrailsPassed).toBe(true);
    expect(result.recommendation).toBe("promote");
    expect(result.sliceComparisons).toHaveLength(1);

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.candidateId).toBe("cand-55");
  });

  it("throws on non-ok HTTP response", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 500 });

    const { fetchClosedLoopStatus } = await api();
    await expect(fetchClosedLoopStatus(BRIDGE)).rejects.toThrow("closedloop_http_500");
  });

  it("listDatasets returns array", async () => {
    const payload: DatasetManifest[] = [
      {
        id: "ds-1",
        name: "Well A",
        description: "test",
        wellCount: 2,
        rowCount: 100,
        createdAt: "2025-01-01T00:00:00Z",
        version: "v1",
        qualityStats: { totalRows: 100, validRows: 95, excludedRows: 5, nullSentinel: 0 },
      },
    ];
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => payload });

    const { listDatasets } = await api();
    const result = await listDatasets(BRIDGE);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("ds-1");
    expect(mockFetch.mock.calls[0][0]).toBe(`${BRIDGE}/api/closedloop/datasets`);
  });

  it("runReplay calls correct endpoint with datasetId", async () => {
    const payload = { datasetId: "ds-1", wellResults: [], totalSnaps: 0 };
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => payload });

    const { runReplay } = await api();
    const result = await runReplay(BRIDGE, "ds-1");
    expect(result.datasetId).toBe("ds-1");
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BRIDGE}/api/closedloop/replay`);
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string);
    expect(body.datasetId).toBe("ds-1");
  });

  it("runReplay forwards optional overlayConfigId", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ datasetId: "ds-1", wellResults: [], totalSnaps: 0 }),
    });

    const { runReplay } = await api();
    await runReplay(BRIDGE, "ds-1", "overlay-99");
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.overlayConfigId).toBe("overlay-99");
  });

  it("runOptimization sends strategy and maxIterations", async () => {
    const payload = {
      runId: "run-1",
      status: "completed",
      bestCandidate: makeCandidate(),
    };
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => payload });

    const { runOptimization } = await api();
    const result = await runOptimization(BRIDGE, "ds-5", "random", 50);
    expect(result.runId).toBe("run-1");
    expect(result.status).toBe("completed");
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BRIDGE}/api/closedloop/optimize`);
    const body = JSON.parse(init.body as string);
    expect(body.datasetId).toBe("ds-5");
    expect(body.strategy).toBe("random");
    expect(body.maxIterations).toBe(50);
  });

  it("runOptimization with grid strategy", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ runId: "run-2", status: "completed", bestCandidate: null }),
    });

    const { runOptimization } = await api();
    const result = await runOptimization(BRIDGE, "ds-3", "grid", 10);
    expect(result.status).toBe("completed");
    expect(result.bestCandidate).toBeNull();
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.strategy).toBe("grid");
  });

  it("throws on non-ok POST response", async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 400 });

    const { generateSyntheticDataset } = await api();
    await expect(generateSyntheticDataset(BRIDGE)).rejects.toThrow("closedloop_http_400");
  });
});

// ---------------------------------------------------------------------------
// 2. Type validation tests
// ---------------------------------------------------------------------------

describe("closedloop type validation", () => {
  it("default PromotionStatus values are valid", () => {
    const valid: PromotionStatus[] = [
      "draft",
      "evaluated",
      "approved",
      "active",
      "rejected",
      "archived",
    ];
    valid.forEach((s) => {
      const candidate = makeCandidate({ status: s });
      expect(candidate.status).toBe(s);
    });
  });

  it("ScoreMetrics fields exist on interface", () => {
    const m = makeScoreMetrics();
    const expected: (keyof ScoreMetrics)[] = [
      "meanPositionalErrorM",
      "meanTvdErrorM",
      "meanIncErrorDeg",
      "meanAziErrorDeg",
      "rmsPositionalErrorM",
      "maxPositionalErrorM",
      "medianPositionalErrorM",
      "p95PositionalErrorM",
    ];
    expected.forEach((key) => {
      expect(m).toHaveProperty(key);
      expect(typeof m[key]).toBe("number");
    });
  });

  it("GuardrailCheck has all required fields", () => {
    const g = makeGuardrail();
    expect(typeof g.passed).toBe("boolean");
    expect(Array.isArray(g.failures)).toBe(true);
    expect(typeof g.maxAllowedMeanErrorM).toBe("number");
    expect(typeof g.maxAllowedP95ErrorM).toBe("number");
    expect(typeof g.maxAllowedTailRiskM).toBe("number");
    expect(typeof g.minRequiredMatchCount).toBe("number");
  });

  it("CandidateRecord contains nested OverlayConfig and ScoreResult", () => {
    const c = makeCandidate();
    expect(c.overlayConfig).toBeDefined();
    expect(c.overlayConfig.parameters).toBeDefined();
    expect(c.score).toBeDefined();
    expect(c.score.metrics).toBeDefined();
    expect(c.score.guardrails).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// 3. Data helper tests (fmtN / status badge / guardrail classification)
// ---------------------------------------------------------------------------

describe("closedloop data helpers", () => {
  // Re-implement the pure helpers from ClosedLoopPage.tsx so we can test
  // their logic without importing a React component in a "node" env.

  function fmtN(v: number | null | undefined, digits = 2): string {
    if (v === null || v === undefined || !Number.isFinite(v)) return "-";
    return v.toFixed(digits);
  }

  const STATUS_COLORS: Record<PromotionStatus, string> = {
    draft: "#8899b5",
    evaluated: "#6b9bd1",
    approved: "#6bcc8a",
    active: "#6bcc8a",
    rejected: "#e87272",
    archived: "#8899b5",
  };

  function statusBadgeColor(status: PromotionStatus): string {
    return STATUS_COLORS[status] ?? "#8899b5";
  }

  function guardrailClassification(check: GuardrailCheck): "pass" | "fail" {
    return check.passed ? "pass" : "fail";
  }

  describe("fmtN number formatting", () => {
    it("formats a normal number to 2 decimal places by default", () => {
      expect(fmtN(1.23456)).toBe("1.23");
    });

    it("formats with custom digits", () => {
      expect(fmtN(3.14159265, 4)).toBe("3.1416");
    });

    it("returns dash for null", () => {
      expect(fmtN(null)).toBe("-");
    });

    it("returns dash for undefined", () => {
      expect(fmtN(undefined)).toBe("-");
    });

    it("returns dash for NaN", () => {
      expect(fmtN(NaN)).toBe("-");
    });

    it("returns dash for Infinity", () => {
      expect(fmtN(Infinity)).toBe("-");
    });

    it("formats zero correctly", () => {
      expect(fmtN(0, 4)).toBe("0.0000");
    });

    it("formats negative numbers correctly", () => {
      expect(fmtN(-0.123, 3)).toBe("-0.123");
    });
  });

  describe("status badge logic", () => {
    it("returns blue for draft", () => {
      expect(statusBadgeColor("draft")).toBe("#8899b5");
    });

    it("returns blue for evaluated", () => {
      expect(statusBadgeColor("evaluated")).toBe("#6b9bd1");
    });

    it("returns green for approved", () => {
      expect(statusBadgeColor("approved")).toBe("#6bcc8a");
    });

    it("returns green for active", () => {
      expect(statusBadgeColor("active")).toBe("#6bcc8a");
    });

    it("returns red for rejected", () => {
      expect(statusBadgeColor("rejected")).toBe("#e87272");
    });

    it("returns grey for archived", () => {
      expect(statusBadgeColor("archived")).toBe("#8899b5");
    });
  });

  describe("guardrail pass/fail classification", () => {
    it("classifies a passing guardrail", () => {
      expect(guardrailClassification(makeGuardrail({ passed: true }))).toBe("pass");
    });

    it("classifies a failing guardrail", () => {
      expect(
        guardrailClassification(
          makeGuardrail({
            passed: false,
            failures: ["mean error too high", "p95 exceeded"],
          }),
        ),
      ).toBe("fail");
    });

    it("failing guardrail has non-empty failures array", () => {
      const check = makeGuardrail({
        passed: false,
        failures: ["threshold breached"],
      });
      expect(check.failures.length).toBeGreaterThan(0);
    });

    it("passing guardrail has empty failures array", () => {
      const check = makeGuardrail({ passed: true, failures: [] });
      expect(check.failures).toHaveLength(0);
    });
  });
});
