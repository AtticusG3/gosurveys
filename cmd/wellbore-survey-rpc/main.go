// Command wellbore-survey-rpc serves net/rpc (encoding/gob) TCP methods for wellbore survey math.
package main

import (
	"flag"
	"log"
	"net"
	"net/rpc"

	"github.com/cyberloop/suslik/gorpc/rpcsrv"
)

func main() {
	addr := flag.String("listen", "127.0.0.1:9280", "TCP listen address for net/rpc")
	flag.Parse()
	if err := rpc.RegisterName("WellboreSurvey", new(rpcsrv.Service)); err != nil {
		log.Fatal(err)
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("wellbore-survey-rpc listening on %s (net/rpc gob)", *addr)
	for {
		c, err := ln.Accept()
		if err != nil {
			log.Print(err)
			continue
		}
		go rpc.ServeConn(c)
	}
}
