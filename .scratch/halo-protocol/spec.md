Status: ready-for-agent

# Halo Protocol & Application Specification

## Problem Statement

When users need to send files directly to another person over the internet, traditional methods fall short:
- Cloud storage services (Google Drive, Dropbox, WeTransfer) require uploading full files to third-party servers, compromising privacy, exposing files to corporate data harvesting, and introducing upload/download delays.
- Standard peer-to-peer browser tools (like WebRTC file share portals) rely on DTLS (Datagram Transport Layer Security) with classical public-key cryptography (RSA or elliptic curves). These classical cryptographic handshakes are vulnerable to "harvest now, decrypt later" attacks by adversaries with access to future quantum computers.
- Existing tools crash or choke when attempting to transfer multi-gigabyte files in the browser because they buffer whole files into memory rather than streaming them directly to disk.

Users want a simple web link to share large files peer-to-peer with zero installation, instant direct transfer speeds, and mathematically proven quantum security.

## Solution

Halo provides a web application that enables direct, browser-to-browser file transfers secured with NIST-standardized Post-Quantum Cryptography (PQC):
- A user visits Halo, selects files, and instantly receives a shareable URL containing an ephemeral Room Secret in the URL fragment (`#`).
- The receiver opens the link. The two browsers connect to an untrusted Go signaling relay to discover each other, but the relay cannot read or tamper with the exchange because the session key is bound to the out-of-band Room Secret via HKDF.
- Browsers negotiate an application-layer post-quantum cryptographic tunnel using ML-KEM-768 for key encapsulation and ML-DSA-65 for signing signaling transcripts.
- Files are streamed over a reliable WebRTC DataChannel in bounded 64 KiB chunks encrypted with AES-256-GCM.
- The receiver writes incoming decrypted chunks directly to disk via the File System Access API without exhausting browser RAM.
- Integrity is validated end-to-end with rolling BLAKE3 digests, and all private keys and secrets are automatically zeroized from memory when the transfer ends.

## User Stories

1. As a sender, I want to open Halo in my web browser without signing up or logging in, so that I can immediately share files with zero friction.
2. As a sender, I want to drag and drop single or multiple files onto the application, so that I can send a batch of files in a single Transfer Session.
3. As a sender, I want to receive a shareable link containing a random Room Secret in the URL fragment (`#`), so that the security token is never transmitted in HTTP headers to any server.
4. As a sender, I want to copy the transfer link or display a QR code with one click, so that I can send it to my peer over my preferred communication channel.
5. As a receiver, I want to open the shared link and have the application automatically extract the session identifier and Room Secret from the URL fragment, so that I can connect without manually typing credentials.
6. As a receiver, I want the browser to scrub the Room Secret from the visible URL bar immediately after parsing it, so that shoulder surfers or browser history do not preserve the secret.
7. As a sender and receiver, I want our browsers to rendezvous through an untrusted Go Signaling Relay, so that we can establish a direct WebRTC connection through firewalls without trusting the relay operator.
8. As a sender and receiver, I want the signaling handshake to negotiate keys using ML-KEM-768, so that our session is secure against future quantum computers.
9. As a sender and receiver, I want each peer's signaling envelope to be digitally signed using ML-DSA-65, so that neither party can repudiate or alter the handshake negotiation transcript.
10. As a sender and receiver, I want the session key to combine the ML-KEM shared secret and the out-of-band Room Secret using HKDF-SHA256, so that the Signaling Relay cannot mount a Man-in-the-Middle attack even if it tampers with the signaling messages.
11. As a sender and receiver, I want to see a matching Short Authentication String (SAS) on both screens, so that we can visually verify out-of-band that our connection is untampered before data begins flowing.
12. As a receiver, I want to inspect a Session Manifest listing all incoming files, relative paths, and total transfer size before accepting the transfer, so that I know what is being sent before downloading.
13. As a receiver, I want to choose a download destination on my local disk using the browser's native file picker, so that incoming files stream directly to my storage drive.
14. As a receiver, I want incoming 64 KiB Chunks to be decrypted in WebAssembly and written immediately to disk via the File System Access API, so that multi-gigabyte files do not crash the browser tab from out-of-memory errors.
15. As a receiver with an unsupported browser (Firefox/Safari), I want a streaming Blob fallback with clear file size guidance, so that I can still receive files within safe memory limits.
16. As a sender, I want chunk streaming to automatically pause when the WebRTC buffer exceeds 1 MiB and resume when it drains, so that browser memory remains bounded during high-speed transfers.
17. As a sender and receiver, I want to see a live progress bar showing transfer percentage, transfer rate (MB/s), and estimated time remaining, so that I have visibility into transfer progress.
18. As a receiver, I want the application to verify an incremental BLAKE3 hash of each reassembled file against the manifest, so that I am guaranteed byte-for-byte file integrity before the transfer is marked complete.
19. As a sender and receiver, I want a temporary network hiccup to automatically trigger an ICE restart and resume streaming from the last acknowledged Transfer Checkpoint, so that I do not lose progress on large transfers.
20. As a sender and receiver, I want either party to be able to pause or cancel the transfer at any time, immediately halting data flow and cleaning up resources.
21. As a sender and receiver, I want all ephemeral ML-KEM and ML-DSA private keys and AES session keys to be automatically scrubbed from memory (Key Zeroization) when the transfer concludes or is aborted, so that no residual secrets linger in memory.
22. As a server operator, I want the Go Signaling Relay to maintain zero disk persistence and auto-expire rooms after 10 minutes of inactivity, so that operational overhead and liability are minimal.
23. As a server operator, I want the Go Signaling Relay to enforce a strict limit of 2 connected WebSocket clients per session, so that unauthorized third parties cannot join or snoop on sessions.

