//! Session Manifest definitions and serialization.
//!
//! A Session Manifest contains metadata for all files being transferred in a Transfer Session,
//! including names, relative paths, file lengths in bytes, and expected BLAKE3 digests.

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::hasher::HashDigest;

#[derive(Debug, Error)]
pub enum ManifestError {
    #[error("Manifest JSON error: {0}")]
    JsonError(#[from] serde_json::Error),
}

/// Metadata describing a single file inside the Session Manifest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestFileEntry {
    /// Base file name (e.g. "report.pdf")
    pub name: String,
    /// Relative path within the transfer batch (e.g. "docs/report.pdf")
    pub relative_path: String,
    /// Size in bytes
    pub size: u64,
    /// Expected BLAKE3 256-bit hexadecimal digest (64 chars)
    pub blake3_hash: String,
}

impl ManifestFileEntry {
    pub fn new(name: String, relative_path: String, size: u64, blake3_hash: String) -> Self {
        Self {
            name,
            relative_path,
            size,
            blake3_hash,
        }
    }

    pub fn with_digest(name: String, relative_path: String, size: u64, digest: &HashDigest) -> Self {
        Self {
            name,
            relative_path,
            size,
            blake3_hash: digest.to_hex(),
        }
    }
}

/// Session Manifest representing all files staged for transfer in this session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionManifest {
    pub files: Vec<ManifestFileEntry>,
}

impl SessionManifest {
    pub fn new(files: Vec<ManifestFileEntry>) -> Self {
        Self { files }
    }

    /// Total transfer size across all files in bytes.
    pub fn total_size(&self) -> u64 {
        self.files.iter().map(|f| f.size).sum()
    }

    /// Total number of chunks required for the batch given a chunk size (e.g. 64 KiB).
    /// Empty files are transferred as 1 empty chunk frame.
    pub fn total_chunks(&self, chunk_size: usize) -> u64 {
        if chunk_size == 0 {
            return 0;
        }
        let chunk_size = chunk_size as u64;
        self.files
            .iter()
            .map(|f| {
                if f.size == 0 {
                    1
                } else {
                    (f.size + chunk_size - 1) / chunk_size
                }
            })
            .sum()
    }

    /// Serializes the manifest to a JSON UTF-8 byte vector.
    pub fn to_bytes(&self) -> Result<Vec<u8>, ManifestError> {
        serde_json::to_vec(self).map_err(ManifestError::JsonError)
    }

    /// Deserializes a manifest from a JSON byte slice.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, ManifestError> {
        serde_json::from_slice(bytes).map_err(ManifestError::JsonError)
    }
}
