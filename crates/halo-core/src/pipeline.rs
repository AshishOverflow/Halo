//! Authenticated chunk streaming pipeline for the Halo protocol.
//!
//! Coordinates file slicing into bounded 64 KiB chunks, AES-256-GCM authenticated
//! wire framing with sequential deterministic nonces, flow-control checkpoint ACKs,
//! and completion/cancellation teardown with memory zeroization.

use thiserror::Error;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::cipher::{ChunkCipher, CipherError};
use crate::manifest::{ManifestError, SessionManifest};
use crate::wire::{FrameTag, WireError, WireFrame};

/// Bounded file chunk size (64 KiB) according to the Halo specification.
pub const CHUNK_SIZE: usize = 64 * 1024;

/// High bit flag for receiver-originated frame nonces.
/// Guarantees that sender nonces (0x0000_0000..0x7FFF_FFFF) and
/// receiver nonces (0x8000_0000..0xFFFF_FFFF) never collide under
/// the shared symmetric session key.
pub const RECEIVER_NONCE_FLAG: u32 = 0x8000_0000;

#[derive(Debug, Error)]
pub enum PipelineError {
    #[error("Wire frame error: {0}")]
    Wire(#[from] WireError),

    #[error("Cipher error: {0}")]
    Cipher(#[from] CipherError),

    #[error("Manifest error: {0}")]
    Manifest(#[from] ManifestError),

    #[error("Unexpected frame tag: {0:?}")]
    UnexpectedTag(FrameTag),

    #[error("Corrupt payload: {0}")]
    CorruptPayload(String),
}

/// Events produced when the Receiver pipeline processes an incoming wire frame.
#[derive(Debug, PartialEq, Eq)]
pub enum ReceiverEvent {
    /// Received and verified Session Manifest.
    ManifestReceived(SessionManifest),
    /// Received and decrypted a 64 KiB chunk slice (plaintext wrapped in Zeroizing).
    ChunkReceived {
        sequence_number: u32,
        plaintext: Zeroizing<Vec<u8>>,
    },
    /// Acknowledgment of chunk sequence for resumption.
    CheckpointAck {
        sequence_number: u32,
    },
    /// Confirmation of transfer completion.
    TransferComplete,
    /// Transfer was cancelled / aborted.
    Cancelled,
}

/// Sender-side streaming pipeline. Slices and encrypts files into Wire Frames.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct ChunkPipelineSender {
    cipher: ChunkCipher,
    sequence_counter: u32,
}

impl ChunkPipelineSender {
    pub fn new(cipher: ChunkCipher) -> Self {
        Self {
            cipher,
            sequence_counter: 0,
        }
    }

    pub fn next_sequence_number(&self) -> u32 {
        self.sequence_counter
    }

    /// Encrypts and wraps the `SessionManifest` into a Manifest Wire Frame (sequence 0).
    pub fn create_manifest_frame(
        &mut self,
        manifest: &SessionManifest,
    ) -> Result<Vec<u8>, PipelineError> {
        let manifest_bytes = Zeroizing::new(manifest.to_bytes()?);
        let seq = self.sequence_counter;
        self.sequence_counter += 1;

        let frame = self
            .cipher
            .encrypt_frame(FrameTag::Manifest, seq, &manifest_bytes)?;
        Ok(frame.encode())
    }

    /// Encrypts a single chunk slice (up to 64 KiB) for streaming under backpressure.
    /// Memory is bounded: each chunk is encrypted and returned directly to the transport sink.
    pub fn encrypt_chunk(&mut self, chunk: &[u8]) -> Result<Vec<u8>, PipelineError> {
        let seq = self.sequence_counter;
        self.sequence_counter += 1;
        let frame = self.cipher.encrypt_frame(FrameTag::ChunkData, seq, chunk)?;
        Ok(frame.encode())
    }

    /// Slices an entire file slice into bounded 64 KiB chunks and encrypts each into a binary Wire Frame.
    pub fn slice_and_encrypt_file(
        &mut self,
        file_bytes: &[u8],
    ) -> Result<Vec<Vec<u8>>, PipelineError> {
        if file_bytes.is_empty() {
            return Ok(vec![self.encrypt_chunk(&[])?]);
        }

        let mut frames = Vec::new();
        for chunk in file_bytes.chunks(CHUNK_SIZE) {
            frames.push(self.encrypt_chunk(chunk)?);
        }

        Ok(frames)
    }

    /// Creates an authenticated Cancel frame to immediately abort the transfer.
    pub fn create_cancel(&mut self) -> Result<Vec<u8>, PipelineError> {
        let seq = self.sequence_counter;
        self.sequence_counter += 1;
        let frame = self.cipher.encrypt_frame(FrameTag::Cancel, seq, &[])?;
        Ok(frame.encode())
    }

    /// Processes an incoming CheckpointAck wire frame and returns the acknowledged sequence number.
    pub fn process_ack(&mut self, ack_frame_bytes: &[u8]) -> Result<u32, PipelineError> {
        let wire_frame = WireFrame::decode(ack_frame_bytes)?;
        let plaintext = self.cipher.decrypt_frame(&wire_frame)?;

        if wire_frame.tag != FrameTag::CheckpointAck {
            return Err(PipelineError::UnexpectedTag(wire_frame.tag));
        }

        if plaintext.len() != 4 {
            return Err(PipelineError::CorruptPayload(
                "CheckpointAck must contain 4-byte sequence number".into(),
            ));
        }

        let acked_seq = u32::from_be_bytes(plaintext[..4].try_into().unwrap());
        Ok(acked_seq)
    }

    /// Processes a control frame from the receiver (e.g. `TransferComplete` or `Cancel`).
    pub fn process_frame(&mut self, frame_bytes: &[u8]) -> Result<FrameTag, PipelineError> {
        let wire_frame = WireFrame::decode(frame_bytes)?;
        let _plaintext = self.cipher.decrypt_frame(&wire_frame)?;
        Ok(wire_frame.tag)
    }
}

/// Receiver-side streaming pipeline. Decodes, decrypts, and tracks incoming Wire Frames.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct ChunkPipelineReceiver {
    cipher: ChunkCipher,
    last_sequence_number: u32,
    outbound_sequence_counter: u32,
}

impl ChunkPipelineReceiver {
    pub fn new(cipher: ChunkCipher) -> Self {
        Self {
            cipher,
            last_sequence_number: 0,
            outbound_sequence_counter: 0,
        }
    }

