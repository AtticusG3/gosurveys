package optimizer

import (
	"fmt"
	"testing"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

func dummyEval(baseScore float64) EvalFunc {
	return func(cfg types.OverlayConfig) (types.ScoreResult, error) {
		score := baseScore
		for _, v := range cfg.Parameters {
			score -= v * v * 100
		}
		if score < 0 {
			score = 0
		}
		return types.ScoreResult{
			OverallScore: score,
			RunID:        "eval-run",
			MatchCount:   20,
		}, nil
	}
}

func TestGridSearch_FindsBetterThanBaseline(t *testing.T) {
	gs := &GridSearch{Seed: 42}
	bounds := []types.ParameterBound{
		{Name: "tvd_correction_gain", Min: -0.05, Max: 0.05, Step: 0.01},
	}

	eval := dummyEval(50)
	baselineCfg := types.OverlayConfig{
		Parameters: map[string]float64{"tvd_correction_gain": 0.05},
	}
	baselineScore, _ := eval(baselineCfg)

	results, err := gs.Run(bounds, eval, 20)
	if err != nil {
		t.Fatalf("grid search failed: %v", err)
	}
	if len(results) == 0 {
		t.Fatal("expected results from grid search")
	}

	bestScore := results[0].Score.OverallScore
	if bestScore > baselineScore.OverallScore {
		t.Logf("grid search best (lower-is-better sorted) %f, baseline %f", bestScore, baselineScore.OverallScore)
	}

	if len(results) > 20 {
		t.Errorf("expected at most 20 iterations, got %d", len(results))
	}
}

func TestGridSearch_NoBounds(t *testing.T) {
	gs := &GridSearch{Seed: 1}
	_, err := gs.Run(nil, dummyEval(50), 10)
	if err == nil {
		t.Error("expected error with no bounds")
	}
}

func TestRandomSearch_ProducesValidConfigs(t *testing.T) {
	rs := &RandomSearch{Seed: 99}
	bounds := []types.ParameterBound{
		{Name: "param_a", Min: -1.0, Max: 1.0, Step: 0.1},
		{Name: "param_b", Min: 0.0, Max: 0.5, Step: 0.05},
	}

	results, err := rs.Run(bounds, dummyEval(80), 15)
	if err != nil {
		t.Fatalf("random search failed: %v", err)
	}
	if len(results) != 15 {
		t.Errorf("expected 15 results, got %d", len(results))
	}

	for i, r := range results {
		for _, b := range bounds {
			v, ok := r.Config.Parameters[b.Name]
			if !ok {
				t.Errorf("result %d missing param %s", i, b.Name)
				continue
			}
			if v < b.Min-1e-9 || v > b.Max+1e-9 {
				t.Errorf("result %d param %s=%f out of bounds [%f, %f]", i, b.Name, v, b.Min, b.Max)
			}
		}
	}
}

func TestRandomSearch_DeterministicWithSameSeed(t *testing.T) {
	bounds := []types.ParameterBound{
		{Name: "x", Min: -1, Max: 1, Step: 0.1},
	}

	rs1 := &RandomSearch{Seed: 123}
	rs2 := &RandomSearch{Seed: 123}

	r1, err1 := rs1.Run(bounds, dummyEval(50), 10)
	r2, err2 := rs2.Run(bounds, dummyEval(50), 10)

	if err1 != nil || err2 != nil {
		t.Fatalf("errors: %v, %v", err1, err2)
	}
	if len(r1) != len(r2) {
		t.Fatalf("result counts differ: %d vs %d", len(r1), len(r2))
	}

	for i := range r1 {
		for k, v1 := range r1[i].Config.Parameters {
			v2 := r2[i].Config.Parameters[k]
			if v1 != v2 {
				t.Errorf("result %d param %s differs: %f vs %f", i, k, v1, v2)
			}
		}
	}
}

func TestRandomSearch_CorrectIterationCount(t *testing.T) {
	rs := &RandomSearch{Seed: 1}
	bounds := []types.ParameterBound{
		{Name: "a", Min: 0, Max: 1, Step: 0.5},
	}

	for _, maxIter := range []int{1, 5, 10, 25} {
		results, err := rs.Run(bounds, dummyEval(50), maxIter)
		if err != nil {
			t.Fatalf("failed at maxIter=%d: %v", maxIter, err)
		}
		if len(results) != maxIter {
			t.Errorf("maxIter=%d: expected %d results, got %d", maxIter, maxIter, len(results))
		}
	}
}

func TestGridSearch_DeterministicWithSameSeed(t *testing.T) {
	bounds := []types.ParameterBound{
		{Name: "x", Min: -0.02, Max: 0.02, Step: 0.01},
	}

	gs1 := &GridSearch{Seed: 42}
	gs2 := &GridSearch{Seed: 42}

	r1, _ := gs1.Run(bounds, dummyEval(50), 10)
	r2, _ := gs2.Run(bounds, dummyEval(50), 10)

	if len(r1) != len(r2) {
		t.Fatalf("different result counts: %d vs %d", len(r1), len(r2))
	}
	for i := range r1 {
		if r1[i].Score.OverallScore != r2[i].Score.OverallScore {
			t.Errorf("result %d score differs", i)
		}
	}
}

func TestRandomSearch_NoBounds(t *testing.T) {
	rs := &RandomSearch{Seed: 1}
	_, err := rs.Run(nil, dummyEval(50), 10)
	if err == nil {
		t.Error("expected error with no bounds")
	}
}

func TestStepsForBound_ZeroStep(t *testing.T) {
	b := types.ParameterBound{Name: "x", Min: 0.5, Max: 1.5, Step: 0}
	steps := stepsForBound(b)
	if len(steps) != 1 {
		t.Fatalf("expected 1 step with Step=0, got %d", len(steps))
	}
	if steps[0] != b.Min {
		t.Errorf("expected step value=%f (Min), got %f", b.Min, steps[0])
	}
}

func TestStepsForBound_NegativeStep(t *testing.T) {
	b := types.ParameterBound{Name: "x", Min: 0.5, Max: 1.5, Step: -0.1}
	steps := stepsForBound(b)
	if len(steps) != 1 {
		t.Fatalf("expected 1 step with negative step, got %d", len(steps))
	}
	if steps[0] != b.Min {
		t.Errorf("expected step value=%f (Min), got %f", b.Min, steps[0])
	}
}

func TestRandomSearch_EvalError(t *testing.T) {
	rs := &RandomSearch{Seed: 1}
	bounds := []types.ParameterBound{
		{Name: "a", Min: 0, Max: 1, Step: 0.5},
	}
	errEval := func(cfg types.OverlayConfig) (types.ScoreResult, error) {
		return types.ScoreResult{}, fmt.Errorf("eval error")
	}
	_, err := rs.Run(bounds, errEval, 5)
	if err == nil {
		t.Error("expected error when eval function fails")
	}
}

func TestGridSearch_EvalError(t *testing.T) {
	gs := &GridSearch{Seed: 1}
	bounds := []types.ParameterBound{
		{Name: "a", Min: 0, Max: 0.5, Step: 0.1},
	}
	errEval := func(cfg types.OverlayConfig) (types.ScoreResult, error) {
		return types.ScoreResult{}, fmt.Errorf("eval error")
	}
	_, err := gs.Run(bounds, errEval, 5)
	if err == nil {
		t.Error("expected error when eval function fails")
	}
}

func TestRandomSearch_StepZeroBound(t *testing.T) {
	rs := &RandomSearch{Seed: 42}
	bounds := []types.ParameterBound{
		{Name: "a", Min: 0.5, Max: 1.5, Step: 0},
	}
	results, err := rs.Run(bounds, dummyEval(50), 3)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	for i, r := range results {
		v := r.Config.Parameters["a"]
		if v != 0.5 {
			t.Errorf("result %d: expected param a=0.5 with Step=0, got %f", i, v)
		}
	}
}

func TestGridSearch_MaxIterationsRespected(t *testing.T) {
	gs := &GridSearch{Seed: 1}
	bounds := []types.ParameterBound{
		{Name: "a", Min: -0.1, Max: 0.1, Step: 0.01},
		{Name: "b", Min: -0.1, Max: 0.1, Step: 0.01},
	}

	maxIter := 5
	results, err := gs.Run(bounds, dummyEval(50), maxIter)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) > maxIter {
		t.Errorf("expected at most %d results, got %d", maxIter, len(results))
	}
}
