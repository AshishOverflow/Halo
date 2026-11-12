package relay

import (
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// DefaultInactivityTTL is the duration after which an inactive session is purged.
const DefaultInactivityTTL = 10 * time.Minute

// Version represents the signaling relay version
const Version = "0.1.0"

type peer struct {
	conn   *websocket.Conn
	sendMu sync.Mutex
}

func (p *peer) writeMessage(messageType int, data []byte) error {
	p.sendMu.Lock()
	defer p.sendMu.Unlock()
	return p.conn.WriteMessage(messageType, data)
}

func (p *peer) close() error {
	p.sendMu.Lock()
	defer p.sendMu.Unlock()
	return p.conn.Close()
}

type session struct {
	id     string
	peers  []*peer
	count  int
	timer  *time.Timer
	closed bool
	mu     sync.Mutex
}

func (s *session) touch(ttl time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.closed && s.timer != nil {
		s.timer.Reset(ttl)
	}
}

func (s *session) close() {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.closed = true
	if s.timer != nil {
		s.timer.Stop()
	}
	peers := make([]*peer, len(s.peers))
	copy(peers, s.peers)
	s.peers = nil
	s.mu.Unlock()

	for _, p := range peers {
		_ = p.close()
	}
}

// Option configures Relay options.
type Option func(*Relay)

// WithTTL sets the inactivity TTL for sessions.
func WithTTL(ttl time.Duration) Option {
	return func(r *Relay) {
		r.ttl = ttl
	}
}

// Relay represents the in-memory Signaling Relay instance.
type Relay struct {
	addr     string
	ttl      time.Duration
	upgrader websocket.Upgrader
	sessions map[string]*session
	server   *http.Server
	mu       sync.RWMutex
}

// NewRelay constructs a new Relay instance with the specified listen address and options.
func NewRelay(addr string, opts ...Option) *Relay {
	r := &Relay{
		addr:     addr,
		ttl:      DefaultInactivityTTL,
		sessions: make(map[string]*session),
		upgrader: websocket.Upgrader{
			CheckOrigin: func(r *http.Request) bool {
				return true
			},
		},
	}
	for _, opt := range opts {
		opt(r)
	}
	return r
}

// Addr returns the configured listen address.
func (r *Relay) Addr() string {
	return r.addr
}

// Handler returns an http.Handler serving the signaling relay endpoints.
func (r *Relay) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/ws", r.handleWebSocket)
	return mux
}

// ListenAndServe starts listening on the configured address.
func (r *Relay) ListenAndServe() error {
	r.server = &http.Server{
		Addr:    r.addr,
		Handler: r.Handler(),
	}
	return r.server.ListenAndServe()
}

// Close closes the underlying HTTP server if started.
func (r *Relay) Close() error {
	if r.server != nil {
		return r.server.Close()
	}
	return nil
}

func (r *Relay) purgeSession(s *session) {
	r.mu.Lock()
	if current, exists := r.sessions[s.id]; exists && current == s {
		delete(r.sessions, s.id)
	}
	r.mu.Unlock()

	s.close()
}

func (r *Relay) handleWebSocket(w http.ResponseWriter, req *http.Request) {
	room := req.URL.Query().Get("room")
	if room == "" {
		http.Error(w, "missing room query parameter", http.StatusBadRequest)
		return
	}

	r.mu.Lock()
	s, exists := r.sessions[room]
	if !exists {
		s = &session{id: room}
		s.timer = time.AfterFunc(r.ttl, func() {
			r.purgeSession(s)
		})
		r.sessions[room] = s
	}
	s.mu.Lock()
	if s.count >= 2 {
		s.mu.Unlock()
		r.mu.Unlock()
		http.Error(w, "session full: maximum 2 peers allowed", http.StatusConflict)
		return
	}
	s.count++
	s.mu.Unlock()
	r.mu.Unlock()

	conn, err := r.upgrader.Upgrade(w, req, nil)
	if err != nil {
		s.mu.Lock()
		s.count--
		empty := s.count == 0
		s.mu.Unlock()
		if empty {
			r.purgeSession(s)
		}
		return
	}

	p := &peer{conn: conn}
	s.mu.Lock()
	s.peers = append(s.peers, p)
	s.mu.Unlock()
	s.touch(r.ttl)

	defer func() {
		_ = p.close()
		r.purgeSession(s)
	}()

	for {
		msgType, msg, err := conn.ReadMessage()
		if err != nil {
			break
		}

		s.touch(r.ttl)

		s.mu.Lock()
		var recipient *peer
		for _, target := range s.peers {
			if target != p {
				recipient = target
				break
			}
		}
		s.mu.Unlock()

		if recipient != nil {
			_ = recipient.writeMessage(msgType, msg)
		}
	}
}



