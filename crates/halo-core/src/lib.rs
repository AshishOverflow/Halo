//! Halo Core: Post-Quantum Cryptographic Protocol Engine

pub mod cipher;
pub mod crypto;
pub mod error;
pub mod handshake;
pub mod hasher;
pub mod kdf;
pub mod manifest;
pub mod pipeline;
pub mod sas;
pub mod session;
pub mod transcript;
pub mod wasm;
pub mod wire;

pub use cipher::{ChunkCipher, CipherError, NONCE_LEN};
pub use error::CryptoError;
pub use handshake::{
    HandshakeAnswer, HandshakeInitiator, HandshakeOffer, HandshakeResponder, HandshakeResult,
};
pub use hasher::{FileHasher, HashDigest, HasherError, HASH_BYTES, HASH_HEX_LEN};
pub use kdf::{
    derive_session_key, derive_session_secrets, SessionIv, SessionKey, SESSION_IV_BYTES,
    SESSION_KEY_BYTES,
};
pub use manifest::{ManifestError, ManifestFileEntry, SessionManifest};
pub use pipeline::{
    ChunkPipelineReceiver, ChunkPipelineSender, PipelineError, ReceiverEvent, CHUNK_SIZE,
};
pub use sas::ShortAuthenticationString;
pub use session::{SessionError, SessionRole, SessionState, SessionStateMachine};
pub use transcript::SignalingTranscript;
pub use wire::{FrameTag, WireError, WireFrame, AUTH_TAG_LEN, HEADER_LEN, MIN_FRAME_LEN};

/// Protocol version identifier
pub const PROTOCOL_VERSION: &str = "halo-v1";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_protocol_version() {
        assert_eq!(PROTOCOL_VERSION, "halo-v1");
    }
}
