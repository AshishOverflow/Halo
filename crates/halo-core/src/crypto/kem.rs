use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use fips203::ml_kem_768;
use fips203::traits::{Decaps, Encaps, KeyGen, SerDes};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::error::CryptoError;

pub const KEM_PUBLIC_KEY_BYTES: usize = 1184;
pub const KEM_CIPHERTEXT_BYTES: usize = 1088;
pub const SHARED_SECRET_BYTES: usize = 32;

/// ML-KEM-768 public key (encapsulation key).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KemPublicKey {
    bytes: [u8; KEM_PUBLIC_KEY_BYTES],
}

impl KemPublicKey {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CryptoError> {
        if bytes.len() != KEM_PUBLIC_KEY_BYTES {
            return Err(CryptoError::InvalidKeyLength {
                expected: KEM_PUBLIC_KEY_BYTES,
                actual: bytes.len(),
            });
        }
        let mut arr = [0u8; KEM_PUBLIC_KEY_BYTES];
        arr.copy_from_slice(bytes);
        // Validate key bytes by attempting to deserialize with fips203
        ml_kem_768::EncapsKey::try_from_bytes(arr)
            .map_err(|e| CryptoError::KeyGenError(format!("{e:?}")))?;
        Ok(Self { bytes: arr })
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }

    pub fn encapsulate(&self) -> Result<(KemCiphertext, SharedSecret), CryptoError> {
        let encaps_key = ml_kem_768::EncapsKey::try_from_bytes(self.bytes)
            .map_err(|e| CryptoError::EncapsulationError(format!("{e:?}")))?;

        let (ss, ct) = encaps_key
            .try_encaps()
            .map_err(|e| CryptoError::EncapsulationError(format!("{e:?}")))?;

        Ok((
            KemCiphertext {
                bytes: ct.into_bytes(),
            },
            SharedSecret {
                bytes: ss.into_bytes(),
            },
        ))
    }
}

impl Serialize for KemPublicKey {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&BASE64.encode(self.bytes))
    }
}

impl<'de> Deserialize<'de> for KemPublicKey {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let s = String::deserialize(deserializer)?;
        let bytes = BASE64.decode(s).map_err(serde::de::Error::custom)?;
        KemPublicKey::from_bytes(&bytes).map_err(serde::de::Error::custom)
    }
}

/// ML-KEM-768 private key (decapsulation key).
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct KemPrivateKey {
    inner: ml_kem_768::DecapsKey,
}

impl KemPrivateKey {
    pub fn decapsulate(&self, ciphertext: &KemCiphertext) -> Result<SharedSecret, CryptoError> {
        let ct = ml_kem_768::CipherText::try_from_bytes(ciphertext.bytes)
            .map_err(|e| CryptoError::DecapsulationError(format!("{e:?}")))?;

        let ss = self
            .inner
            .try_decaps(&ct)
            .map_err(|e| CryptoError::DecapsulationError(format!("{e:?}")))?;

        Ok(SharedSecret {
            bytes: ss.into_bytes(),
        })
    }
}

/// ML-KEM-768 keypair.
pub struct KemKeyPair {
    public_key: KemPublicKey,
    private_key: KemPrivateKey,
}

impl KemKeyPair {
    pub fn generate() -> Result<Self, CryptoError> {
        let (ek, dk) = ml_kem_768::KG::try_keygen()
            .map_err(|e| CryptoError::KeyGenError(format!("{e:?}")))?;

        Ok(Self {
            public_key: KemPublicKey {
                bytes: ek.into_bytes(),
            },
            private_key: KemPrivateKey { inner: dk },
        })
    }

    pub fn public_key(&self) -> KemPublicKey {
        self.public_key.clone()
    }

    pub fn private_key(&self) -> &KemPrivateKey {
        &self.private_key
    }

    pub fn private_key_cloned(&self) -> KemPrivateKey {
        self.private_key.clone()
    }
}

/// ML-KEM-768 ciphertext.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KemCiphertext {
    bytes: [u8; KEM_CIPHERTEXT_BYTES],
}

impl KemCiphertext {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CryptoError> {
        if bytes.len() != KEM_CIPHERTEXT_BYTES {
            return Err(CryptoError::InvalidCiphertextLength {
                expected: KEM_CIPHERTEXT_BYTES,
                actual: bytes.len(),
            });
        }
        let mut arr = [0u8; KEM_CIPHERTEXT_BYTES];
        arr.copy_from_slice(bytes);
        // Validate by deserializing
        ml_kem_768::CipherText::try_from_bytes(arr)
            .map_err(|e| CryptoError::DecapsulationError(format!("{e:?}")))?;
        Ok(Self { bytes: arr })
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }
}

impl Serialize for KemCiphertext {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&BASE64.encode(self.bytes))
    }
}

impl<'de> Deserialize<'de> for KemCiphertext {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let s = String::deserialize(deserializer)?;
        let bytes = BASE64.decode(s).map_err(serde::de::Error::custom)?;
        KemCiphertext::from_bytes(&bytes).map_err(serde::de::Error::custom)
    }
}

/// Derived 256-bit shared secret with automatic zeroization on drop.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct SharedSecret {
    bytes: [u8; SHARED_SECRET_BYTES],
}

impl SharedSecret {
    pub fn from_bytes(bytes: [u8; SHARED_SECRET_BYTES]) -> Self {
        Self { bytes }
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }
}
