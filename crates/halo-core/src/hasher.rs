//! Incremental BLAKE3 whole-file streaming hasher.
//!
//! Provides chunk-by-chunk hashing for verifying reassembled file integrity
//! against the expected manifest digests without buffering whole files in memory.

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const HASH_BYTES: usize = 32;
pub const HASH_HEX_LEN: usize = 64;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum HasherError {
    #[error("Invalid hex digest length: expected {expected}, got {actual}")]
    InvalidHexLength { expected: usize, actual: usize },

    #[error("Invalid hex character: {0}")]
    InvalidHexCharacter(char),
}

/// A 256-bit BLAKE3 digest.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct HashDigest([u8; HASH_BYTES]);

impl HashDigest {
    pub fn from_bytes(bytes: [u8; HASH_BYTES]) -> Self {
        Self(bytes)
    }

    pub fn as_bytes(&self) -> &[u8; HASH_BYTES] {
        &self.0
    }

    /// Converts the 32-byte digest into a 64-character lowercase hexadecimal string.
    pub fn to_hex(&self) -> String {
        let mut hex = String::with_capacity(HASH_HEX_LEN);
        for byte in self.0 {
            use std::fmt::Write;
            write!(&mut hex, "{:02x}", byte).unwrap();
        }
        hex
    }

    /// Parses a 64-character hexadecimal string into a `HashDigest`.
    pub fn from_hex(hex: &str) -> Result<Self, HasherError> {
        if hex.len() != HASH_HEX_LEN {
            return Err(HasherError::InvalidHexLength {
                expected: HASH_HEX_LEN,
                actual: hex.len(),
            });
        }

        let mut bytes = [0u8; HASH_BYTES];
        for i in 0..HASH_BYTES {
            let high = hex.as_bytes()[2 * i];
            let low = hex.as_bytes()[2 * i + 1];
            let h = from_hex_digit(high as char)?;
            let l = from_hex_digit(low as char)?;
            bytes[i] = (h << 4) | l;
        }

        Ok(Self(bytes))
    }
}

fn from_hex_digit(c: char) -> Result<u8, HasherError> {
    match c {
        '0'..='9' => Ok(c as u8 - b'0'),
        'a'..='f' => Ok(c as u8 - b'a' + 10),
        'A'..='F' => Ok(c as u8 - b'A' + 10),
        _ => Err(HasherError::InvalidHexCharacter(c)),
    }
}

/// Incremental BLAKE3 hasher for streaming data directly to disk.
pub struct FileHasher {
    hasher: blake3::Hasher,
    bytes_hashed: u64,
}

impl Default for FileHasher {
    fn default() -> Self {
        Self::new()
    }
}

impl FileHasher {
    pub fn new() -> Self {
        Self {
            hasher: blake3::Hasher::new(),
            bytes_hashed: 0,
        }
    }

    /// Updates the rolling BLAKE3 digest with an incoming plaintext chunk.
    pub fn update(&mut self, chunk: &[u8]) {
        self.hasher.update(chunk);
        self.bytes_hashed += chunk.len() as u64;
    }

    /// Total count of plaintext bytes absorbed into the hasher.
    pub fn bytes_hashed(&self) -> u64 {
        self.bytes_hashed
    }

    /// Finalizes and returns the 256-bit BLAKE3 digest.
    pub fn finalize(&self) -> HashDigest {
        let output = self.hasher.finalize();
        HashDigest(*output.as_bytes())
    }

    /// Verifies the current finalized digest against an expected hex string.
    pub fn verify_hex(&self, expected_hex: &str) -> bool {
        if let Ok(expected) = HashDigest::from_hex(expected_hex) {
            self.finalize() == expected
        } else {
            false
        }
    }

    /// Verifies the current finalized digest against an expected 32-byte array.
    pub fn verify_bytes(&self, expected: &[u8; HASH_BYTES]) -> bool {
        self.finalize().as_bytes() == expected
    }
}
