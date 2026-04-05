package candidates

import (
	"fmt"
	"sort"
	"sync"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

// Registry is a thread-safe in-memory store for candidate records.
type Registry struct {
	mu         sync.RWMutex
	candidates map[string]types.CandidateRecord
}

// NewRegistry creates an empty candidate registry.
func NewRegistry() *Registry {
	return &Registry{
		candidates: make(map[string]types.CandidateRecord),
	}
}

// Register adds a new candidate. Returns an error if the ID already exists.
func (r *Registry) Register(c types.CandidateRecord) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	if _, exists := r.candidates[c.ID]; exists {
		return fmt.Errorf("candidates: record with ID %q already exists", c.ID)
	}
	r.candidates[c.ID] = c
	return nil
}

// Get retrieves a candidate by ID.
func (r *Registry) Get(id string) (types.CandidateRecord, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	c, ok := r.candidates[id]
	return c, ok
}

// List returns all candidates ordered by creation time (oldest first).
func (r *Registry) List() []types.CandidateRecord {
	r.mu.RLock()
	defer r.mu.RUnlock()

	out := make([]types.CandidateRecord, 0, len(r.candidates))
	for _, c := range r.candidates {
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out
}

// ListByStatus returns candidates filtered by promotion status, ordered by creation time.
func (r *Registry) ListByStatus(status types.PromotionStatus) []types.CandidateRecord {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var out []types.CandidateRecord
	for _, c := range r.candidates {
		if c.Status == status {
			out = append(out, c)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out
}

// UpdateStatus transitions a candidate to a new status. It validates
// the transition using the promotion package's valid-transition rules
// embedded here to avoid a circular dependency.
func (r *Registry) UpdateStatus(id string, status types.PromotionStatus) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	c, ok := r.candidates[id]
	if !ok {
		return fmt.Errorf("candidates: no record with ID %q", id)
	}

	if !canTransition(c.Status, status) {
		return fmt.Errorf("candidates: invalid transition from %q to %q for %q", c.Status, status, id)
	}

	c.Status = status
	r.candidates[id] = c
	return nil
}

// GetActive returns the single candidate with StatusActive, if any.
func (r *Registry) GetActive() (types.CandidateRecord, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	for _, c := range r.candidates {
		if c.Status == types.StatusActive {
			return c, true
		}
	}
	return types.CandidateRecord{}, false
}

// Count returns the total number of registered candidates.
func (r *Registry) Count() int {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return len(r.candidates)
}

var validTransitions = map[types.PromotionStatus][]types.PromotionStatus{
	types.StatusDraft:     {types.StatusEvaluated, types.StatusRejected},
	types.StatusEvaluated: {types.StatusApproved, types.StatusRejected},
	types.StatusApproved:  {types.StatusActive, types.StatusRejected, types.StatusArchived},
	types.StatusActive:    {types.StatusArchived},
	types.StatusRejected:  {types.StatusArchived},
	types.StatusArchived:  {},
}

func canTransition(from, to types.PromotionStatus) bool {
	allowed, ok := validTransitions[from]
	if !ok {
		return false
	}
	for _, s := range allowed {
		if s == to {
			return true
		}
	}
	return false
}
