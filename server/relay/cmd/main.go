package main

import (
	"flag"
	"log"
	"os"

	"halo/server/relay"
)

func main() {
	defaultAddr := ":8080"
	if port := os.Getenv("PORT"); port != "" {
		defaultAddr = ":" + port
	}

	addr := flag.String("addr", defaultAddr, "signaling relay listen address")
	flag.Parse()

	r := relay.NewRelay(*addr)
	log.Printf("Starting Halo Signaling Relay on %s...", *addr)
	if err := r.ListenAndServe(); err != nil {
		log.Fatalf("Signaling Relay error: %v", err)
	}
}

