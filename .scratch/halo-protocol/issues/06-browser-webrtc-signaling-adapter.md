# 06: Browser WebRTC DataChannel & Signaling Adapter

**What to build:** A client-side networking adapter bridging the Go Signaling Relay with browser WebRTC DataChannels, establishing a reliable ordered SCTP connection between two browser tabs, wrapping the Wasm PQC handshake, and managing backpressure via `bufferedAmount` watermarks.

**Blocked by:** 02 (In-Memory Go Signaling Relay), 05 (WebAssembly Compilation & TypeScript Core Bindings)

**Status:** closed

- [x] Client WebSocket transport communicating with the Go Signaling Relay using JSON envelopes.
- [x] WebRTC `RTCPeerConnection` lifecycle management with STUN/TURN configuration and ICE candidate trickle.
- [x] Reliable, ordered `RTCDataChannel` negotiation (`ordered: true`, `maxRetransmits: null`).
- [x] Integration of the `@halo/core` Wasm handshake over the signaling connection to negotiate the PQC session key before opening data streaming.
- [x] Flow-controlled sender pipeline pausing chunk reads when `dataChannel.bufferedAmount >= 1 MiB` and resuming on `bufferedamountlow` (threshold 256 KiB).
- [x] Two-tab integration test verifying end-to-end PQC handshake and wire frame delivery across a real WebRTC DataChannel.

## Implementation Details

Implemented in `@halo/core`:
- `packages/core/src/signaling.ts`: `SignalingClient` managing WebSocket connections to the Go Signaling Relay with typed JSON envelopes (`offer`, `answer`, `candidate`, `bye`).
- `packages/core/src/flow-control.ts`: `DataChannelFlowController` implementing native SCTP backpressure per ADR-0003 with `DEFAULT_HIGH_WATERMARK = 1 MiB` and `DEFAULT_LOW_WATERMARK = 256 KiB`, pausing sender streams and resuming on `bufferedamountlow`.
- `packages/core/src/webrtc.ts`: `WebRTCAdapter` orchestrating `HaloSession`, `SignalingClient`, `RTCPeerConnection`, and `RTCDataChannel`. Manages STUN/TURN configuration, trickle ICE candidate exchange/queuing, PQC ML-KEM-768 encapsulation and ML-DSA-65 signatures, SAS verification, and authenticated wire framing streaming.
- `server/relay/cmd/main.go`: Standalone Go executable entrypoint for the signaling relay.
- Unit and integration tests in `packages/core/tests/signaling.test.ts`, `packages/core/tests/flow-control.test.ts`, `packages/core/tests/webrtc.test.ts`, and `packages/core/tests/e2e-webrtc.test.ts` verifying full two-tab handshake, SAS agreement, and wire frame delivery across a real WebRTC DataChannel.
