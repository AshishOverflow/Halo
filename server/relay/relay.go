package relay

// Version represents the signaling relay version
const Version = "0.1.0"

// Relay represents the in-memory Signaling Relay instance.
type Relay struct {
	addr string
}

// NewRelay constructs a new Relay instance with the specified listen address.
func NewRelay(addr string) *Relay {
	return &Relay{
		addr: addr,
	}
}

// Addr returns the configured listen address.
func (r *Relay) Addr() string {
	return r.addr
}
