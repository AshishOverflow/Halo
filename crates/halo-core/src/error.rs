use thiserror::Error;

/// Core cryptographic and protocol errors for Halo.
#[derive(Debug, Error)]
pub enum CryptoError {
    #[error("Key generation failed: {0}")]
    KeyGenError(String),

    #[error("Encapsulation failed: {0}")]
    EncapsulationError(String),

    #[error("Decapsulation failed: {0}")]
    DecapsulationError(String),

    #[error("Signing failed: {0}")]
    SigningError(String),

    #[error("Signature verification failed")]
    SignatureVerificationFailed,

    #[error("Invalid key size: expected {expected}, got {actual}")]
    InvalidKeyLength { expected: usize, actual: usize },

    #[error("Invalid ciphertext length: expected {expected}, got {actual}")]
    InvalidCiphertextLength { expected: usize, actual: usize },

    #[error("Invalid signature length: expected {expected}, got {actual}")]
    InvalidSignatureLength { expected: usize, actual: usize },

    #[error("Key derivation failed: {0}")]
    KdfError(String),

    #[error("Protocol error: {0}")]
    ProtocolError(String),
}
