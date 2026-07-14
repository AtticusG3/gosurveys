package ingest

// Known channel IDs (sparse maps may also carry opaque extras).
const (
	ChBitDepthM        = "bitDepthM"
	ChHoleDepthM       = "holeDepthM"
	ChRopMPerHr        = "ropMPerHr"
	ChRPM              = "rpm"
	ChTorque           = "torque"
	ChPumpRate1Lpm     = "pumpRate1Lpm"
	ChPumpRate2Lpm     = "pumpRate2Lpm"
	ChPumpRate3Lpm     = "pumpRate3Lpm"
	ChPumpRateTotalLpm = "pumpRateTotalLpm"
	ChGx               = "gx"
	ChGy               = "gy"
	ChGz               = "gz"
	ChBx               = "bx"
	ChBy               = "by"
	ChBz               = "bz"
	ChIncDeg           = "incDeg"
	ChAziDeg           = "aziDeg"
	ChToolfaceDeg      = "toolfaceDeg"
	ChNearBitIncDeg    = "nearBitIncDeg"
)

// ChannelClass governs LKG / fill policy.
type ChannelClass int

const (
	// OpsLKG: forward-fill until TTL.
	OpsLKG ChannelClass = iota
	// SurveySparse: never fill (G/B, transmitted Inc/Azi).
	SurveySparse
	// RtSparse: never fill (near-bit Inc, toolface).
	RtSparse
	// ExtraSparse: unmapped extras; never invent.
	ExtraSparse
)

// ClassOf returns the cleaning class for a known channel; unknown IDs are ExtraSparse.
func ClassOf(id string) ChannelClass {
	switch id {
	case ChBitDepthM, ChHoleDepthM, ChRopMPerHr, ChRPM, ChTorque,
		ChPumpRate1Lpm, ChPumpRate2Lpm, ChPumpRate3Lpm, ChPumpRateTotalLpm:
		return OpsLKG
	case ChGx, ChGy, ChGz, ChBx, ChBy, ChBz, ChIncDeg, ChAziDeg:
		return SurveySparse
	case ChToolfaceDeg, ChNearBitIncDeg:
		return RtSparse
	default:
		return ExtraSparse
	}
}

// SignatureChannels is the ordered set used for near-duplicate comparison (parity with TS).
var SignatureChannels = []string{
	ChBitDepthM, ChHoleDepthM, ChRPM, ChRopMPerHr, ChTorque,
	ChPumpRateTotalLpm, ChPumpRate1Lpm, ChPumpRate2Lpm, ChPumpRate3Lpm,
	ChGx, ChGy, ChGz, ChBx, ChBy, ChBz, ChIncDeg, ChAziDeg, ChToolfaceDeg,
}

// SignalChannels: any non-null among these means the frame is non-empty (parity with TS hasAnyTelemetrySignal).
var SignalChannels = []string{
	ChBitDepthM, ChHoleDepthM, ChRPM, ChRopMPerHr,
	ChPumpRateTotalLpm, ChPumpRate1Lpm, ChPumpRate2Lpm, ChPumpRate3Lpm,
	ChGx, ChGy, ChGz, ChBx, ChBy, ChBz, ChIncDeg, ChAziDeg,
}
