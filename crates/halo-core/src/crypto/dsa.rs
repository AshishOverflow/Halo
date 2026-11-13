use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use fips204::ml_dsa_65;
use fips204::traits::{KeyGen, SerDes, Signer, Verifier};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::error::CryptoError;

pub const DSA_PUBLIC_KEY_BYTES: usize = 1952;
pub const DSA_SIGNATURE_BYTES: usize = 3309;

/// Domain separator context for ML-DSA-65 signatures in Halo
pub const HALO_SIG_CONTEXT: &[u8] = b"halo-v1";

/// ML-DSA-65 public key (verification key).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SigPublicKey {
    bytes: [u8; DSA_PUBLIC_KEY_BYTES],
}

impl SigPublicKey {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CryptoError> {
        if bytes.len() != DSA_PUBLIC_KEY_BYTES {
            return Err(CryptoError::InvalidKeyLength {
                expected: DSA_PUBLIC_KEY_BYTES,
                actual: bytes.len(),
            });
        }
        let mut arr = [0u8; DSA_PUBLIC_KEY_BYTES];
        arr.copy_from_slice(bytes);
        // Validate public key format via fips204
        ml_dsa_65::PublicKey::try_from_bytes(arr)
            .map_err(|e| CryptoError::KeyGenError(format!("{e:?}")))?;
        Ok(Self { bytes: arr })
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }

    pub fn verify(&self, message: &[u8], signature: &Signature) -> Result<bool, CryptoError> {
        let pk = ml_dsa_65::PublicKey::try_from_bytes(self.bytes)
            .map_err(|e| CryptoError::KeyGenError(format!("{e:?}")))?;

        Ok(pk.verify(message, &signature.bytes, HALO_SIG_CONTEXT))
    }
}

impl Serialize for SigPublicKey {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&BASE64.encode(self.bytes))
    }
}

impl<'de> Deserialize<'de> for SigPublicKey {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let s = String::deserialize(deserializer)?;
        let bytes = BASE64.decode(s).map_err(serde::de::Error::custom)?;
        SigPublicKey::from_bytes(&bytes).map_err(serde::de::Error::custom)
    }
}

/// ML-DSA-65 private key (signing key).
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct SigPrivateKey {
    inner: ml_dsa_65::PrivateKey,
}

impl SigPrivateKey {
    pub fn sign(&self, message: &[u8]) -> Result<Signature, CryptoError> {
        let sig_bytes = self
            .inner
            .try_sign(message, HALO_SIG_CONTEXT)
            .map_err(|e| CryptoError::SigningError(format!("{e:?}")))?;

        Ok(Signature { bytes: sig_bytes })
    }
}

/// ML-DSA-65 keypair.
pub struct SigKeyPair {
    public_key: SigPublicKey,
    private_key: SigPrivateKey,
}

impl SigKeyPair {
    pub fn generate() -> Result<Self, CryptoError> {
        let (pk, sk) = ml_dsa_65::KG::try_keygen()
            .map_err(|e| CryptoError::KeyGenError(format!("{e:?}")))?;

        Ok(Self {
            public_key: SigPublicKey {
                bytes: pk.into_bytes(),
            },
            private_key: SigPrivateKey { inner: sk },
        })
    }

    pub fn public_key(&self) -> SigPublicKey {
        self.public_key.clone()
    }

    pub fn private_key(&self) -> &SigPrivateKey {
        &self.private_key
    }

    pub fn private_key_cloned(&self) -> SigPrivateKey {
        self.private_key.clone()
    }
}

/// ML-DSA-65 digital signature.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Signature {
    bytes: [u8; DSA_SIGNATURE_BYTES],
}

impl Signature {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CryptoError> {
        if bytes.len() != DSA_SIGNATURE_BYTES {
            return Err(CryptoError::InvalidSignatureLength {
                expected: DSA_SIGNATURE_BYTES,
                actual: bytes.len(),
            });
        }
        let mut arr = [0u8; DSA_SIGNATURE_BYTES];
        arr.copy_from_slice(bytes);
        Ok(Self { bytes: arr })
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }
}

impl Serialize for Signature {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&BASE64.encode(self.bytes))
    }
}

impl<'de> Deserialize<'de> for Signature {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let s = String::deserialize(deserializer)?;
        let bytes = BASE64.decode(s).map_err(serde::de::Error::custom)?;
        Signature::from_bytes(&bytes).map_err(serde::de::Error::custom)
    }
}
