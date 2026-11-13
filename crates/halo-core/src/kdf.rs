use hkdf::Hkdf;
use sha2::Sha256;
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::crypto::SharedSecret;
use crate::error::CryptoError;

pub const SESSION_KEY_BYTES: usize = 32;
pub const SESSION_IV_BYTES: usize = 8;
pub const HALO_KDF_INFO: &[u8] = b"halo-v1-session";

/// Derived 256-bit AES-256-GCM session key bound to the out-of-band Room Secret.
#[derive(Clone, Zeroize, ZeroizeOnDrop, PartialEq, Eq)]
pub struct SessionKey {
    bytes: [u8; SESSION_KEY_BYTES],
}

impl SessionKey {
    pub fn from_bytes(bytes: [u8; SESSION_KEY_BYTES]) -> Self {
        Self { bytes }
    }

    pub fn as_bytes(&self) -> &[u8; SESSION_KEY_BYTES] {
        &self.bytes
    }
}

/// Derived 64-bit (8-byte) session IV prefix for AES-256-GCM nonce derivation.
#[derive(Clone, Zeroize, ZeroizeOnDrop, PartialEq, Eq, Debug)]
pub struct SessionIv {
    bytes: [u8; SESSION_IV_BYTES],
}

impl SessionIv {
    pub fn from_bytes(bytes: [u8; SESSION_IV_BYTES]) -> Self {
        Self { bytes }
    }

    pub fn as_bytes(&self) -> &[u8; SESSION_IV_BYTES] {
        &self.bytes
    }
}

/// Derives both the 256-bit session key and 8-byte session IV prefix using HKDF-SHA256:
/// `K_session || SessionIV = HKDF-SHA256(ikm = SS_ML-KEM, salt = RoomSecret, info = "halo-v1-session")`
pub fn derive_session_secrets(
    shared_secret: &SharedSecret,
    room_secret: &[u8],
) -> Result<(SessionKey, SessionIv), CryptoError> {
    let hk = Hkdf::<Sha256>::new(Some(room_secret), shared_secret.as_bytes());
    let mut okm = [0u8; SESSION_KEY_BYTES + SESSION_IV_BYTES];
    hk.expand(HALO_KDF_INFO, &mut okm)
        .map_err(|e| CryptoError::KdfError(format!("{e:?}")))?;

    let mut key_bytes = [0u8; SESSION_KEY_BYTES];
    key_bytes.copy_from_slice(&okm[..SESSION_KEY_BYTES]);

    let mut iv_bytes = [0u8; SESSION_IV_BYTES];
    iv_bytes.copy_from_slice(&okm[SESSION_KEY_BYTES..]);

    // Zeroize okm intermediate buffer
    okm.zeroize();

    Ok((
        SessionKey { bytes: key_bytes },
        SessionIv { bytes: iv_bytes },
    ))
}

/// Derives the 256-bit session key using HKDF-SHA256 according to the Halo specification:
/// `K_session = HKDF-SHA256(ikm = SS_ML-KEM, salt = RoomSecret, info = "halo-v1-session")`
pub fn derive_session_key(
    shared_secret: &SharedSecret,
    room_secret: &[u8],
) -> Result<SessionKey, CryptoError> {
    let (key, _iv) = derive_session_secrets(shared_secret, room_secret)?;
    Ok(key)
}
