# Halo

**Post-quantum peer-to-peer file transfer in the browser.**

Halo sends files directly between two browsers over WebRTC. There's nothing to install and no account to create, and no server ever sees your data. Every transfer is protected by NIST's post-quantum algorithms (ML-KEM-768 and ML-DSA-65), so traffic recorded today can't be decrypted later by a quantum computer.

The protocol engine is written in Rust and compiled to WebAssembly, the web app uses Next.js, and the signaling relay is a small Go service that stores nothing.

---

## Contents

- [How it works](#how-it-works)
- [Security model](#security-model)
- [Cryptography](#cryptography)
- [Benchmarks](#benchmarks)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Testing](#testing)
- [Deployment](#deployment)
- [Documentation](#documentation)

---

## How it works

1. **The sender creates a link.** Halo generates a random session ID and a 256-bit room secret, and builds a link like `https://<host>/#room=<id>&key=<secret>`. The secret sits in the URL fragment (`#`), which browsers never send to any server.
2. **The receiver opens the link.** Both browsers join the same room on the signaling relay, which only forwards messages between them.
3. **A post-quantum handshake runs.** The peers exchange ML-KEM-768 public keys and WebRTC offers, each signed with ML-DSA-65. The session key is derived with HKDF from the ML-KEM shared secret *and* the room secret, so a relay that swaps keys still can't produce the right session key.
4. **The users compare a short code.** Both screens show the same words and emoji (a Short Authentication String) taken from the session key. If they match, nobody is in the middle.
5. **Files stream directly between browsers.** Files are split into 32 KiB chunks, encrypted with AES-256-GCM in Wasm, and sent over a reliable WebRTC DataChannel with backpressure. The receiver decrypts each chunk, writes it straight to disk through the File System Access API, and checks the whole file against its BLAKE3 hash.
6. **Keys are wiped.** When the transfer finishes, is cancelled or disconnects, all key material in Wasm memory is zeroized.

---

## Security model

| Threat | How Halo handles it |
| :--- | :--- |
| **Malicious or compromised relay** | The relay only forwards signaling messages and keeps them in memory. It never sees the room secret, so swapping keys can't give it the session key. |
| **Harvest now, decrypt later** | The session key comes from ML-KEM-768 (FIPS 203), not just the classical DTLS that WebRTC uses. |
| **Link intercepted in transit** | The peers compare the Short Authentication String before any file data is sent. |
| **Tampered or corrupted data** | Every chunk is checked by its AES-GCM tag, and the whole file is checked against its BLAKE3 hash. |
| **Key material left in memory** | Keys are new for every session and are zeroized (`zeroize` crate) at teardown. |
| **Secret left in browser history** | The URL fragment is removed with `history.replaceState` as soon as the page reads it. |

The reasoning behind each design choice is recorded in [`docs/adr/`](./docs/adr).

---

## Cryptography

| Function | Primitive | Parameters |
| :--- | :--- | :--- |
| Key encapsulation | ML-KEM (FIPS 203) | ML-KEM-768, NIST category 3 |
| Signatures | ML-DSA (FIPS 204) | ML-DSA-65, signs the signaling transcript |
| Key derivation | HKDF-SHA256 (RFC 5869) | `ikm` = ML-KEM shared secret, `salt` = room secret, `info` = `"halo-v1-session"` |
| Chunk encryption | AES-256-GCM | 12-byte nonce = session IV ‖ chunk counter, 16-byte tag |
| File integrity | BLAKE3 | Incremental 256-bit digest per file |

---

## Benchmarks

These numbers measure the Rust/Wasm engine through its TypeScript bindings in Node, with both peers in one process and no network. They show what the protocol itself costs, separate from WebRTC and network speed.

Machine: Intel Core Ultra 7 155H, Node 22.20, Windows 11. Reproduce with `pnpm bench`.

### Post-quantum handshake (100 runs)

| Step | Median | p95 |
| :--- | ---: | ---: |
| Key generation (ML-KEM-768 + ML-DSA-65, both peers) | 0.93 ms | 1.29 ms |
| Offer: sign | 0.89 ms | 2.55 ms |
| Answer: verify, encapsulate, sign | 1.33 ms | 3.48 ms |
| Finish: verify, decapsulate, HKDF, SAS | 0.57 ms | 0.96 ms |
| **Full handshake** | **4.11 ms** | **6.83 ms** |

The post-quantum handshake takes about 4 ms of compute, which is negligible next to WebRTC connection setup. It does add bytes to signaling: the offer is **8.7 KB** and the answer **10.2 KB** (excluding SDP), mostly ML-DSA-65 keys and signatures sent through the relay.

### Encrypted chunk pipeline (256 MiB per run)

| Chunk size | Sender: encrypt | Both sides: encrypt + decrypt + BLAKE3 | Wire overhead |
| :--- | ---: | ---: | ---: |
| 16 KiB | 30 MiB/s | 14 MiB/s | 28 B (0.17%) |
| **32 KiB (app default)** | **31 MiB/s** | **14 MiB/s** | **28 B (0.09%)** |
| 64 KiB | 31 MiB/s | 13 MiB/s | 28 B (0.04%) |

BLAKE3 alone runs at **481 MiB/s**, so nearly all the time goes to AES-GCM. Wasm has no access to the CPU's AES instructions, so the `aes-gcm` crate falls back to a constant-time software implementation. In a real transfer each peer does only its own half, which means the engine caps transfers at roughly **30 MiB/s** per direction. That's faster than most internet connections, but it would limit fast LAN transfers.

### Memory while streaming 1 GiB

| Measure | Value |
| :--- | ---: |
| Data streamed through encrypt, decrypt and BLAKE3 | 1,024 MiB |
| Process RSS at start → halfway → end | 59 → 79 → 56 MiB |
| Peak growth over baseline | **26 MiB** |

Memory stays flat no matter how big the file is: chunks are processed and released one at a time, and BLAKE3 hashes incrementally. In the browser, the File System Access API sink keeps this property all the way to disk.

### Wasm binary

| Format | Size |
| :--- | ---: |
| Raw | 485 KiB |
| gzip | 144 KiB |
| brotli | 109 KiB |

---

## Architecture

```
            ┌──────────────────────────────────────────────┐
            │              Next.js web app                 │
            │   drag and drop, SAS dialog, progress, disk  │
            └──────────────────────┬───────────────────────┘
                                   │ TypeScript bindings (@halo/core)
            ┌──────────────────────▼───────────────────────┐
            │         crates/halo-core  (Rust → Wasm)      │
            │  session state machine · ML-KEM · ML-DSA     │
            │  AES-256-GCM · BLAKE3 · wire codec · zeroize │
            └──────────┬───────────────────────┬───────────┘
                       │                       │
         signed signaling (JSON)     encrypted binary frames
                       │                       │
            ┌──────────▼─────────┐   ┌─────────▼──────────────┐
            │   Go relay         │   │  WebRTC DataChannel    │
            │   untrusted,       │   │  reliable, ordered,    │
            │   in-memory only   │   │  peer to peer          │
            └────────────────────┘   └────────────────────────┘
```

| Path | Language | Role |
| :--- | :--- | :--- |
| [`crates/halo-core`](./crates/halo-core) | Rust → Wasm | Session state machine, post-quantum handshake, chunk encryption, wire frames, hashing, zeroization |
| [`packages/core`](./packages/core) | TypeScript | `@halo/core`: Wasm loader, session bindings, signaling client, WebRTC adapter, flow control |
| [`apps/web`](./apps/web) | Next.js 15, React 19, Tailwind | The web app: file picker, share link, SAS check, transfer dashboard, disk sink |
| [`server/relay`](./server/relay) | Go | WebSocket signaling relay with in-memory rooms and no persistence |
| [`examples`](./examples) | Node | Runnable demos of the Wasm session and a full WebRTC transfer |
| [`scripts`](./scripts) | Node | Wasm build, cross-language test runner, benchmark |

---

## Getting started

### Prerequisites

- Node.js 20+ and pnpm 9+
- Rust 1.80+ with the `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`)
- Go 1.22+

### Run locally

```bash
pnpm install
pnpm build:core                 # compile the Rust engine to Wasm
cd server/relay && go run ./cmd  # start the signaling relay (separate terminal)
pnpm dev                        # start the web app at http://localhost:3000
```

Open the app, choose a file, and open the share link in a second browser window or on another device.

### Try the engine without a browser

```bash
pnpm demo           # full post-quantum session in Wasm, step by step
pnpm demo:webrtc    # real WebRTC transfer between two peers through the relay
pnpm bench          # the benchmarks above
```

### Commands

| Command | What it does |
| :--- | :--- |
| `pnpm test` | Run every test suite (Rust, Wasm bindings, Go, web) |
| `pnpm test:core` | Rust tests (`cargo test`) |
| `pnpm test:wasm` | `@halo/core` binding and WebRTC tests |
| `pnpm test:relay` | Go relay tests |
| `pnpm test:web` | Web app tests |
| `pnpm build:core` | Build the Wasm engine |
| `pnpm build` | Production build of the web app |
| `pnpm typecheck` / `pnpm lint` | Type check and lint the web app |
| `pnpm bench` | Run the engine benchmarks |

---

## Testing

The project has 90+ tests across three languages:

- **Rust** (`crates/halo-core/tests`): ML-KEM and ML-DSA, the handshake and its serialization, KDF and SAS, AES-GCM cipher, wire frames, manifest, BLAKE3, session state machine, zeroization, and a full pipeline loopback.
- **TypeScript** (`packages/core/tests`): session bindings, signaling, flow control, and full WebRTC transfers between two peers using `werift`.
- **Go** (`server/relay`): WebSocket upgrade, two-way forwarding, rejecting a third client, disconnect cleanup, inactivity expiry, and buffering messages until the peer joins.
- **Web** (`apps/web`): components, URL secret handling, disk sink, the transfer hook, and a full transfer from start to finish.

---

## Deployment

- **Relay:** Docker on Render, Railway or Fly.io, using [`render.yaml`](./render.yaml), [`server/relay/Dockerfile`](./server/relay/Dockerfile) or [`server/relay/fly.toml`](./server/relay/fly.toml).
- **Web app:** Vercel, using [`vercel.json`](./vercel.json). Set `NEXT_PUBLIC_RELAY_URL=wss://<relay-host>/ws`, and optionally `NEXT_PUBLIC_TURN_URL`, `NEXT_PUBLIC_TURN_USERNAME` and `NEXT_PUBLIC_TURN_CREDENTIAL` for peers behind strict NATs.

The full guide is in [`docs/deployment.md`](./docs/deployment.md).

---

## Documentation

- [`Halo.md`](./Halo.md): full protocol specification, including the wire frame layout and message tags
- [`GLOSSARY.md`](./GLOSSARY.md): project terminology
- [`docs/adr/`](./docs/adr): architecture decision records
  - [0001](./docs/adr/0001-application-layer-pqc.md) post-quantum crypto at the application layer, on top of WebRTC
  - [0002](./docs/adr/0002-hybrid-kdf-room-secret-binding.md) binding the room secret into the KDF
  - [0003](./docs/adr/0003-reliable-sctp-transport.md) reliable SCTP transport and flow control
  - [0004](./docs/adr/0004-rust-first-session-state-machine.md) the session state machine lives in Rust
