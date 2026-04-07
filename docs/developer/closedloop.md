# Closed-Loop Projection Optimisation

Closed-loop optimisation of projection logic using historical ground truth.

## 1. Architecture Overview

Three-tier stack:

| Tier | Technology | Location |
|------|-----------|----------|
| Backend | Go packages | `closedloop/` |
| HTTP Bridge | Go HTTP handlers | `apps/wellbore-survey-tauri/bridge-go/cmd/bridge/closedloop.go` |
| UI | React page | `apps/wellbore-survey-tauri/src/closedloop/ClosedLoopPage.tsx` |

### Packages (`closedloop/`)

| Package | Role |
|---------|------|
| `types` | Shared type definitions (`DatasetManifest`, `OverlayConfig`, `ScoreResult`, `CandidateRecord`, etc.) and `DefaultParameterBounds()` / `DefaultGuardrails()` |
| `adapter` | Thin wrapper over the `survey` engine. Calls `ProjectTangent`, `ProjectDeadReckoning`, `MinCurv`, `RecalcChain`. Applies overlay corrections via `ApplyOverlay()` |
| `replay` | Historical well replay harness. Walks each well chronologically, projects at each drilling-ahead step, applies optional overlay. Deterministic |
| `truth` | Truth resolution. Matches projection snapshots to later real survey stations (future-only, within MD tolerance). Supports exact, nearest, and interpolated matches |
| `scoring` | Scoring engine. Computes per-match errors, aggregate metrics, MD-range slices, tail risk, guardrail checks, and composite score |
| `optimizer` | Bounded parameter search. Implements `GridSearch` (coordinate-descent) and `RandomSearch` strategies via `Strategy` interface |
| `candidates` | Thread-safe in-memory candidate registry. CRUD + status transitions with validated state machine |
| `promotion` | State machine for candidate lifecycle. `CanPromote()` validates transitions; `EvaluateForPromotion(candidate)` uses `candidate.Score.Guardrails`, match count, and strict score improvement over `BaselineScore` when present (higher overall score is better) |
| `residuals` | Optional additive correction layer. `Model` interface with `LinearResidualModel` and `NullModel` implementations. Versioned independently from overlay configs |
| `reports` | Comparison reports. Generates baseline-vs-candidate metric deltas, slice comparisons, and promotion recommendation |

## 2. Data Flow

```
1. Register dataset      POST /api/closedloop/datasets
                          (wells with survey stations + drilling rows)

2. Replay                replay.Harness.Run()
                          Walk each well chronologically, project at each
                          drilling-ahead step using adapter.ProjectTangent().
                          Optional: apply overlay via adapter.ApplyOverlay().

3. Resolve truth         truth.Resolver.Resolve()
                          Match each projection to a later real survey
                          within MD tolerance. Future-only constraint.

4. Score                 scoring.Score()
                          Compute error metrics, slices, tail risk,
                          guardrails, composite score.

5. Optimize              optimizer.Strategy.Run()
                          Search bounded parameter space (grid or random).
                          Each iteration: build OverlayConfig -> replay ->
                          truth -> score.

6. Evaluate candidate    Register best result in candidates.Registry.
                          Replay with overlay applied, score, compare
                          to baseline via reports.GenerateComparison().

7. Promote               Explicit approve/reject workflow via
                          promotion.EvaluateForPromotion() +
                          candidates.Registry.UpdateStatus().
```

## 3. Scoring Contract

**Scoring version:** `v1.0` (`scoring.Version`)

### Metrics

| Metric | Description |
|--------|-------------|
| Positional error (3D) | `sqrt(dTVD² + dNS² + dEW²)` per match |
| TVD error | `abs(projected - truth)` in metres |
| Inc error | `abs(projected - truth)` in degrees |
| Azi error | `abs(projected - truth)` in degrees |

### Aggregates

Mean, RMS, max, median, P95 (positional). Mean (TVD, inc, azi).

### Slices by MD range

| Slice | Range |
|-------|-------|
| `0-500m` | 0 <= MD < 500 |
| `500-1000m` | 500 <= MD < 1000 |
| `1000-2000m` | 1000 <= MD < 2000 |
| `2000m+` | MD >= 2000 |

### Tail risk

- Worst decile mean error
- Worst decile max error
- P99 positional error
- Count and percentage exceeding 15 m threshold

### Overall score

```
score = 100 - (weighted_error / 20m) * 100     clamped to [0, 100]
weighted_error = 0.4 * mean + 0.3 * P95 + 0.3 * worst_decile_mean
```

### Guardrails (`DefaultGuardrails()`)

| Guardrail | Threshold |
|-----------|-----------|
| Mean positional error | < 5 m |
| P95 positional error | < 15 m |
| Worst decile mean (tail risk) | < 25 m |
| Minimum match count | >= 10 |

## 4. Candidate Lifecycle

```
draft ──> evaluated ──> approved ──> active ──> archived
  │           │            │
  └──> rejected <──────────┘
          │
          └──> archived
```

