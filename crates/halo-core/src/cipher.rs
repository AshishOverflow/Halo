//! Authenticated chunk encryption and decryption using AES-256-GCM.
//!
//! Nonces are strictly deterministic 12-byte vectors:
//! `SessionIV (8 bytes) || SequenceNumber (4 bytes BE)`.
//! The 12-byte Wire Frame header is authenticated as Additional Authenticated Data (AAD)
//! to prevent tampering with frame tags, sequence numbers, or payload lengths.
//!
//! Plaintext buffers returned from decryption are wrapped in `Zeroizing` to ensure
//! memory scrubbing upon drop.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use thiserror::Error;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::kdf::{SessionIv, SessionKey, SESSION_IV_BYTES};
use crate::wire::{FrameTag, WireFrame, AUTH_TAG_LEN};

pub const NONCE_LEN: usize = 12;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CipherError {
    #[error("AES-GCM encryption failed: {0}")]
    EncryptionError(String),

    #[error("AES-GCM authentication or decryption failed")]
    AuthenticationFailed,
}

/// AES-256-GCM cipher managing chunk encryption and decryption.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct ChunkCipher {
    session_key: SessionKey,
    session_iv: SessionIv,
}

impl ChunkCipher {
    /// Creates a new `ChunkCipher` from an authenticated session key and session IV.
    pub fn new(session_key: &SessionKey, session_iv: &SessionIv) -> Self {
        Self {
            session_key: session_key.clone(),
            session_iv: session_iv.clone(),
        }
    }

    /// Accessor for the session key.
    pub fn session_key(&self) -> &SessionKey {
        &self.session_key
    }

    /// Accessor for the session IV.
    pub fn session_iv(&self) -> &SessionIv {
        &self.session_iv
    }

    /// Derives the deterministic 12-byte nonce:
    /// `SessionIV (8 bytes) || SequenceNumber (4 bytes BE)`.
    pub fn build_nonce(session_iv: &SessionIv, sequence_number: u32) -> [u8; NONCE_LEN] {
        let mut nonce = [0u8; NONCE_LEN];
        nonce[..SESSION_IV_BYTES].copy_from_slice(session_iv.as_bytes());
        nonce[SESSION_IV_BYTES..].copy_from_slice(&sequence_number.to_be_bytes());
        nonce
    }

    /// Encrypts plaintext and returns an authenticated `WireFrame`.
    /// The 12-byte header is authenticated via AAD.
    pub fn encrypt_frame(
        &self,
        tag: FrameTag,
        sequence_number: u32,
        plaintext: &[u8],
    ) -> Result<WireFrame, CipherError> {
        let header = WireFrame::build_header(tag, sequence_number, plaintext.len() as u32);
        let nonce_bytes = Self::build_nonce(&self.session_iv, sequence_number);
        let nonce = Nonce::from_slice(&nonce_bytes);

        let gcm_key = Key::<Aes256Gcm>::from_slice(self.session_key.as_bytes());
        let cipher = Aes256Gcm::new(gcm_key);

        let payload = Payload {
            msg: plaintext,
            aad: &header,
        };

        let mut ciphertext_and_tag = cipher
            .encrypt(nonce, payload)
            .map_err(|e| CipherError::EncryptionError(e.to_string()))?;

        if ciphertext_and_tag.len() < AUTH_TAG_LEN {
            return Err(CipherError::EncryptionError("Missing auth tag".into()));
        }

        let tag_offset = ciphertext_and_tag.len() - AUTH_TAG_LEN;
        let mut auth_tag = [0u8; AUTH_TAG_LEN];
        auth_tag.copy_from_slice(&ciphertext_and_tag[tag_offset..]);
        ciphertext_and_tag.truncate(tag_offset);

        Ok(WireFrame {
            tag,
            sequence_number,
            payload: ciphertext_and_tag,
            auth_tag,
        })
    }

    /// Decrypts a `WireFrame` and verifies the AES-256-GCM authentication tag and header AAD.
    /// Returns the decrypted plaintext wrapped in a `Zeroizing` container.
    pub fn decrypt_frame(&self, frame: &WireFrame) -> Result<Zeroizing<Vec<u8>>, CipherError> {
        let header = frame.header_bytes();
        let nonce_bytes = Self::build_nonce(&self.session_iv, frame.sequence_number);
        let nonce = Nonce::from_slice(&nonce_bytes);

        let gcm_key = Key::<Aes256Gcm>::from_slice(self.session_key.as_bytes());
        let cipher = Aes256Gcm::new(gcm_key);

        let mut ciphertext_and_tag =
            Vec::with_capacity(frame.payload.len() + frame.auth_tag.len());
        ciphertext_and_tag.extend_from_slice(&frame.payload);
        ciphertext_and_tag.extend_from_slice(&frame.auth_tag);

        let payload = Payload {
            msg: &ciphertext_and_tag,
            aad: &header,
        };

        let decrypted = cipher
            .decrypt(nonce, payload)
            .map_err(|_| CipherError::AuthenticationFailed)?;

        Ok(Zeroizing::new(decrypted))
    }
}
