# 01: Monorepo Workspace & Build Scaffolding

**What to build:** A unified monorepo development and build environment configuring the Rust Cargo workspace for the cryptographic core, the Go module for the signaling relay, and the Next.js 15 application for the frontend, with runnable test commands across all three environments.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Cargo workspace configured with a root `Cargo.toml` and `crates/halo-core` library crate that builds cleanly with `cargo test`.
- [x] Go module initialized under `server/relay` with a root `go.mod` that builds and passes tests via `go test ./...`.
- [x] Next.js 15 application configured under `apps/web` with TypeScript and Tailwind CSS that builds cleanly with `pnpm build` (or npm).
- [x] Root scripts or documentation allowing a single command to run tests across all workspaces.

## Answer

### Implementation Summary
- Configured root Cargo workspace (`Cargo.toml`) containing `crates/halo-core` library crate. `cargo test` runs and passes.
- Initialized Go module under `server/relay` (`go.mod`) with root `go.work` linking `./server/relay`. Verified tests via `go test ./...`.
- Configured Next.js 15 App Router application under `apps/web` with TypeScript, Tailwind CSS, and Vitest. Verified production compilation via `pnpm build` and unit tests via `pnpm test:web`.
- Established root `pnpm-workspace.yaml`, root `package.json` orchestration scripts (`build`, `lint`, `typecheck`, `test`), and unified cross-platform runner script `scripts/test-all.mjs` executing tests across Rust, Go, and Next.js via `pnpm test`.
