//! Binary Wire Frame codec for the Halo protocol.
//!
//! Frames follow the binary layout specified in the Halo Protocol Architecture:
//! - Bytes 0..1:   Message Tag (u8)
//! - Bytes 1..4:   Reserved ([0u8; 3])
//! - Bytes 4..8:   Sequence Number (u32, big-endian)
//! - Bytes 8..12:  Payload Length (u32, big-endian)
//! - Bytes 12..12+L: Ciphertext Payload (AES-256-GCM encrypted)
//! - Bytes 12+L..12+L+16: GCM Auth Tag (16 bytes)

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const HEADER_LEN: usize = 12;
pub const AUTH_TAG_LEN: usize = 16;
pub const MIN_FRAME_LEN: usize = HEADER_LEN + AUTH_TAG_LEN;

/// Strongly-typed frame message tags for WebRTC data streaming.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum FrameTag {
    /// Encrypted JSON metadata of transfer batch.
    Manifest = 0x01,
    /// Encrypted 64 KiB file slice.
    ChunkData = 0x02,
    /// Acknowledgment of chunk sequence for resumption.
    CheckpointAck = 0x03,
    /// Confirmation of successful disk commit and verification.
    TransferComplete = 0x04,
    /// Immediate abort and zeroization signal.
    Cancel = 0x05,
}

impl FrameTag {
    pub fn from_u8(val: u8) -> Result<Self, WireError> {
        match val {
            0x01 => Ok(FrameTag::Manifest),
            0x02 => Ok(FrameTag::ChunkData),
            0x03 => Ok(FrameTag::CheckpointAck),
            0x04 => Ok(FrameTag::TransferComplete),
            0x05 => Ok(FrameTag::Cancel),
            other => Err(WireError::InvalidTag(other)),
        }
    }

    pub fn as_u8(&self) -> u8 {
        *self as u8
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum WireError {
    #[error("Invalid frame tag: 0x{0:02x}")]
    InvalidTag(u8),

    #[error("Buffer too short: expected at least {expected_at_least} bytes, got {actual}")]
    BufferTooShort {
        expected_at_least: usize,
        actual: usize,
    },

    #[error("Payload length mismatch: expected total {expected_total} bytes, got {actual}")]
    PayloadLengthMismatch {
        expected_total: usize,
        actual: usize,
    },
}

/// A decoded or in-flight binary wire frame.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WireFrame {
    pub tag: FrameTag,
    pub sequence_number: u32,
    pub payload: Vec<u8>,
    pub auth_tag: [u8; AUTH_TAG_LEN],
}

impl WireFrame {
    /// Builds the 12-byte binary header for a given tag, sequence number, and payload length.
    /// Used directly as Additional Authenticated Data (AAD) in AES-256-GCM.
    pub fn build_header(tag: FrameTag, sequence_number: u32, payload_len: u32) -> [u8; HEADER_LEN] {
        let mut header = [0u8; HEADER_LEN];
        header[0] = tag.as_u8();
        // header[1..4] reserved 0
        header[4..8].copy_from_slice(&sequence_number.to_be_bytes());
        header[8..12].copy_from_slice(&payload_len.to_be_bytes());
        header
    }

    /// Constructs the 12-byte binary header for this frame.
    pub fn header_bytes(&self) -> [u8; HEADER_LEN] {
        Self::build_header(self.tag, self.sequence_number, self.payload.len() as u32)
    }

    /// Serializes the frame into contiguous wire bytes:
    /// `Header (12 bytes) || Payload (L bytes) || Auth Tag (16 bytes)`.
    pub fn encode(&self) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(HEADER_LEN + self.payload.len() + AUTH_TAG_LEN);
        bytes.extend_from_slice(&self.header_bytes());
        bytes.extend_from_slice(&self.payload);
        bytes.extend_from_slice(&self.auth_tag);
        bytes
    }

    /// Deserializes a binary wire frame from bytes.
    pub fn decode(bytes: &[u8]) -> Result<Self, WireError> {
        if bytes.len() < MIN_FRAME_LEN {
            return Err(WireError::BufferTooShort {
                expected_at_least: MIN_FRAME_LEN,
                actual: bytes.len(),
            });
        }

        let tag = FrameTag::from_u8(bytes[0])?;
        let sequence_number = u32::from_be_bytes(bytes[4..8].try_into().unwrap());
        let payload_len = u32::from_be_bytes(bytes[8..12].try_into().unwrap()) as usize;

        let expected_total = HEADER_LEN + payload_len + AUTH_TAG_LEN;
        if bytes.len() != expected_total {
            return Err(WireError::PayloadLengthMismatch {
                expected_total,
                actual: bytes.len(),
            });
        }

        let payload = bytes[HEADER_LEN..HEADER_LEN + payload_len].to_vec();
        let mut auth_tag = [0u8; AUTH_TAG_LEN];
        auth_tag.copy_from_slice(&bytes[HEADER_LEN + payload_len..expected_total]);

        Ok(Self {
            tag,
            sequence_number,
            payload,
            auth_tag,
        })
    }
}
