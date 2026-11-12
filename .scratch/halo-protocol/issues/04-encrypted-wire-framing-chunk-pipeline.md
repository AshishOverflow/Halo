# 04: Encrypted Wire Framing & Chunk Pipeline

**What to build:** An authenticated chunk streaming pipeline in Rust that slices files into bounded 64 KiB chunks, wraps them into typed binary Wire Frames, encrypts and authenticates each frame with AES-256-GCM using sequential nonces, computes rolling BLAKE3 whole-file verification hashes, and zeroizes memory upon completion.

**Blocked by:** 03 (Core Post-Quantum Handshake Engine)

**Status:** ready-for-agent

- [ ] Binary Wire Frame codec supporting typed tags: `Manifest` (`0x01`), `ChunkData` (`0x02`), `CheckpointAck` (`0x03`), `TransferComplete` (`0x04`), and `Cancel` (`0x05`).
- [ ] AES-256-GCM authenticated chunk encryption and decryption using deterministic 12-byte nonces (`SessionIV || SequenceNumber`).
- [ ] Session Manifest serializer and deserializer representing file names, relative paths, byte lengths, and expected BLAKE3 digests.
- [ ] Incremental BLAKE3 whole-file streaming hasher validating file reassembly before completion.
- [ ] Automatic memory zeroization (`zeroize`) of all private keys, session secrets, and plaintext buffers upon drop or termination.
- [ ] End-to-end loopback test transferring a multi-chunk payload between two virtual peers, verifying ciphertext wire frames, tag validation, and hash match.
