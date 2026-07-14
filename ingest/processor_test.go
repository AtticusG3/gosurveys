package ingest

import (
	"testing"
)

func frameAt(tMs int64, ord int64, ch ...ChannelIn) Frame {
	return Frame{
		EventTimeMs: tMs, ReceiveTimeMs: tMs, SourceOrdinal: ord,
		SourceType: "csv", TimestampDisplay: "t", Channels: ch,
	}
}

func TestSentinelStrippedAndOpsLKG(t *testing.T) {
	cfg := DefaultConfig()
	cfg.OpsLkgTtlMs = 10_000

	p := NewProcessor(cfg, nil)
	out, rej := p.ProcessFrame(frameAt(1000, 1,
		ChannelIn{ChBitDepthM, 100},
		ChannelIn{ChRPM, 60},
	))
	if rej != nil || out == nil {
		t.Fatalf("first frame: rej=%v out=%v", rej, out)
	}
	v, ok := ChannelValue(*out, ChBitDepthM)
	if !ok || v != 100 {
		t.Fatalf("bit depth want 100 got %v ok=%v", v, ok)
	}

	// Sentinel RPM = no fresh sample → prior OpsLKG RPM still carried; bit LKG filled.
	out2, rej2 := p.ProcessFrame(frameAt(2000, 2,
		ChannelIn{ChRPM, -999.25},
		ChannelIn{ChHoleDepthM, 101},
	))
	if rej2 != nil || out2 == nil {
		t.Fatalf("second: rej=%v", rej2)
	}
	if v, ok := ChannelValue(*out2, ChRPM); !ok || v != 60 {
		t.Fatalf("sentinel RPM should LKG prior 60, got %v ok=%v", v, ok)
	}
	v, ok = ChannelValue(*out2, ChBitDepthM)
	if !ok || v != 100 {
		t.Fatalf("LKG bit depth want 100 got %v ok=%v", v, ok)
	}
	foundLKG := false
	for _, c := range out2.Channels {
		if c.ID == ChBitDepthM && c.Quality == SampleLKG {
			foundLKG = true
		}
	}
	if !foundLKG {
		t.Fatal("expected LKG quality on bit depth")
	}

	// Survey sparse sentinel must not invent a Gx value on a later frame.
	_, _ = p.ProcessFrame(frameAt(2500, 3, ChannelIn{ChBitDepthM, 102}, ChannelIn{ChGx, 1.5}))
	out4, _ := p.ProcessFrame(frameAt(3000, 4, ChannelIn{ChBitDepthM, 103}, ChannelIn{ChGx, -999.25}))
	if _, ok := ChannelValue(*out4, ChGx); ok {
		t.Fatal("survey Gx must not LKG after sentinel")
	}
}

func TestOpsLKGExpiresToStale(t *testing.T) {
	cfg := DefaultConfig()
	cfg.OpsLkgTtlMs = 1000
	p := NewProcessor(cfg, nil)
	_, _ = p.ProcessFrame(frameAt(0, 1, ChannelIn{ChBitDepthM, 50}, ChannelIn{ChRPM, 10}))
	out, rej := p.ProcessFrame(frameAt(5000, 2, ChannelIn{ChHoleDepthM, 51}))
	if rej != nil || out == nil {
		t.Fatalf("rej=%v", rej)
	}
	for _, c := range out.Channels {
		if c.ID == ChBitDepthM {
			if c.Present || c.Quality != SampleStale {
				t.Fatalf("expected stale absent bit, got %+v", c)
			}
			return
		}
	}
	// Stale sample may be present as Present=false; if deleted from LKG and omitted,
	// also accept that bit depth is simply missing after expiry.
	if _, ok := ChannelValue(*out, ChBitDepthM); ok {
		t.Fatal("bit depth should not be present after TTL")
	}
}

func TestSurveySparseNeverFilled(t *testing.T) {
	cfg := DefaultConfig()
	p := NewProcessor(cfg, nil)
	_, _ = p.ProcessFrame(frameAt(0, 1,
		ChannelIn{ChBitDepthM, 10},
		ChannelIn{ChGx, 1}, ChannelIn{ChGy, 2}, ChannelIn{ChGz, 3},
		ChannelIn{ChIncDeg, 12},
	))
	out, rej := p.ProcessFrame(frameAt(1000, 2, ChannelIn{ChBitDepthM, 11}))
	if rej != nil || out == nil {
		t.Fatalf("rej=%v", rej)
	}
	for _, id := range []string{ChGx, ChGy, ChGz, ChIncDeg, ChNearBitIncDeg, ChToolfaceDeg} {
		if _, ok := ChannelValue(*out, id); ok {
			t.Fatalf("%s must not be carried forward", id)
		}
	}
	if v, ok := ChannelValue(*out, ChBitDepthM); !ok || v != 11 {
		t.Fatalf("ops bit should be fresh 11, got %v %v", v, ok)
	}
}

