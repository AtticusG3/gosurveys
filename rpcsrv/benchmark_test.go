package rpcsrv

import (
	"net"
	"net/rpc"
	"testing"

	"github.com/kevynwatkins/gosurveys/survey"
)

func benchmarkMWDArgs() *MWDArgs {
	return &MWDArgs{
		Gx:         0.02,
		Gy:         -0.01,
		Gz:         -0.99,
		Bx:         0.22,
		By:         0.05,
		Bz:         0.41,
		Btotal:     0.47,
		DipAngle:   survey.DegToRad(60),
		Decl:       survey.DegToRad(3),
		Gridconv:   survey.DegToRad(0.5),
		Lat:        survey.DegToRad(52),
		Lon:        survey.DegToRad(-1),
		ApplyAxial: true,
		Gate: SucopGateSettings{
			Mode:                 string(survey.SucopGateModeAdvisory),
			EnableObservability:  0.2,
			DisableObservability: 0.15,
			UseMinPredictedAxialField: false,
			MinPredictedAxialField:    0,
			UseMaxTotalFieldError:     true,
			MaxTotalFieldError:        1500,
			UseMaxAxialFieldError:     false,
			MaxAxialFieldError:        0,
			HasPreviousState:          false,
			PreviousState:             "",
		},
	}
}

func BenchmarkService_MWDStation(b *testing.B) {
	svc := &Service{}
	args := benchmarkMWDArgs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		reply := &MWDReply{}
		if err := svc.MWDStation(args, reply); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkService_RecalcChain_500(b *testing.B) {
	svc := &Service{}
	stations := make([]survey.Station, 500)
	md := 0.0
	for i := range stations {
		md += 10
		stations[i] = survey.Station{
			MD:  md,
			Inc: survey.DegToRad(10 + float64(i%5)*0.3),
			Azi: survey.DegToRad(20 + float64(i%6)),
		}
	}
	args := &RecalcChainArgs{
		Anchor: survey.Station{
			MD:   0,
			Inc:  survey.DegToRad(0),
			Azi:  survey.DegToRad(0),
			TVD:  0,
			NS:   0,
			EW:   0,
			VSec: 0,
		},
		AnchorNil: false,
		Stations:  stations,
		VSA:       survey.DegToRad(40),
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		reply := &RecalcChainReply{}
		if err := svc.RecalcChain(args, reply); err != nil {
			b.Fatal(err)
		}
	}
}

// BenchmarkNetRPC_MWDStation measures gob encode/decode + one TCP round-trip per call.
func BenchmarkNetRPC_MWDStation(b *testing.B) {
	srv := rpc.NewServer()
	if err := srv.RegisterName("WellboreSurvey", new(Service)); err != nil {
		b.Fatalf("register: %v", err)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		b.Fatal(err)
	}
	defer ln.Close()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go srv.ServeConn(c)
		}
	}()
	client, err := rpc.Dial("tcp", ln.Addr().String())
	if err != nil {
		b.Fatal(err)
	}
	defer client.Close()

	args := benchmarkMWDArgs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		reply := &MWDReply{}
		if err := client.Call("WellboreSurvey.MWDStation", args, reply); err != nil {
			b.Fatal(err)
		}
	}
}
