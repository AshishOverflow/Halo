# 03: Core Post-Quantum Handshake Engine

**What to build:** An in-memory post-quantum key agreement engine where two peers exchange ephemeral ML-KEM-768 keys, sign their negotiation transcript with ML-DSA-65, derive an authenticated AES-256-GCM session key bound to an out-of-band Room Secret via HKDF-SHA256, and produce matching Short Authentication Strings (SAS).

**Blocked by:** 01 (Monorepo Workspace & Build Scaffolding)

**Status:** ready-for-agent

- [ ] Ephemeral key generation for ML-KEM-768 and ML-DSA-65 in Rust (`crates/halo-core`).
- [ ] Digital signature generation and verification over the canonical Signaling Transcript using ML-DSA-65.
- [ ] ML-KEM-768 encapsulation and decapsulation deriving a 256-bit shared secret.
- [ ] Hybrid HKDF-SHA256 key derivation combining the ML-KEM shared secret with the out-of-band Room Secret to produce the session key.
- [ ] Human-readable Short Authentication String (SAS) generation (emoji / word sequence) computed from the derived session key.
- [ ] End-to-end Rust loopback test running two peers through the complete handshake without network mocks, proving derived session keys and SAS match byte-for-byte.
