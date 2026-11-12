# 06: Browser WebRTC DataChannel & Signaling Adapter

**What to build:** A client-side networking adapter bridging the Go Signaling Relay with browser WebRTC DataChannels, establishing a reliable ordered SCTP connection between two browser tabs, wrapping the Wasm PQC handshake, and managing backpressure via `bufferedAmount` watermarks.

**Blocked by:** 02 (In-Memory Go Signaling Relay), 05 (WebAssembly Compilation & TypeScript Core Bindings)

**Status:** ready-for-agent

- [ ] Client WebSocket transport communicating with the Go Signaling Relay using JSON envelopes.
- [ ] WebRTC `RTCPeerConnection` lifecycle management with STUN/TURN configuration and ICE candidate trickle.
- [ ] Reliable, ordered `RTCDataChannel` negotiation (`ordered: true`, `maxRetransmits: null`).
- [ ] Integration of the `@halo/core` Wasm handshake over the signaling connection to negotiate the PQC session key before opening data streaming.
- [ ] Flow-controlled sender pipeline pausing chunk reads when `dataChannel.bufferedAmount >= 1 MiB` and resuming on `bufferedamountlow` (threshold 256 KiB).
- [ ] Two-tab integration test verifying end-to-end PQC handshake and wire frame delivery across a real WebRTC DataChannel.
