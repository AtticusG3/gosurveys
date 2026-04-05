package optimizer

import (
	"fmt"
	"math/rand"
	"sort"
	"time"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

// EvalFunc evaluates an overlay configuration and returns its score.
type EvalFunc func(types.OverlayConfig) (types.ScoreResult, error)

// Result pairs a configuration with its score for ranking.
type Result struct {
	Config types.OverlayConfig
	Score  types.ScoreResult
}

// Strategy defines a parameter search algorithm.
type Strategy interface {
	Run(bounds []types.ParameterBound, eval EvalFunc, maxIterations int) ([]Result, error)
}

// GridSearch performs coordinate-descent style grid search: optimise one
// parameter at a time while holding others at their current best value.
type GridSearch struct {
	Seed int64
}

// Run executes the grid search. It cycles through parameters, evaluating
// each at every step within its bounds while fixing the others.
func (g *GridSearch) Run(bounds []types.ParameterBound, eval EvalFunc, maxIterations int) ([]Result, error) {
	if len(bounds) == 0 {
		return nil, fmt.Errorf("optimizer: no parameter bounds provided")
	}

	rng := rand.New(rand.NewSource(g.Seed))

	current := make(map[string]float64, len(bounds))
	for _, b := range bounds {
		current[b.Name] = b.Min + (b.Max-b.Min)/2
	}

	var results []Result
	iterations := 0

	paramOrder := make([]int, len(bounds))
	for i := range paramOrder {
		paramOrder[i] = i
	}
	rng.Shuffle(len(paramOrder), func(i, j int) {
		paramOrder[i], paramOrder[j] = paramOrder[j], paramOrder[i]
	})

	var bestResult *Result

	for iterations < maxIterations {
		for _, pi := range paramOrder {
			if iterations >= maxIterations {
				break
			}
			b := bounds[pi]
			steps := stepsForBound(b)

			for _, v := range steps {
				if iterations >= maxIterations {
					break
				}

				cfg := makeConfig(current, b.Name, v, iterations)
				score, err := eval(cfg)
				if err != nil {
					return results, fmt.Errorf("optimizer: eval failed at iteration %d: %w", iterations, err)
				}

				r := Result{Config: cfg, Score: score}
				results = append(results, r)
				iterations++

				if bestResult == nil || score.OverallScore < bestResult.Score.OverallScore {
					bestResult = &r
					current[b.Name] = v
				}
			}
		}
	}

	sortResults(results)
	return results, nil
}

// RandomSearch generates random configurations within bounds.
type RandomSearch struct {
	Seed int64
}

// Run executes the random search up to maxIterations.
func (rs *RandomSearch) Run(bounds []types.ParameterBound, eval EvalFunc, maxIterations int) ([]Result, error) {
	if len(bounds) == 0 {
		return nil, fmt.Errorf("optimizer: no parameter bounds provided")
	}

	rng := rand.New(rand.NewSource(rs.Seed))

	var results []Result
	for i := 0; i < maxIterations; i++ {
		params := make(map[string]float64, len(bounds))
		for _, b := range bounds {
			steps := stepsForBound(b)
			if len(steps) > 0 {
				params[b.Name] = steps[rng.Intn(len(steps))]
			} else {
				params[b.Name] = b.Min
			}
		}

		cfg := types.OverlayConfig{
			Parameters:  params,
			ID:          fmt.Sprintf("random-%d", i),
			Version:     "1",
			Description: fmt.Sprintf("random search iteration %d", i),
			CreatedAt:   time.Now(),
		}

		score, err := eval(cfg)
		if err != nil {
			return results, fmt.Errorf("optimizer: eval failed at iteration %d: %w", i, err)
		}

		results = append(results, Result{Config: cfg, Score: score})
	}

	sortResults(results)
	return results, nil
}

func stepsForBound(b types.ParameterBound) []float64 {
	if b.Step <= 0 {
		return []float64{b.Min}
	}
	var vals []float64
	for v := b.Min; v <= b.Max+b.Step*0.01; v += b.Step {
		if v > b.Max {
			v = b.Max
		}
		vals = append(vals, v)
		if v >= b.Max {
			break
		}
	}
	return vals
}

func makeConfig(current map[string]float64, overrideName string, overrideVal float64, iteration int) types.OverlayConfig {
	params := make(map[string]float64, len(current))
	for k, v := range current {
		params[k] = v
	}
	params[overrideName] = overrideVal
	return types.OverlayConfig{
		Parameters:  params,
		ID:          fmt.Sprintf("grid-%d", iteration),
		Version:     "1",
		Description: fmt.Sprintf("grid search iteration %d, varying %s=%.4f", iteration, overrideName, overrideVal),
		CreatedAt:   time.Now(),
	}
}

func sortResults(results []Result) {
	sort.Slice(results, func(i, j int) bool {
		return results[i].Score.OverallScore < results[j].Score.OverallScore
	})
}
