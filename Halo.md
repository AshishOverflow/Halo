# Halo: Protocol Architecture & Technical Specification

**A simple, high-performance, post-quantum-secured peer-to-peer file transfer protocol and web application.**

---

## 1. Executive Summary

Halo provides quantum-resistant, direct peer-to-peer (P2P) file transfers directly within modern web browsers without requiring software installation, account creation, or trusted intermediaries.

While standard WebRTC relies on Datagram Transport Layer Security (DTLS) currently limited to classical cryptography (RSA/ECDH), Halo establishes an application-layer post-quantum security envelope:
- **ML-KEM-768** (Module-Lattice Key Encapsulation Mechanism) for quantum-resistant shared secret agreement.
- **ML-DSA-65** (Module-Lattice Digital Signature Algorithm) for authenticating the signaling transcript.
- **Hybrid HKDF Binding** integrating an ephemeral out-of-band Room Secret carried exclusively in client URL fragments (`#`).
- **AES-256-GCM** authenticated chunk encryption with deterministic sequence nonces.
- **Streaming Pipeline with Native Backpressure** delivering multi-gigabyte transfers directly to disk without memory ballooning.

---

## 2. Threat Model & Security Guarantees

### 2.1 Untrusted Signaling Relay
The Go signaling relay is treated as completely untrusted:
- It acts solely as a blind, ephemeral message forwarder over WebSockets.
- It stores zero user data, zero metadata, and zero logs on disk.
- It cannot read or modify transferred payloads.
- An active Man-in-the-Middle (MitM) attack by the relay server attempting to substitute ML-KEM/ML-DSA public keys is prevented mathematically: the final session key is derived via HKDF combining the ML-KEM shared secret with the out-of-band Room Secret found only in the browser URL hash fragment (`#`), which is never sent over the wire to the relay.

### 2.2 Out-of-Band Integrity (SAS)
To protect against link interception in untrusted channels, peers can visually compare a human-verifiable **Short Authentication String (SAS)** derived from the post-quantum session key before authorizing chunk transfer.

### 2.3 Post-Quantum Forward Secrecy & Memory Zeroization
All ML-KEM and ML-DSA keypairs are ephemeral per Transfer Session. Upon transfer completion, cancellation, or disconnection, all key material and decrypted buffers in Rust/WebAssembly memory are scrubbed using non-optimizable memory zeroization (`zeroize`).

---

## 3. Cryptographic Specification

| Function | Primitive / Standard | Parameter / Role |
| :--- | :--- | :--- |
| **Key Encapsulation** | **ML-KEM** (FIPS 203) | **ML-KEM-768** (NIST Category 3, 192-bit classical/quantum equivalent) |
| **Digital Signatures** | **ML-DSA** (FIPS 204) | **ML-DSA-65** (NIST Category 3) for signing signaling transcripts |
| **Key Derivation** | **HKDF-SHA256** (RFC 5869) | $K_{\text{session}} = \text{HKDF}(\text{ikm} = \text{SS}_{\text{ML-KEM}}, \text{salt} = \text{RoomSecret}, \text{info} = \text{"halo-v1-session"})$ |
| **Payload Encryption** | **AES-256-GCM** | 256-bit key, 12-byte IV ($\text{SessionIV}_{0..7} \parallel \text{ChunkCounter}_{8..11}$), 16-byte tag |
| **File Integrity** | **BLAKE3** | Incremental 256-bit whole-file verification digest |

---

## 4. System Architecture

```
+-----------------------------------------------------------------------------------------+
|                                      Next.js Web UI                                     |
|                       (Reactive presentation shell & URL management)                   |
+--------------------------------------------+--------------------------------------------+
                                             |
                         JavaScript / TypeScript Bindings
                                             |
+--------------------------------------------v--------------------------------------------+
|                                    crates/halo-core                                     |
|                               (Rust / WebAssembly Engine)                               |
|                                                                                         |
|  +---------------------------+  +---------------------------+  +---------------------+  |
|  |   Session State Machine   |  |   PQC Engine (ML-KEM/DSA) |  | AES-256-GCM Cipher  |  |
|  +---------------------------+  +---------------------------+  +---------------------+  |
|  +---------------------------+  +---------------------------+  +---------------------+  |
|  |     Wire Frame Codec      |  |   BLAKE3 File Hasher      |  |  Memory Zeroizer    |  |
|  +---------------------------+  +---------------------------+  +---------------------+  |
+-------------------+-----------------------------------------------------+---------------+
                    |                                                     |
       Signaling Envelopes (JSON / Base64)                     Binary Wire Frames (64 KiB)
                    |                                                     |
                    v                                                     v
       +-------------------------+                           +-------------------------+
       |    Go Signaling Relay   |                           |    WebRTC DataChannel   |
       |  (Untrusted, In-Memory) |                           | (Reliable, Ordered SCTP)|
       +-------------------------+                           +-------------------------+
```

---

## 5. Protocol Workflow

### Phase 1: Rendezvous & Out-of-Band Bootstrap
1. **Sender** opens Halo and initiates a session:
   - Generates random 128-bit `SessionID` and 256-bit `RoomSecret`.
   - Generates ephemeral `ML-KEM-768` and `ML-DSA-65` keypairs.
   - Computes shareable link: `https://halo.app/#room=<SessionID>&key=<RoomSecret>`.
   - Connects to Go Signaling Relay via WebSocket and joins room `<SessionID>`.
