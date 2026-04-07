// Package truth resolves projection snapshots against later real survey
// stations, producing TruthMatch records that pair predicted positions with
// observed ground truth for scoring.
package truth

import (
	"math"
	"sort"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

// ResolverConfig controls truth matching behaviour.
type ResolverConfig struct {
	MDToleranceM float64 // maximum MD difference for a match (default 5 m)
}

// DefaultResolverConfig returns the default resolver settings.
func DefaultResolverConfig() ResolverConfig {
	return ResolverConfig{MDToleranceM: 5.0}
}

// Resolver matches projection snapshots to ground truth survey stations.
type Resolver struct {
	config ResolverConfig
}

// NewResolver creates a resolver with the given configuration.
func NewResolver(cfg ResolverConfig) *Resolver {
	return &Resolver{config: cfg}
}

// Resolve matches each projection snapshot against future survey stations in
// the well record. Only rows with IsSurvey=true and QualityFlag="ok" are
// considered as truth. The method is deterministic.
func (r *Resolver) Resolve(snapshots []types.ProjectionSnapshot, well types.WellRecord) []types.TruthMatch {
	truthRows := r.extractTruthRows(well)
	if len(truthRows) == 0 {
		return nil
	}

	var matches []types.TruthMatch

	for _, snap := range snapshots {
		if m, ok := r.matchOne(snap, truthRows); ok {
			matches = append(matches, m)
		}
	}

	return matches
}

// truthRow is a validated survey station from the well record.
type truthRow struct {
	timestampMs int64
	md          float64
	incDeg      float64
	aziDeg      float64
	tvd         float64
	ns          float64
	ew          float64
}

func (r *Resolver) extractTruthRows(well types.WellRecord) []truthRow {
	var rows []truthRow
	for _, row := range well.Rows {
		if !row.IsSurvey {
			continue
		}
		if row.QualityFlag == "excluded" || row.QualityFlag == "suspect" {
			continue
		}
		rows = append(rows, truthRow{
			timestampMs: row.TimestampMs,
			md:          row.MD,
			incDeg:      row.Inc,
			aziDeg:      row.Azi,
			tvd:         row.TVD,
			ns:          row.NS,
			ew:          row.EW,
		})
	}
	sort.Slice(rows, func(i, j int) bool {
		return rows[i].timestampMs < rows[j].timestampMs
	})
	return rows
}

func (r *Resolver) matchOne(snap types.ProjectionSnapshot, truthRows []truthRow) (types.TruthMatch, bool) {
	tol := r.config.MDToleranceM
	if tol <= 0 {
		tol = 5.0
	}

	candidates := r.findFutureTruthNearMD(snap, truthRows, tol)
	if len(candidates) == 0 {
		return types.TruthMatch{}, false
	}

	if len(candidates) == 1 {
		c := candidates[0]
		quality := "nearest"
		if math.Abs(c.md-snap.ProjectedMD) < 0.01 {
			quality = "exact"
		}
		return types.TruthMatch{
			Projection:   snap,
			TruthMD:      c.md,
			TruthTVD:     c.tvd,
			TruthNS:      c.ns,
			TruthEW:      c.ew,
			TruthIncDeg:  c.incDeg,
			TruthAziDeg:  c.aziDeg,
			MatchQuality: quality,
			MDDelta:      c.md - snap.ProjectedMD,
		}, true
	}

	exact, interp := r.bestMatch(snap, candidates)
	if exact != nil {
		return *exact, true
	}
	if interp != nil {
		return *interp, true
	}

	best := candidates[0]
	for _, c := range candidates[1:] {
		if math.Abs(c.md-snap.ProjectedMD) < math.Abs(best.md-snap.ProjectedMD) {
			best = c
		}
	}
	return types.TruthMatch{
		Projection:   snap,
		TruthMD:      best.md,
		TruthTVD:     best.tvd,
		TruthNS:      best.ns,
		TruthEW:      best.ew,
		TruthIncDeg:  best.incDeg,
		TruthAziDeg:  best.aziDeg,
		MatchQuality: "nearest",
		MDDelta:      best.md - snap.ProjectedMD,
	}, true
}

func (r *Resolver) findFutureTruthNearMD(snap types.ProjectionSnapshot, truthRows []truthRow, tol float64) []truthRow {
	var out []truthRow
	for _, tr := range truthRows {
		if tr.timestampMs <= snap.TimestampMs {
			continue
		}
		if math.Abs(tr.md-snap.ProjectedMD) <= tol {
			out = append(out, tr)
		}
	}
	return out
}

func (r *Resolver) bestMatch(snap types.ProjectionSnapshot, candidates []truthRow) (*types.TruthMatch, *types.TruthMatch) {
	for _, c := range candidates {
		if math.Abs(c.md-snap.ProjectedMD) < 0.01 {
			m := types.TruthMatch{
				Projection:   snap,
				TruthMD:      c.md,
				TruthTVD:     c.tvd,
				TruthNS:      c.ns,
				TruthEW:      c.ew,
				TruthIncDeg:  c.incDeg,
				TruthAziDeg:  c.aziDeg,
				MatchQuality: "exact",
				MDDelta:      c.md - snap.ProjectedMD,
			}
			return &m, nil
		}
	}

	sort.Slice(candidates, func(i, j int) bool {
		return candidates[i].md < candidates[j].md
	})

	targetMD := snap.ProjectedMD
	for i := 0; i < len(candidates)-1; i++ {
		lo := candidates[i]
		hi := candidates[i+1]
		if lo.md <= targetMD && hi.md >= targetMD {
			frac := 0.0
			denom := hi.md - lo.md
			if denom > 1e-12 {
				frac = (targetMD - lo.md) / denom
			}
			m := types.TruthMatch{
				Projection:   snap,
				TruthMD:      targetMD,
				TruthTVD:     lo.tvd + frac*(hi.tvd-lo.tvd),
				TruthNS:      lo.ns + frac*(hi.ns-lo.ns),
				TruthEW:      lo.ew + frac*(hi.ew-lo.ew),
				TruthIncDeg:  lo.incDeg + frac*(hi.incDeg-lo.incDeg),
				TruthAziDeg:  lo.aziDeg + frac*(hi.aziDeg-lo.aziDeg),
				MatchQuality: "interpolated",
				MDDelta:      0,
			}
			return nil, &m
		}
	}

	return nil, nil
}
