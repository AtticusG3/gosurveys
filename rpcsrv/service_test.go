package rpcsrv

import (
	"testing"

	"github.com/kevynwatkins/gosurveys/survey"
)

func baseArgs() *MWDArgs {
	return &MWDArgs{
		Gx:         0.0,
		Gy:         0.0,
		Gz:         -1.0,
		Bx:         0.22,
		By:         0.05,
		Bz:         0.41,
		Btotal:     0.47,
		DipAngle:   survey.DegToRad(60),
		Decl:       0,
		Gridconv:   0,
		Lat:        0,
		Lon:        0,
		ApplyAxial: true,
	}
}

func TestMWDStationAuthorityGateBlocksCorrection(t *testing.T) {
	svc := &Service{}
	args := baseArgs()
	args.Gate = SucopGateSettings{
		Mode:                 string(survey.SucopGateModeAuthority),
		EnableObservability:  1.1,
		DisableObservability: 1.0,
	}
	reply := &MWDReply{}
	if err := svc.MWDStation(args, reply); err != nil {
		t.Fatalf("mwd error: %v", err)
	}
	if reply.BzCorrApplied {
		t.Fatal("expected axial correction blocked by authority gate")
	}
	if reply.Gate.AllowSucop {
		t.Fatal("expected gate deny")
	}
}

func TestMWDStationAuthorityGateAllowsCorrection(t *testing.T) {
	svc := &Service{}
	args := baseArgs()
	args.Gate = SucopGateSettings{
		Mode:                 string(survey.SucopGateModeAuthority),
		EnableObservability:  0.0,
		DisableObservability: 0.0,
	}
	reply := &MWDReply{}
	if err := svc.MWDStation(args, reply); err != nil {
		t.Fatalf("mwd error: %v", err)
	}
	if !reply.BzCorrApplied {
		t.Fatal("expected axial correction applied")
	}
	if !reply.Gate.AllowSucop {
		t.Fatal("expected gate allow")
	}
	if len(reply.Gate.Reasons) == 0 {
		t.Fatal("expected gate reasons")
	}
}

func TestMWDStationAdvisoryReportsDisagreement(t *testing.T) {
	svc := &Service{}
	args := baseArgs()
	args.Gate = SucopGateSettings{
		Mode:                 string(survey.SucopGateModeAdvisory),
		EnableObservability:  1.1,
		DisableObservability: 1.0,
	}
	reply := &MWDReply{}
	if err := svc.MWDStation(args, reply); err != nil {
		t.Fatalf("mwd error: %v", err)
	}
	if !reply.BzCorrApplied {
		t.Fatal("advisory should keep legacy apply behavior")
	}
	if !reply.Gate.DisagreesLegacy {
		t.Fatal("expected legacy/formula disagreement flag")
	}
}
