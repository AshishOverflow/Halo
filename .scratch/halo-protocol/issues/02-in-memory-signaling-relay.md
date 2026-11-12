# 02: In-Memory Go Signaling Relay

**What to build:** An untrusted, zero-persistence WebSocket relay server that pairs exactly two peers by session ID, blindly forwards base64 signaling envelopes between them, enforces connection isolation, and automatically purges inactive sessions.

**Blocked by:** 01 (Monorepo Workspace & Build Scaffolding)

**Status:** ready-for-agent

- [ ] HTTP server exposing a `/ws?room=<session_id>` endpoint upgrading connections to WebSockets.
- [ ] Strictly enforces a limit of 2 connected clients per session ID, immediately rejecting any 3rd client with an HTTP 409 or WebSocket policy violation closure.
- [ ] Forwards received JSON envelopes (`{"type": "signal", "payload": "<base64>"}`) to the other peer in the session without inspecting or storing message contents.
- [ ] Purges session state from memory immediately upon peer disconnection or after a 10-minute inactivity TTL.
- [ ] End-to-end integration test connecting two concurrent WebSocket clients, verifying bidirectional message reflection, 3rd-client rejection, and disconnect cleanup.
