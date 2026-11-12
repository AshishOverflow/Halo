# 01: Monorepo Workspace & Build Scaffolding

**What to build:** A unified monorepo development and build environment configuring the Rust Cargo workspace for the cryptographic core, the Go module for the signaling relay, and the Next.js 15 application for the frontend, with runnable test commands across all three environments.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Cargo workspace configured with a root `Cargo.toml` and `crates/halo-core` library crate that builds cleanly with `cargo test`.
- [ ] Go module initialized under `server/relay` with a root `go.mod` that builds and passes tests via `go test ./...`.
- [ ] Next.js 15 application configured under `apps/web` with TypeScript and Tailwind CSS that builds cleanly with `pnpm build` (or npm).
- [ ] Root scripts or documentation allowing a single command to run tests across all workspaces.
