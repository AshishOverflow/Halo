package relay

import (
	"testing"
)

func TestNewRelay(t *testing.T) {
	addr := ":8080"
	r := NewRelay(addr)
	if r == nil {
		t.Fatal("expected relay instance, got nil")
	}
	if r.Addr() != addr {
		t.Errorf("expected addr %q, got %q", addr, r.Addr())
	}
}

func TestVersion(t *testing.T) {
	if Version == "" {
		t.Error("expected non-empty version string")
	}
}
