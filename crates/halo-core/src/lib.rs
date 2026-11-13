//! Halo Core: Post-Quantum Cryptographic Protocol Engine

pub mod crypto;
pub mod error;
pub mod handshake;
pub mod kdf;
pub mod sas;
pub mod transcript;

pub use error::CryptoError;
pub use handshake::{
    HandshakeAnswer, HandshakeInitiator, HandshakeOffer, HandshakeResponder, HandshakeResult,
};
pub use kdf::{derive_session_key, SessionKey, SESSION_KEY_BYTES};
pub use sas::ShortAuthenticationString;
pub use transcript::SignalingTranscript;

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
