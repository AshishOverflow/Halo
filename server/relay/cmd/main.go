package main

import (
	"flag"
	"log"

	"halo/server/relay"
)

func main() {
	addr := flag.String("addr", ":8080", "signaling relay listen address")
	flag.Parse()

	r := relay.NewRelay(*addr)
	log.Printf("Starting Halo Signaling Relay on %s...", *addr)
	if err := r.ListenAndServe(); err != nil {
		log.Fatalf("Signaling Relay error: %v", err)
	}
}
