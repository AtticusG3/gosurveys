package candidates

import (
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/kevynwatkins/gosurveys/closedloop/types"
)

func makeCandidateRecord(id string, status types.PromotionStatus) types.CandidateRecord {
	return types.CandidateRecord{
		ID:        id,
		Status:    status,
		CreatedAt: time.Now(),
	}
}

func TestRegisterAndGet(t *testing.T) {
	reg := NewRegistry()
	c := makeCandidateRecord("c1", types.StatusDraft)

	if err := reg.Register(c); err != nil {
		t.Fatalf("register failed: %v", err)
	}

	got, ok := reg.Get("c1")
	if !ok {
		t.Fatal("expected to find c1")
	}
	if got.ID != "c1" {
		t.Errorf("expected ID=c1, got %s", got.ID)
	}
}

func TestRegister_DuplicateFails(t *testing.T) {
	reg := NewRegistry()
	c := makeCandidateRecord("c1", types.StatusDraft)
	_ = reg.Register(c)

	err := reg.Register(c)
	if err == nil {
		t.Error("expected error on duplicate registration")
	}
}

func TestGet_NotFound(t *testing.T) {
	reg := NewRegistry()
	_, ok := reg.Get("nonexistent")
	if ok {
		t.Error("expected not found")
	}
}

func TestList(t *testing.T) {
	reg := NewRegistry()
	now := time.Now()

	for i := 0; i < 5; i++ {
		c := types.CandidateRecord{
			ID:        fmt.Sprintf("c%d", i),
			Status:    types.StatusDraft,
			CreatedAt: now.Add(time.Duration(i) * time.Second),
		}
		_ = reg.Register(c)
	}

	list := reg.List()
	if len(list) != 5 {
		t.Fatalf("expected 5 candidates, got %d", len(list))
	}

	for i := 1; i < len(list); i++ {
		if list[i].CreatedAt.Before(list[i-1].CreatedAt) {
			t.Error("list should be sorted by creation time (oldest first)")
		}
	}
}

func TestListByStatus(t *testing.T) {
	reg := NewRegistry()
	now := time.Now()

	_ = reg.Register(types.CandidateRecord{ID: "c1", Status: types.StatusDraft, CreatedAt: now})
	_ = reg.Register(types.CandidateRecord{ID: "c2", Status: types.StatusEvaluated, CreatedAt: now.Add(time.Second)})
	_ = reg.Register(types.CandidateRecord{ID: "c3", Status: types.StatusDraft, CreatedAt: now.Add(2 * time.Second)})

	drafts := reg.ListByStatus(types.StatusDraft)
	if len(drafts) != 2 {
		t.Errorf("expected 2 drafts, got %d", len(drafts))
	}

	evaluated := reg.ListByStatus(types.StatusEvaluated)
	if len(evaluated) != 1 {
		t.Errorf("expected 1 evaluated, got %d", len(evaluated))
	}

	active := reg.ListByStatus(types.StatusActive)
	if len(active) != 0 {
		t.Errorf("expected 0 active, got %d", len(active))
	}
}

func TestUpdateStatus_ValidTransition(t *testing.T) {
	reg := NewRegistry()
	_ = reg.Register(makeCandidateRecord("c1", types.StatusDraft))

	if err := reg.UpdateStatus("c1", types.StatusEvaluated); err != nil {
		t.Fatalf("valid transition failed: %v", err)
	}

	got, _ := reg.Get("c1")
	if got.Status != types.StatusEvaluated {
		t.Errorf("expected status evaluated, got %s", got.Status)
	}
}

func TestUpdateStatus_InvalidTransition(t *testing.T) {
	reg := NewRegistry()
	_ = reg.Register(makeCandidateRecord("c1", types.StatusDraft))

	err := reg.UpdateStatus("c1", types.StatusActive)
	if err == nil {
		t.Error("expected error for invalid transition draft -> active")
	}
}

func TestUpdateStatus_NotFound(t *testing.T) {
	reg := NewRegistry()
	err := reg.UpdateStatus("nonexistent", types.StatusDraft)
	if err == nil {
		t.Error("expected error for nonexistent ID")
	}
}