## Implementation Decisions

### 1. Standalone Protocol Engine (`crates/halo-core`)
- The cryptographic engine, wire protocol, and session lifecycle are implemented as a pure Rust crate compiled to WebAssembly via `wasm-pack`.
- Generates TypeScript declarations (`@halo/core`) consumed by the Next.js frontend.
- **Decision rationale**: Keeps all cryptographic operations, memory zeroization, and framing isolated from the JavaScript runtime. Allows the same engine to be compiled for native CLI or mobile in the future (ADR-0004).

### 2. Rust-First Session State Machine
- The state machine is implemented inside Rust with strict state transitions:
  `Idle` → `CreatingSession` → `WaitingForPeer` → `Handshaking` → `VerifyingSAS` → `Streaming` → `Completed` / `Failed`.
- The Next.js frontend is a reactive consumer of state events emitted across the WebAssembly boundary (ADR-0004).

### 3. Application-Layer Post-Quantum Cryptography over WebRTC
- **ML-KEM-768** (FIPS 203) for key encapsulation.
- **ML-DSA-65** (FIPS 204) for digital signatures over the Signaling Transcript.
- **HKDF-SHA256** combining the ML-KEM shared secret with the client-side Room Secret:
  $$K_{\text{session}} = \text{HKDF}(\text{ikm} = \text{SS}_{\text{ML-KEM}}, \text{salt} = \text{RoomSecret}, \text{info} = \text{"halo-v1-session"})$$
- Each file chunk is encrypted using **AES-256-GCM** with a deterministic 12-byte nonce composed of a session IV prefix and 32-bit chunk sequence number (ADR-0001, ADR-0002).

### 4. Transport & Flow Control
- Uses WebRTC DataChannels configured in reliable, ordered SCTP mode (`ordered: true, maxRetransmits: null`) (ADR-0003).
- Sender flow control is gated on `dataChannel.bufferedAmount`: reading pauses when `bufferedAmount >= 1 MiB` and resumes on `bufferedamountlow` (threshold 256 KiB).
- STUN and optional TURN relay configuration are supported for symmetric NAT traversal.

### 5. Wire Framing Format
- Every message over the WebRTC DataChannel uses an 8-byte header:
  - 1 byte: `Tag` (`0x01` Manifest, `0x02` ChunkData, `0x03` CheckpointAck, `0x04` TransferComplete, `0x05` Cancel)
  - 3 bytes: Reserved
  - 4 bytes: `SequenceNumber` (Big-Endian uint32)
  - 4 bytes: `PayloadLength` (Big-Endian uint32)
  - Followed by AES-256-GCM ciphertext and 16-byte GCM authentication tag.

