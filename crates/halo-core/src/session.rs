//! Authoritative Session State Machine for the Halo protocol.
//!
//! Enforces finite state transitions per ADR-0004 across the transfer lifecycle:
//! `Idle` -> `Handshaking` -> `VerifyingSAS` -> `Streaming` -> `Completed` / `Failed`.
//! Implements strict invariants, preventing out-of-order crypto or frame operations,
//! and automatically zeroizes ephemeral keys on teardown.

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::cipher::ChunkCipher;
use crate::error::CryptoError;
use crate::handshake::{
    HandshakeAnswer, HandshakeInitiator, HandshakeOffer, HandshakeResponder, HandshakeResult,
};
use crate::manifest::{ManifestError, SessionManifest};
use crate::pipeline::{ChunkPipelineReceiver, ChunkPipelineSender, PipelineError, ReceiverEvent};
use crate::sas::ShortAuthenticationString;
use crate::wire::FrameTag;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SessionState {
    Idle,
    Handshaking,
    VerifyingSAS,
    Streaming,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SessionRole {
    Initiator,
    Responder,
}

#[derive(Debug, Error)]
pub enum SessionError {
    #[error("Invalid state transition: expected {expected}, got {actual:?}")]
    InvalidState {
        expected: &'static str,
        actual: SessionState,
    },

    #[error("Role mismatch: operation only supported for {0:?}")]
    RoleMismatch(SessionRole),

    #[error("Crypto error: {0}")]
    Crypto(#[from] CryptoError),

    #[error("Pipeline error: {0}")]
    Pipeline(#[from] PipelineError),

    #[error("Manifest error: {0}")]
    Manifest(#[from] ManifestError),

    #[error("Session has been terminated")]
    Terminated,
}

/// The authoritative Session State Machine engine.
pub struct SessionStateMachine {
    role: SessionRole,
    state: SessionState,
    initiator: Option<HandshakeInitiator>,
    responder: Option<HandshakeResponder>,
    sender_pipeline: Option<ChunkPipelineSender>,
    receiver_pipeline: Option<ChunkPipelineReceiver>,
    sas: Option<ShortAuthenticationString>,
}

impl Drop for SessionStateMachine {
    fn drop(&mut self) {
        self.zeroize_secrets();
    }
}

impl SessionStateMachine {
    /// Creates a new Initiator (Sender) session in `Idle` state.
    pub fn new_initiator(session_id: String, room_secret: Vec<u8>) -> Result<Self, SessionError> {
        let initiator = HandshakeInitiator::new(session_id, room_secret)?;
        Ok(Self {
            role: SessionRole::Initiator,
            state: SessionState::Idle,
            initiator: Some(initiator),
            responder: None,
            sender_pipeline: None,
            receiver_pipeline: None,
            sas: None,
        })
    }

    /// Creates a new Responder (Receiver) session in `Idle` state.
    pub fn new_responder(session_id: String, room_secret: Vec<u8>) -> Result<Self, SessionError> {
        let responder = HandshakeResponder::new(session_id, room_secret)?;
        Ok(Self {
            role: SessionRole::Responder,
            state: SessionState::Idle,
            initiator: None,
            responder: Some(responder),
            sender_pipeline: None,
            receiver_pipeline: None,
            sas: None,
        })
    }

    /// Current FSM state.
    pub fn state(&self) -> SessionState {
        self.state
    }

    /// Session role.
    pub fn role(&self) -> SessionRole {
        self.role
    }

    /// Verified Short Authentication String (available in `VerifyingSAS`, `Streaming`, and `Completed`).
    pub fn get_sas(&self) -> Option<&ShortAuthenticationString> {
        self.sas.as_ref()
    }

    /// Initiator: Creates signed ML-KEM/ML-DSA offer and transitions to `Handshaking`.
    pub fn create_offer(&mut self, sdp: &str) -> Result<HandshakeOffer, SessionError> {
        if self.role != SessionRole::Initiator {
            return Err(SessionError::RoleMismatch(SessionRole::Initiator));
        }
        if self.state != SessionState::Idle {
            return Err(SessionError::InvalidState {
                expected: "Idle",
                actual: self.state,
            });
        }

        let initiator = self
            .initiator
            .as_ref()
            .ok_or(SessionError::Terminated)?;
        let offer = initiator.create_offer(sdp)?;
        self.state = SessionState::Handshaking;
        Ok(offer)
    }

    /// Initiator: Accepts responder's answer, derives session key, and transitions to `VerifyingSAS`.
    pub fn accept_answer(&mut self, answer: &HandshakeAnswer) -> Result<HandshakeResult, SessionError> {
        if self.role != SessionRole::Initiator {
            return Err(SessionError::RoleMismatch(SessionRole::Initiator));
        }
        if self.state != SessionState::Handshaking {
            return Err(SessionError::InvalidState {
                expected: "Handshaking",
                actual: self.state,
            });
        }

        let initiator = self
            .initiator
            .take()
            .ok_or(SessionError::Terminated)?;
        let result = initiator.accept_answer(answer)?;

        let cipher = ChunkCipher::new(&result.session_key, &result.session_iv);
        self.sender_pipeline = Some(ChunkPipelineSender::new(cipher));
        self.sas = Some(result.sas.clone());
        self.state = SessionState::VerifyingSAS;

        Ok(result)
    }

    /// Responder: Accepts sender's offer, creates signed answer, and transitions to `VerifyingSAS`.
    pub fn accept_offer_and_respond(
        &mut self,
        offer: &HandshakeOffer,
        sdp: &str,
    ) -> Result<HandshakeAnswer, SessionError> {
        if self.role != SessionRole::Responder {
            return Err(SessionError::RoleMismatch(SessionRole::Responder));
        }
        if self.state != SessionState::Idle {
            return Err(SessionError::InvalidState {
                expected: "Idle",
                actual: self.state,
            });
        }

        let responder = self
            .responder
            .take()
            .ok_or(SessionError::Terminated)?;
        let (answer, result) = responder.accept_offer_and_respond(offer, sdp)?;

        let cipher = ChunkCipher::new(&result.session_key, &result.session_iv);
        self.receiver_pipeline = Some(ChunkPipelineReceiver::new(cipher));
        self.sas = Some(result.sas);
        self.state = SessionState::VerifyingSAS;

        Ok(answer)
    }

    /// Confirms SAS match and transitions to `Streaming`.
    pub fn confirm_sas(&mut self) -> Result<(), SessionError> {
        if self.state != SessionState::VerifyingSAS {
            return Err(SessionError::InvalidState {
                expected: "VerifyingSAS",
                actual: self.state,
            });
        }
        self.state = SessionState::Streaming;
        Ok(())
    }

    /// Sender: Encrypts Session Manifest into a Wire Frame.
    pub fn encrypt_manifest(&mut self, manifest: &SessionManifest) -> Result<Vec<u8>, SessionError> {
        if self.state != SessionState::Streaming {
            return Err(SessionError::InvalidState {
                expected: "Streaming",
                actual: self.state,
            });
        }
        let sender = self
            .sender_pipeline
            .as_mut()
            .ok_or(SessionError::RoleMismatch(SessionRole::Initiator))?;
        Ok(sender.create_manifest_frame(manifest)?)
    }

    /// Sender: Slices and encrypts a 64 KiB chunk slice into an authenticated Wire Frame.
    pub fn encrypt_chunk(&mut self, chunk: &[u8]) -> Result<Vec<u8>, SessionError> {
        if self.state != SessionState::Streaming {
            return Err(SessionError::InvalidState {
                expected: "Streaming",
                actual: self.state,
            });
        }
        let sender = self
            .sender_pipeline
            .as_mut()
            .ok_or(SessionError::RoleMismatch(SessionRole::Initiator))?;
        Ok(sender.encrypt_chunk(chunk)?)
    }

    /// Processes an incoming Wire Frame from the peer.
    /// Works for both Initiator (receiving ACKs/Complete/Cancel) and Responder (receiving Manifest/Chunks/Cancel).
    pub fn process_incoming_frame(&mut self, frame_bytes: &[u8]) -> Result<ReceiverEvent, SessionError> {
        if self.state != SessionState::Streaming {
            return Err(SessionError::InvalidState {
                expected: "Streaming",
                actual: self.state,
            });
        }

        match self.role {
            SessionRole::Initiator => {
                let sender = self
                    .sender_pipeline
                    .as_mut()
                    .ok_or(SessionError::Terminated)?;
                let tag = sender.process_frame(frame_bytes)?;
                match tag {
                    FrameTag::CheckpointAck => {
                        let ack_seq = sender.process_ack(frame_bytes)?;
                        Ok(ReceiverEvent::CheckpointAck {
                            sequence_number: ack_seq,
                        })
                    }
                    FrameTag::TransferComplete => {
                        self.state = SessionState::Completed;
                        self.zeroize_secrets();
                        Ok(ReceiverEvent::TransferComplete)
                    }
                    FrameTag::Cancel => {
                        self.state = SessionState::Failed;
                        self.zeroize_secrets();
                        Ok(ReceiverEvent::Cancelled)
                    }
                    _ => Err(SessionError::Pipeline(PipelineError::UnexpectedTag(tag))),
                }
            }
            SessionRole::Responder => {
                let receiver = self
                    .receiver_pipeline
                    .as_mut()
                    .ok_or(SessionError::Terminated)?;
                let event = receiver.process_frame(frame_bytes)?;
                match &event {
                    ReceiverEvent::Cancelled => {
                        self.state = SessionState::Failed;
                        self.zeroize_secrets();
                    }
                    _ => {}
                }
                Ok(event)
            }
        }
    }

    /// Receiver: Creates an authenticated CheckpointAck frame.
    pub fn create_checkpoint_ack(&mut self, acked_sequence_number: u32) -> Result<Vec<u8>, SessionError> {
        if self.state != SessionState::Streaming {
            return Err(SessionError::InvalidState {
                expected: "Streaming",
                actual: self.state,
            });
        }
        let receiver = self
            .receiver_pipeline
            .as_mut()
            .ok_or(SessionError::RoleMismatch(SessionRole::Responder))?;
        Ok(receiver.create_checkpoint_ack(acked_sequence_number)?)
    }

    /// Receiver: Emits an authenticated TransferComplete frame and transitions to `Completed`.
    pub fn create_transfer_complete(&mut self) -> Result<Vec<u8>, SessionError> {
        if self.state != SessionState::Streaming {
            return Err(SessionError::InvalidState {
                expected: "Streaming",
                actual: self.state,
            });
        }
        let receiver = self
            .receiver_pipeline
            .as_mut()
            .ok_or(SessionError::RoleMismatch(SessionRole::Responder))?;
        let frame = receiver.create_transfer_complete()?;
        self.state = SessionState::Completed;
        self.zeroize_secrets();
        Ok(frame)
    }

    /// Aborts the session, returns an authenticated Cancel Wire Frame, and transitions to `Failed`.
    pub fn cancel(&mut self) -> Result<Vec<u8>, SessionError> {
        let frame = match self.role {
            SessionRole::Initiator => {
                if let Some(sender) = self.sender_pipeline.as_mut() {
                    sender.create_cancel()?
                } else {
                    Vec::new()
                }
            }
            SessionRole::Responder => {
                if let Some(receiver) = self.receiver_pipeline.as_mut() {
                    receiver.create_cancel()?
                } else {
                    Vec::new()
                }
            }
        };

        self.state = SessionState::Failed;
        self.zeroize_secrets();
        Ok(frame)
    }

    /// Explicitly zeroizes all session secrets and pipelines.
    pub fn zeroize_secrets(&mut self) {
        self.initiator = None;
        self.responder = None;
        self.sender_pipeline = None;
        self.receiver_pipeline = None;
    }
}