2. **Receiver** opens the link:
   - Extracts `SessionID` and `RoomSecret` from the URL fragment (`#`).
   - Generates ephemeral `ML-KEM-768` and `ML-DSA-65` keypairs.
   - Connects to Go Signaling Relay via WebSocket and joins room `<SessionID>`.

### Phase 2: Quantum-Resistant Signaling & Handshake
1. **Sender Offer**:
   - Sends ephemeral `ML-KEM-768` public key + WebRTC SDP offer, signed with sender's `ML-DSA-65` private key.
2. **Receiver Encapsulation & Answer**:
   - Verifies sender's ML-DSA signature.
   - Encapsulates shared secret using sender's ML-KEM public key, producing ciphertext $C$ and secret $SS$.
   - Sends ciphertext $C$, receiver's ML-KEM public key, and WebRTC SDP answer, signed with receiver's ML-DSA private key.
3. **Session Key Agreement**:
   - Both peers compute:
     $$K_{\text{session}} = \text{HKDF-SHA256}(\text{ikm} = SS, \text{salt} = \text{RoomSecret}, \text{info} = \text{"halo-v1-session"})$$
   - Both peers generate human-readable **Short Authentication String (SAS)** derived from $K_{\text{session}}$.
4. **URL Scrubbing**:
   - Browsers immediately strip the hash fragment (`window.history.replaceState`) to prevent leakage.

### Phase 3: Direct WebRTC Data Channel Transfer
1. **Connection**: Peers establish direct P2P SCTP connection (using STUN/TURN for NAT traversal).
2. **Manifest Exchange**: Sender transmits encrypted `SessionManifest` frame (file names, sizes, relative paths, BLAKE3 hashes).
3. **Chunk Streaming & Flow Control**:
   - Sender streams files in bounded 64 KiB chunks.
   - Each chunk is encrypted in Rust/Wasm via AES-256-GCM.
   - Sender monitors `dataChannel.bufferedAmount`. If buffer exceeds 1 MiB, reading and encryption pause until `bufferedamountlow` fires.
4. **Direct-to-Disk Sink**:
   - Receiver decrypts each chunk in Wasm, verifies AES-GCM tag, updates rolling BLAKE3 hasher, and writes directly to disk using the File System Access API stream (`FileSystemWritableFileStream`).
5. **Completion & Checkpoint**:
   - Receiver validates final BLAKE3 hash against manifest.
   - Receiver sends authenticated `TransferComplete` wire frame.
6. **Zeroization & Teardown**:
   - Both peers zeroize keys in memory, close WebRTC data channels, notify signaling relay, and transition state machine to `Completed`.

---

## 6. Wire Framing Format

All communications over the WebRTC DataChannel use a strongly-typed binary wire frame:

```
 0                   1                   2                   3
 0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0 1
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|  Tag (1 Byte) |                  Reserved                     |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                     Sequence Number (4 Bytes)                 |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                     Payload Length (4 Bytes)                  |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                                                               |
|             Ciphertext Payload (AES-256-GCM Encrypted)         |
|                                                               |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
|                    GCM Auth Tag (16 Bytes)                    |
+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
```

### Frame Message Tags
- `0x01` - `Manifest`: Encrypted JSON metadata of transfer batch.
- `0x02` - `ChunkData`: Encrypted 64 KiB file slice.
- `0x03` - `CheckpointAck`: Acknowledgment of chunk sequence for resumption.
- `0x04` - `TransferComplete`: Receiver confirmation of successful disk commit and BLAKE3 verification.
- `0x05` - `Cancel`: Immediate abort and zeroization signal.

---

## 7. Tech Stack & Repository Layout

| Component | Technology | Directory | Responsibility |
| :--- | :--- | :--- | :--- |
| **Core Protocol Engine** | Rust (WebAssembly) | `crates/halo-core` | State machine, ML-KEM, ML-DSA, AES-GCM, BLAKE3, wire codec |
| **Web Application UI** | Next.js 15, TypeScript | `apps/web` | Presentation layer, drag-and-drop UI, File System Access streaming |
| **Signaling Relay** | Go | `server/relay` | High-concurrency, in-memory WebSocket relay (zero persistence) |

---

## 8. Domain Glossary & Architecture Decisions

For canonical terminology and formal architectural records:
- **Glossary**: [`GLOSSARY.md`](./GLOSSARY.md)
- **ADR-0001**: [`docs/adr/0001-application-layer-pqc.md`](./docs/adr/0001-application-layer-pqc.md) (Application-Layer PQC over WebRTC)
- **ADR-0002**: [`docs/adr/0002-hybrid-kdf-room-secret-binding.md`](./docs/adr/0002-hybrid-kdf-room-secret-binding.md) (Hybrid KDF Room Secret Binding)
- **ADR-0003**: [`docs/adr/0003-reliable-sctp-transport.md`](./docs/adr/0003-reliable-sctp-transport.md) (Reliable SCTP Transport & Flow Control)
- **ADR-0004**: [`docs/adr/0004-rust-first-session-state-machine.md`](./docs/adr/0004-rust-first-session-state-machine.md) (Rust-First Session State Machine)
