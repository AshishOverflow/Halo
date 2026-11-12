# 02: In-Memory Go Signaling Relay

**What to build:** An untrusted, zero-persistence WebSocket relay server that pairs exactly two peers by session ID, blindly forwards base64 signaling envelopes between them, enforces connection isolation, and automatically purges inactive sessions.

**Blocked by:** 01 (Monorepo Workspace & Build Scaffolding)

**Status:** resolved

- [x] HTTP server exposing a `/ws?room=<session_id>` endpoint upgrading connections to WebSockets.
- [x] Strictly enforces a limit of 2 connected clients per session ID, immediately rejecting any 3rd client with an HTTP 409 or WebSocket policy violation closure.
- [x] Forwards received JSON envelopes (`{"type": "signal", "payload": "<base64>"}`) to the other peer in the session without inspecting or storing message contents.
- [x] Purges session state from memory immediately upon peer disconnection or after a 10-minute inactivity TTL.
- [x] End-to-end integration test connecting two concurrent WebSocket clients, verifying bidirectional message reflection, 3rd-client rejection, and disconnect cleanup.

## Implementation Details

Implemented in `server/relay/relay.go`:
- In-memory WebSocket signaling relay providing HTTP route `/ws?room=<session_id>`.
- Thread-safe session tracking enforcing strict 2-peer connection limits per room, immediately rejecting 3rd clients with HTTP 409 Conflict.
- Opaque, blind reflection of JSON/base64 signaling envelopes between peers with per-peer mutex synchronization.
- Immediate in-memory session purge upon peer disconnection, and automatic expiration via configurable inactivity TTL (defaulting to 10 minutes).
- Complete test suite in `server/relay/relay_test.go` verifying endpoint validation, bidirectional forwarding, 3rd-client rejection, disconnect cleanup, inactivity TTL expiration, and end-to-end integration.