func TestRtSparseNeverFilled(t *testing.T) {
	cfg := DefaultConfig()
	p := NewProcessor(cfg, nil)
	_, _ = p.ProcessFrame(frameAt(0, 1,
		ChannelIn{ChBitDepthM, 1},
		ChannelIn{ChNearBitIncDeg, 45},
		ChannelIn{ChToolfaceDeg, 90},
	))
	out, _ := p.ProcessFrame(frameAt(100, 2, ChannelIn{ChBitDepthM, 2}))
	if _, ok := ChannelValue(*out, ChNearBitIncDeg); ok {
		t.Fatal("near-bit must not LKG")
	}
	if _, ok := ChannelValue(*out, ChToolfaceDeg); ok {
		t.Fatal("toolface must not LKG")
	}
}

func TestNearDedupe(t *testing.T) {
	cfg := DefaultConfig()
	p := NewProcessor(cfg, nil)
	f := frameAt(1000, 1, ChannelIn{ChBitDepthM, 100}, ChannelIn{ChRPM, 60})
	out, rej := p.ProcessFrame(f)
	if rej != nil || out == nil {
		t.Fatal(rej)
	}
	out2, rej2 := p.ProcessFrame(frameAt(1500, 2, ChannelIn{ChBitDepthM, 100}, ChannelIn{ChRPM, 60}))
	if out2 != nil || rej2 == nil || rej2.ReasonCode != DEDUPNearCollapse {
		t.Fatalf("want near dedupe, got out=%v rej=%v", out2, rej2)
	}
}

func TestCausalNoLookahead(t *testing.T) {
	cfg := DefaultConfig()
	cfg.OpsLkgTtlMs = 60_000
	// Future spike at t=5000 must not appear when processing t=1000 alone.
	p := NewProcessor(cfg, nil)
	out, rej := p.ProcessFrame(frameAt(1000, 1, ChannelIn{ChBitDepthM, 10}))
	if rej != nil {
		t.Fatal(rej)
	}
	if v, _ := ChannelValue(*out, ChBitDepthM); v != 10 {
		t.Fatalf("got %v", v)
	}
	// Processor has never seen the future spike.
	out2, _ := p.ProcessFrame(frameAt(2000, 2, ChannelIn{ChHoleDepthM, 11}))
	if v, ok := ChannelValue(*out2, ChBitDepthM); !ok || v != 10 {
		t.Fatalf("LKG from past only, got %v %v", v, ok)
	}
	out3, _ := p.ProcessFrame(frameAt(5000, 3, ChannelIn{ChBitDepthM, 999}))
	if v, _ := ChannelValue(*out3, ChBitDepthM); v != 999 {
		t.Fatalf("fresh spike at horizon, got %v", v)
	}
}

func TestCheckpointEqualsSinglePass(t *testing.T) {
	cfg := DefaultConfig()
	frames := []Frame{
		frameAt(1000, 1, ChannelIn{ChBitDepthM, 10}, ChannelIn{ChRPM, 5}),
		frameAt(2000, 2, ChannelIn{ChHoleDepthM, 11}),
		frameAt(3000, 3, ChannelIn{ChBitDepthM, 12}),
		frameAt(4000, 4, ChannelIn{ChRPM, 6}),
	}
	full := NormalizeBatch(frames, cfg, nil)

	a := NormalizeBatch(frames[:2], cfg, nil)
	b := NormalizeBatch(frames[2:], cfg, &a.Checkpoint)

	joined := append(append([]NormalizedFrame{}, a.Frames...), b.Frames...)
	if len(joined) != len(full.Frames) {
		t.Fatalf("len joined=%d full=%d rejects a=%d b=%d full=%d",
			len(joined), len(full.Frames), len(a.Rejects), len(b.Rejects), len(full.Rejects))
	}
	for i := range joined {
		vb, okb := ChannelValue(joined[i], ChBitDepthM)
		vf, okf := ChannelValue(full.Frames[i], ChBitDepthM)
		if okb != okf || vb != vf {
			t.Fatalf("frame %d bit mismatch chunk=%v/%v full=%v/%v", i, vb, okb, vf, okf)
		}
	}
}

func TestValidateIncReject(t *testing.T) {
	p := NewProcessor(DefaultConfig(), nil)
	_, rej := p.ProcessFrame(frameAt(1, 1, ChannelIn{ChBitDepthM, 1}, ChannelIn{ChIncDeg, 200}))
	if rej == nil || rej.ReasonCode != ValidateIncRange {
		t.Fatalf("want inc reject, got %v", rej)
	}
}

func TestEmptyFilter(t *testing.T) {
	p := NewProcessor(DefaultConfig(), nil)
	_, rej := p.ProcessFrame(frameAt(1, 1, ChannelIn{ChToolfaceDeg, 10}))
	if rej == nil || rej.ReasonCode != FilterEmptyTelemetry {
		t.Fatalf("toolface alone is empty signal set, got %v", rej)
	}
}
