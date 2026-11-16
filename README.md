# Halo

**A simple, high-performance, post-quantum-secured peer-to-peer file transfer protocol and web application.**

---

## Architecture Overview

Halo operates as a monorepo consisting of three primary workspaces:

1. **`crates/halo-core`**: The standalone cryptographic and wire protocol engine written in Rust, compiled natively and to WebAssembly (`wasm-pack`).
2. **`server/relay`**: An untrusted, zero-persistence, high-concurrency WebSocket signaling relay written in Go.
3. **`apps/web`**: A responsive web application presentation shell built with Next.js 15 (App Router), React 19, TypeScript, and Tailwind CSS.

For the detailed technical architecture, cryptographic specification, and wire framing format, refer to [`Halo.md`](./Halo.md) and [`GLOSSARY.md`](./GLOSSARY.md).

---

## Workspace Structure

```
.
├── Cargo.toml                  # Root Cargo workspace manifest
├── pnpm-workspace.yaml         # Root pnpm workspace configuration
├── package.json                # Root orchestration scripts
├── apps/
│   └── web/                    # Next.js 15 presentation layer
├── crates/
│   └── halo-core/              # Rust post-quantum engine & state machine
├── server/
│   └── relay/                  # Go signaling relay
├── docs/                       # Architecture Decision Records (ADRs) & agent docs
└── scripts/                    # Monorepo cross-platform orchestration scripts
```

---

## Prerequisites

- **Node.js**: v20+ (tested with v22+)
- **pnpm**: v9+ (v12 supported)
- **Rust / Cargo**: 1.80+ (tested with 1.99+)
- **Go**: 1.22+ (tested with 1.24+)

---

## Quickstart & Commands

### Running All Tests
To execute the comprehensive test suite across Rust, Go, and Next.js:
```bash
pnpm test
```

### Individual Workspace Commands

| Workspace | Target | Command |
| :--- | :--- | :--- |
| **Monorepo** | Run all tests | `pnpm test` |
| **Rust Core** | Run Rust tests | `cargo test` (or `pnpm test:core`) |
| **Go Relay** | Run Go tests | `pnpm test:relay` (or `cd server/relay && go test ./...`) |
| **Web App** | Run unit tests | `pnpm test:web` (or `pnpm --filter web test`) |
| **Web App** | Typecheck | `pnpm typecheck` (or `pnpm --filter web typecheck`) |
| **Web App** | Lint | `pnpm lint` (or `pnpm --filter web lint`) |
| **Web App** | Production build | `pnpm build` (or `pnpm --filter web build`) |
| **Web App** | Dev server | `pnpm dev` (or `pnpm --filter web dev`) |

---

## Public Hosting & Deployment

To deploy Halo publicly:
1. **Go Signaling Relay**: Deploy with Docker on [Render](https://render.com), [Railway](https://railway.app), or [Fly.io](https://fly.io) using [`render.yaml`](./render.yaml), [`server/relay/Dockerfile`](./server/relay/Dockerfile), or [`server/relay/fly.toml`](./server/relay/fly.toml).
2. **Next.js Web App**: Deploy to [Vercel](https://vercel.com) using [`vercel.json`](./vercel.json) and set `NEXT_PUBLIC_RELAY_URL=wss://<your-relay-host>/ws`.

See the complete step-by-step guide in [`docs/deployment.md`](./docs/deployment.md).
