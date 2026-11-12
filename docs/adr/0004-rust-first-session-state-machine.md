# Rust-First Session State Machine

Managing cryptographic protocols and streaming lifecycles across React components introduces subtle state synchronization bugs, double-renders, and race conditions. Halo establishes the authoritative finite state machine (FSM) inside the standalone Rust/WebAssembly core. The Next.js frontend acts solely as a passive presentation layer that renders state events emitted across the WebAssembly boundary, ensuring the exact same protocol engine can run on CLI or mobile platforms without modification.