    pub fn last_sequence_number(&self) -> u32 {
        self.last_sequence_number
    }

    fn next_outbound_seq(&mut self) -> u32 {
        let seq = RECEIVER_NONCE_FLAG | (self.outbound_sequence_counter & 0x7FFF_FFFF);
        self.outbound_sequence_counter += 1;
        seq
    }

    /// Decodes a raw binary frame from the wire and verifies its AES-GCM ciphertext and AAD.
    pub fn process_frame(&mut self, frame_bytes: &[u8]) -> Result<ReceiverEvent, PipelineError> {
        let wire_frame = WireFrame::decode(frame_bytes)?;
        let plaintext = self.cipher.decrypt_frame(&wire_frame)?;
        self.last_sequence_number = wire_frame.sequence_number;

        match wire_frame.tag {
            FrameTag::Manifest => {
                let manifest = SessionManifest::from_bytes(&plaintext)?;
                Ok(ReceiverEvent::ManifestReceived(manifest))
            }
            FrameTag::ChunkData => Ok(ReceiverEvent::ChunkReceived {
                sequence_number: wire_frame.sequence_number,
                plaintext,
            }),
            FrameTag::CheckpointAck => {
                if plaintext.len() < 4 {
                    return Err(PipelineError::CorruptPayload(
                        "CheckpointAck missing sequence number".into(),
                    ));
                }
                let seq = u32::from_be_bytes(plaintext[..4].try_into().unwrap());
                Ok(ReceiverEvent::CheckpointAck {
                    sequence_number: seq,
                })
            }
            FrameTag::TransferComplete => Ok(ReceiverEvent::TransferComplete),
            FrameTag::Cancel => Ok(ReceiverEvent::Cancelled),
        }
    }

    /// Emits an authenticated CheckpointAck wire frame confirming reception of a sequence number.
    /// The acknowledged sequence number is placed in the payload, while the frame sequence
    /// number uses the receiver's outbound counter with `RECEIVER_NONCE_FLAG` to prevent
    /// nonce collision with sender frames.
    pub fn create_checkpoint_ack(
        &mut self,
        acked_sequence_number: u32,
    ) -> Result<Vec<u8>, PipelineError> {
        let seq = self.next_outbound_seq();
        let payload = acked_sequence_number.to_be_bytes();
        let frame = self
            .cipher
            .encrypt_frame(FrameTag::CheckpointAck, seq, &payload)?;
        Ok(frame.encode())
    }

    /// Emits an authenticated TransferComplete wire frame confirming full reassembly.
    pub fn create_transfer_complete(&mut self) -> Result<Vec<u8>, PipelineError> {
        let seq = self.next_outbound_seq();
        let frame = self
            .cipher
            .encrypt_frame(FrameTag::TransferComplete, seq, &[])?;
        Ok(frame.encode())
    }

    /// Emits an authenticated Cancel wire frame aborting the transfer.
    pub fn create_cancel(&mut self) -> Result<Vec<u8>, PipelineError> {
        let seq = self.next_outbound_seq();
        let frame = self.cipher.encrypt_frame(FrameTag::Cancel, seq, &[])?;
        Ok(frame.encode())
    }
}