func TestGetActive(t *testing.T) {
	reg := NewRegistry()
	now := time.Now()

	_ = reg.Register(types.CandidateRecord{ID: "c1", Status: types.StatusDraft, CreatedAt: now})
	_ = reg.Register(types.CandidateRecord{ID: "c2", Status: types.StatusApproved, CreatedAt: now.Add(time.Second)})

	_, ok := reg.GetActive()
	if ok {
		t.Error("no active candidate should exist yet")
	}

	_ = reg.UpdateStatus("c2", types.StatusActive)

	active, ok := reg.GetActive()
	if !ok {
		t.Fatal("expected an active candidate")
	}
	if active.ID != "c2" {
		t.Errorf("expected active ID=c2, got %s", active.ID)
	}
}

func TestCount(t *testing.T) {
	reg := NewRegistry()
	if reg.Count() != 0 {
		t.Errorf("expected 0, got %d", reg.Count())
	}

	_ = reg.Register(makeCandidateRecord("c1", types.StatusDraft))
	_ = reg.Register(makeCandidateRecord("c2", types.StatusDraft))

	if reg.Count() != 2 {
		t.Errorf("expected 2, got %d", reg.Count())
	}
}

func TestThreadSafety(t *testing.T) {
	reg := NewRegistry()
	var wg sync.WaitGroup
	n := 100

	wg.Add(n)
	for i := 0; i < n; i++ {
		go func(idx int) {
			defer wg.Done()
			c := types.CandidateRecord{
				ID:        fmt.Sprintf("concurrent-%d", idx),
				Status:    types.StatusDraft,
				CreatedAt: time.Now(),
			}
			_ = reg.Register(c)
		}(i)
	}
	wg.Wait()

	if reg.Count() != n {
		t.Errorf("expected %d candidates, got %d", n, reg.Count())
	}

	wg.Add(n)
	for i := 0; i < n; i++ {
		go func(idx int) {
			defer wg.Done()
			_ = reg.List()
			_, _ = reg.Get(fmt.Sprintf("concurrent-%d", idx))
		}(i)
	}
	wg.Wait()
}

func TestUpdateStatus_UnknownStatus(t *testing.T) {
	reg := NewRegistry()
	_ = reg.Register(types.CandidateRecord{
		ID:        "c1",
		Status:    types.PromotionStatus("unknown_status"),
		CreatedAt: time.Now(),
	})
	err := reg.UpdateStatus("c1", types.StatusDraft)
	if err == nil {
		t.Error("expected error for unknown source status")
	}
}

func TestValidTransitionPaths(t *testing.T) {
	tests := []struct {
		from    types.PromotionStatus
		to      types.PromotionStatus
		allowed bool
	}{
		{types.StatusDraft, types.StatusEvaluated, true},
		{types.StatusDraft, types.StatusRejected, true},
		{types.StatusDraft, types.StatusActive, false},
		{types.StatusEvaluated, types.StatusApproved, true},
		{types.StatusEvaluated, types.StatusRejected, true},
		{types.StatusEvaluated, types.StatusActive, false},
		{types.StatusApproved, types.StatusActive, true},
		{types.StatusApproved, types.StatusRejected, true},
		{types.StatusApproved, types.StatusArchived, true},
		{types.StatusActive, types.StatusArchived, true},
		{types.StatusActive, types.StatusDraft, false},
		{types.StatusRejected, types.StatusArchived, true},
		{types.StatusRejected, types.StatusDraft, false},
		{types.StatusArchived, types.StatusDraft, false},
		{types.StatusArchived, types.StatusActive, false},
	}

	for _, tt := range tests {
		t.Run(fmt.Sprintf("%s->%s", tt.from, tt.to), func(t *testing.T) {
			reg := NewRegistry()
			_ = reg.Register(types.CandidateRecord{
				ID:        "c1",
				Status:    tt.from,
				CreatedAt: time.Now(),
			})
			err := reg.UpdateStatus("c1", tt.to)
			if tt.allowed && err != nil {
				t.Errorf("expected transition %s->%s to be allowed, got: %v", tt.from, tt.to, err)
			}
			if !tt.allowed && err == nil {
				t.Errorf("expected transition %s->%s to be rejected", tt.from, tt.to)
			}
		})
	}
}