### 6. Streaming Direct-to-Disk Sink
- Chunks are fixed at 64 KiB.
- The receiver writes decrypted chunks directly to storage via `FileSystemWritableFileStream` obtained from `showSaveFilePicker`.
- An in-memory/ServiceWorker Blob stream fallback is provided for browsers lacking the File System Access API.
- End-to-end integrity is validated using rolling BLAKE3 hashing in WebAssembly.

### 7. Untrusted Go Signaling Relay (`server/relay`)
- High-concurrency Go HTTP + WebSocket server.
- Purely in-memory routing table (`sync.RWMutex` map of session IDs).
- Enforces exactly 2 WebSocket connections per session ID.
- Automatically destroys sessions after 10 minutes of inactivity or when both peers disconnect.
- Forwards opaque JSON envelopes containing base64 signaling payloads without inspecting contents.

### 8. Frontend Presentation Shell (`apps/web`)
- Built with Next.js 15 (App Router), React, and Tailwind CSS.
- Manages drag-and-drop file inputs, URL fragment generation/parsing, and file system pickers.
- Renders the SAS confirmation screen, transfer progress, transfer speed metrics, and completion state.

## Testing Decisions

### Good Test Philosophy
- Tests must verify external system behavior across public interfaces, never private internal implementation details.
- Tests simulate realistic network conditions (chunk ordering, latency, disconnects) to ensure resilience.

### Seams for Testing

1. **Highest Core Seam: Virtual Two-Peer In-Memory Transport (`crates/halo-core`)**
   - Instantiates two virtual peers (Sender and Receiver) in Rust connected via an in-memory loopback pipe.
   - Tests the complete end-to-end protocol: key generation, ML-KEM encapsulation, ML-DSA signature validation, HKDF derivation, SAS calculation, 64 KiB chunk encryption/decryption, BLAKE3 validation, and memory zeroization.
   - This single seam validates 90% of protocol correctness without requiring a live browser or WebRTC network.

2. **Signaling Relay Seam: WebSocket Integration Suite (`server/relay`)**
   - Spins up the Go signaling server on a loopback port.
   - Connects two test WebSocket clients to verify:
     - Room rendezvous and message reflection.
     - Rejection of a 3rd client attempting to join the same room.
     - Clean session cleanup upon client disconnect.
     - TTL expiration after timeout.

3. **Frontend Integration Seam: Mocked Wasm Component Tests (`apps/web`)**
   - Tests UI behavior using component tests and browser automation:
     - URL fragment parsing and immediate removal from the URL bar.
     - Drag-and-drop file staging and manifest generation.
     - SAS display and confirmation button gating.
     - Progress bar updating and download triggering.

## Out of Scope

- Multi-peer swarm transfers (1-to-many broadcasting or BitTorrent-style swarming); v1 is strictly 1-to-1.
- User accounts, registration, contacts list, or centralized identity storage.
- File previewing, transcoding, or remote media streaming in-browser.
- Persistent file hosting or cloud relay storage.
- Native mobile apps (iOS/Android native wrappers); v1 targets standard responsive web browsers.

## Further Notes

- Cryptographic implementations leverage audited libraries: `pqcrypto-kyber` / `pqcrypto-dilithium` (or standard FIPS 203/204 Rust implementations), `aes-gcm`, and `blake3`.
- Memory scrubbing relies on Rust's `zeroize` crate with `ZeroizeOnDrop` traits.
- ADR references:
  - [ADR-0001: Application-Layer PQC over WebRTC](file:///C:/Users/Ashish%20M%20K%20S/Desktop/VS%20Code%20Projects/Halo/docs/adr/0001-application-layer-pqc.md)
  - [ADR-0002: Hybrid KDF Room Secret Binding](file:///C:/Users/Ashish%20M%20K%20S/Desktop/VS%20Code%20Projects/Halo/docs/adr/0002-hybrid-kdf-room-secret-binding.md)
  - [ADR-0003: Reliable SCTP Transport & Flow Control](file:///C:/Users/Ashish%20M%20K%20S/Desktop/VS%20Code%20Projects/Halo/docs/adr/0003-reliable-sctp-transport.md)
  - [ADR-0004: Rust-First Session State Machine](file:///C:/Users/Ashish%20M%20K%20S/Desktop/VS%20Code%20Projects/Halo/docs/adr/0004-rust-first-session-state-machine.md)