Valid transitions (from `candidates.validTransitions`):

| From | To |
|------|----|
| `draft` | `evaluated`, `rejected` |
| `evaluated` | `approved`, `rejected` |
| `approved` | `active`, `rejected`, `archived` |
| `active` | `archived` |
| `rejected` | `archived` |
| `archived` | _(terminal)_ |

Guardrail checks are required for promotion to `approved` or `active`. `EvaluateForPromotion(candidate)` reads scoring output from `candidate.Score.Guardrails`, enforces minimum match count, and requires **strict** improvement over `candidate.BaselineScore.OverallScore` when a baseline is attached (ties are rejected). The bridge refuses the status update with **422** when those checks fail for `approved` / `active`; `rejected` / `archived` transitions are not gated this way.

## 5. How to Add New Tunable Parameters

1. Add the parameter to `DefaultParameterBounds()` in `closedloop/types/types.go` — define name, min, max, step.
2. Implement the correction in `adapter.ApplyOverlay()` in `closedloop/adapter/adapter.go`.
3. Existing scoring and optimisation pipelines pick it up automatically — no changes needed elsewhere.

## 6. How to Add/Replace Residual Models

1. Implement the `Model` interface in `closedloop/residuals`:
   ```go
   type Model interface {
       Train(matches []types.TruthMatch) error
       Predict(snap types.ProjectionSnapshot) types.ResidualCorrection
       ID() string
       Enabled() bool
   }
   ```
2. Wire into evaluation: `POST /api/closedloop/evaluate` accepts optional `residualMode: "linear"` and `residualGain` (0--1]. The bridge trains `LinearResidualModel` on truth matches, applies `CorrectedMatches`, then scores (offline only; does not change core `survey` math).
3. Versioned independently from overlay configs (`configId` gains a `|residual=linear` suffix when used).

## 7. Operational Warnings

- **Future data leakage:** The replay harness enforces chronological playback; the truth resolver only uses survey data that comes _after_ projections (`tr.timestampMs > snap.TimestampMs`).
- **Overfitting:** Small datasets can lead to overfitted correction parameters. Use guardrails and validate on held-out wells.
- **Offline only:** The optimisation subsystem does not affect live projection functions. It is a separate offline analysis pipeline.
- **Explicit promotion:** Candidates must be explicitly promoted to `active` status through the gated workflow.
- **Additive overlay:** The overlay sits outside the core survey engine (`adapter.ApplyOverlay` is separate from `survey.ProjectDeadReckoning`).

## 8. Running Locally

1. Start RPC server, bridge, and Vite dev server (see main README).
2. Navigate to the **"Projection Optimisation"** tab in the UI.
3. Click **"Generate Synthetic Dataset"** to create test data.
4. Run **baseline evaluation**, then **optimisation**.
5. Review and compare candidates. Approve or reject through the UI.

## 9. Bridge API Endpoints

All endpoints are registered in `closedloop.go` via `registerClosedLoopHandlers()`.

| Method | Path | Request Body | Response |
|--------|------|-------------|----------|
| `GET` | `/api/closedloop/status` | — | `{ datasetCount, candidateCount, activeCandidate, baselineScore, scoringVersion }` |
| `POST` | `/api/closedloop/datasets` | `{ manifest: DatasetManifest, wells: WellRecord[] }` | `{ id, accepted }` |
| `GET` | `/api/closedloop/datasets` | — | `DatasetManifest[]` |
| `POST` | `/api/closedloop/datasets/synthetic` | `{}` | `DatasetManifest` |
| `POST` | `/api/closedloop/replay` | `{ datasetId, overlayConfigId? }` | `ReplayResult` |
| `POST` | `/api/closedloop/evaluate` | `{ datasetId, overlayConfig?, residualMode?, residualGain? }` | `ScoreResult` |
| `POST` | `/api/closedloop/optimize` | `{ datasetId, strategy, maxIterations }` | `{ runId, status, bestCandidate }` |
| `GET` | `/api/closedloop/candidates` | — | `CandidateRecord[]` |
| `POST` | `/api/closedloop/candidates/{id}/promote` | `{ status }` | `200`: `{ ok: true, decision }`. `422`: `{ ok: false, decision, error }` when promoting to `approved` / `active` but guardrails or baseline improvement fail (no status change). |
| `POST` | `/api/closedloop/compare` | `{ candidateId }` | `ComparisonReport` |

## 10. Test Coverage

**Go:** 85+ tests across 9 packages.

| Package | Tests |
|---------|------:|
| `adapter` | 9 |
| `replay` | 8 |
| `truth` | 7 |
| `scoring` | 9 |
| `optimizer` | 8 |
| `candidates` | 12 |
| `promotion` | 8 |
| `residuals` | 12 |
| `reports` | 10 |

**TypeScript:** Tests for API client, type validation, data helpers in `apps/wellbore-survey-tauri/src/__tests__/closedloop.test.ts`.

**Run:**
```sh
go test ./closedloop/...
cd apps/wellbore-survey-tauri && npm test
```
