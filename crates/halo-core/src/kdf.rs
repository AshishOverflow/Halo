use hkdf::Hkdf;
use sha2::Sha256;
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::crypto::SharedSecret;
use crate::error::CryptoError;

pub const SESSION_KEY_BYTES: usize = 32;
pub const HALO_KDF_INFO: &[u8] = b"halo-v1-session";

/// Derived 256-bit AES-256-GCM session key bound to the out-of-band Room Secret.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct SessionKey {
    bytes: [u8; SESSION_KEY_BYTES],
}

impl SessionKey {
    pub fn from_bytes(bytes: [u8; SESSION_KEY_BYTES]) -> Self {
        Self { bytes }
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }
}

/// Derives the 256-bit session key using HKDF-SHA256 according to the Halo specification:
/// `K_session = HKDF-SHA256(ikm = SS_ML-KEM, salt = RoomSecret, info = "halo-v1-session")`
pub fn derive_session_key(
    shared_secret: &SharedSecret,
    room_secret: &[u8],
) -> Result<SessionKey, CryptoError> {
    let hk = Hkdf::<Sha256>::new(Some(room_secret), shared_secret.as_bytes());
    let mut okm = [0u8; SESSION_KEY_BYTES];
    hk.expand(HALO_KDF_INFO, &mut okm)
        .map_err(|e| CryptoError::KdfError(format!("{e:?}")))?;

    Ok(SessionKey { bytes: okm })
}
