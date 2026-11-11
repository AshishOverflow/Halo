# Halo

**A simple PQC-secured peer-to-peer file transfer protocol.**

## Overview

Halo is a decentralized file-sharing web application. Before any WebRTC data channel is opened, the signaling server establishes a quantum-secure tunnel using post-quantum cryptography:

- **ML-KEM (Kyber)** for key encapsulation
- **ML-DSA (Dilithium)** for digital signatures

Files are then transferred directly between peers over WebRTC data channels, with every chunk encrypted in the browser using a key derived from the post-quantum exchange.

## Tech Stack

| Layer | Technology | Role |
|-------|------------|------|
| Core engine | **Rust** | Cryptographic engine and WebRTC data channels |
| Browser runtime | **WebAssembly** | Rust PQC logic compiled to run in the browser |
| Signaling server | **Go** | High-concurrency signaling server |
| Frontend | **Next.js** | Web application UI |

## Technical Challenges

WebRTC normally relies on standard DTLS, which is not post-quantum secure. Halo addresses this by:

1. Intercepting the signaling phase to exchange PQC public keys.
2. Deriving a shared **AES-256-GCM** secret via ML-KEM.
3. Manually encrypting file chunks in the browser via WebAssembly before streaming them over standard WebRTC data channels.