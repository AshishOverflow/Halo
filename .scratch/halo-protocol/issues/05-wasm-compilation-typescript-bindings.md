# 05: WebAssembly Compilation & TypeScript Core Bindings

**What to build:** Build configuration compiling `crates/halo-core` to WebAssembly via `wasm-pack`, packaging it as an npm-compatible package (`@halo/core`) with generated TypeScript declarations, exposing the Session State Machine, reactive event listeners, and chunk processing APIs to JavaScript runtimes.

**Blocked by:** 04 (Encrypted Wire Framing & Chunk Pipeline)

**Status:** closed

- [x] `wasm-bindgen` and `wasm-pack` configuration in `crates/halo-core` targeting web / bundler environments.
- [x] Session State Machine interface exposed to TypeScript with state transition events (`Idle`, `Handshaking`, `VerifyingSAS`, `Streaming`, `Completed`, `Failed`).
- [x] Exported JavaScript/TypeScript methods for generating session parameters, processing signaling messages, encrypting/decrypting chunks, and tearing down sessions.
- [x] Package build script generating clean TypeScript `.d.ts` types consumable by the Next.js frontend.
- [x] Automated Node.js or headless browser test executing a full handshake and chunk encryption/decryption sequence through the compiled Wasm module.
