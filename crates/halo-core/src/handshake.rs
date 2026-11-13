use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use zeroize::Zeroizing;

use crate::crypto::{
    KemCiphertext, KemKeyPair, KemPublicKey, SigKeyPair, SigPublicKey, Signature,
};
use crate::error::CryptoError;
use crate::kdf::{derive_session_secrets, SessionIv, SessionKey};
use crate::sas::ShortAuthenticationString;
use crate::transcript::SignalingTranscript;

/// Signaling offer produced by the initiator (Sender).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HandshakeOffer {
    pub session_id: String,
    pub sender_kem_pk: KemPublicKey,
    pub sender_dsa_pk: SigPublicKey,
    pub sdp: String,
    pub signature: Signature,
}

/// Signaling answer produced by the responder (Receiver).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HandshakeAnswer {
    pub session_id: String,
    pub ciphertext: KemCiphertext,
    pub receiver_kem_pk: KemPublicKey,
    pub receiver_dsa_pk: SigPublicKey,
    pub sdp: String,
    pub signature: Signature,
}

/// Final output of a successful post-quantum handshake.
pub struct HandshakeResult {
    pub session_key: SessionKey,
    pub session_iv: SessionIv,
    pub sas: ShortAuthenticationString,
    pub peer_dsa_pk: SigPublicKey,
    pub peer_kem_pk: KemPublicKey,
}

/// Initiator / Sender handshake agent.
pub struct HandshakeInitiator {
    session_id: String,
    room_secret: Zeroizing<Vec<u8>>,
    kem_keypair: KemKeyPair,
    dsa_keypair: SigKeyPair,
    offer_sig: Mutex<Option<Signature>>,
}

impl HandshakeInitiator {
    pub fn new(session_id: String, room_secret: Vec<u8>) -> Result<Self, CryptoError> {
        let kem_keypair = KemKeyPair::generate()?;
        let dsa_keypair = SigKeyPair::generate()?;

        Ok(Self {
            session_id,
            room_secret: Zeroizing::new(room_secret),
            kem_keypair,
            dsa_keypair,
            offer_sig: Mutex::new(None),
        })
    }

    /// Creates and signs an offer containing the sender's ML-KEM and ML-DSA public keys and WebRTC SDP.
    pub fn create_offer(&self, sdp: &str) -> Result<HandshakeOffer, CryptoError> {
        let sender_kem_pk = self.kem_keypair.public_key();
        let sender_dsa_pk = self.dsa_keypair.public_key();

        let transcript = SignalingTranscript::offer_bytes(
            &self.session_id,
            sender_kem_pk.as_bytes(),
            sender_dsa_pk.as_bytes(),
            sdp,
        );

        let signature = self.dsa_keypair.private_key().sign(&transcript)?;
        *self.offer_sig.lock().unwrap() = Some(signature.clone());

        Ok(HandshakeOffer {
            session_id: self.session_id.clone(),
            sender_kem_pk,
            sender_dsa_pk,
            sdp: sdp.to_string(),
            signature,
        })
    }

    /// Accepts and verifies the receiver's answer, decapsulating the shared secret
    /// and deriving the authenticated session key and SAS.
    pub fn accept_answer(&self, answer: &HandshakeAnswer) -> Result<HandshakeResult, CryptoError> {
        if answer.session_id != self.session_id {
            return Err(CryptoError::ProtocolError(format!(
                "Session ID mismatch: expected {}, got {}",
                self.session_id, answer.session_id
            )));
        }

        let offer_sig = self
            .offer_sig
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| CryptoError::ProtocolError("Offer has not been created yet".into()))?;

        // 1. Reconstruct canonical answer transcript
        let answer_transcript = SignalingTranscript::answer_bytes(
            offer_sig.as_bytes(),
            &answer.session_id,
            answer.ciphertext.as_bytes(),
            answer.receiver_kem_pk.as_bytes(),
            answer.receiver_dsa_pk.as_bytes(),
            &answer.sdp,
        );

        // 2. Verify receiver's ML-DSA signature
        let is_valid = answer
            .receiver_dsa_pk
            .verify(&answer_transcript, &answer.signature)?;
        if !is_valid {
            return Err(CryptoError::SignatureVerificationFailed);
        }

        // 3. Decapsulate ML-KEM shared secret
        let shared_secret = self
            .kem_keypair
            .private_key()
            .decapsulate(&answer.ciphertext)?;

        // 4. Derive hybrid session secrets bound to out-of-band Room Secret
        let (session_key, session_iv) = derive_session_secrets(&shared_secret, &self.room_secret)?;
        let sas = ShortAuthenticationString::from_session_key(&session_key);

        Ok(HandshakeResult {
            session_key,
            session_iv,
            sas,
            peer_dsa_pk: answer.receiver_dsa_pk.clone(),
            peer_kem_pk: answer.receiver_kem_pk.clone(),
        })
    }
}

/// Responder / Receiver handshake agent.
pub struct HandshakeResponder {
    session_id: String,
    room_secret: Zeroizing<Vec<u8>>,
    kem_keypair: KemKeyPair,
    dsa_keypair: SigKeyPair,
}

impl HandshakeResponder {
    pub fn new(session_id: String, room_secret: Vec<u8>) -> Result<Self, CryptoError> {
        let kem_keypair = KemKeyPair::generate()?;
        let dsa_keypair = SigKeyPair::generate()?;

        Ok(Self {
            session_id,
            room_secret: Zeroizing::new(room_secret),
            kem_keypair,
            dsa_keypair,
        })
    }

    /// Accepts and verifies the sender's offer, encapsulates a shared secret using sender's ML-KEM key,
    /// signs the chained transcript with ML-DSA, and derives the session key and SAS.
    pub fn accept_offer_and_respond(
        &self,
        offer: &HandshakeOffer,
        sdp: &str,
    ) -> Result<(HandshakeAnswer, HandshakeResult), CryptoError> {
        if offer.session_id != self.session_id {
            return Err(CryptoError::ProtocolError(format!(
                "Session ID mismatch: expected {}, got {}",
                self.session_id, offer.session_id
            )));
        }

        // 1. Reconstruct canonical offer transcript
        let offer_transcript = SignalingTranscript::offer_bytes(
            &offer.session_id,
            offer.sender_kem_pk.as_bytes(),
            offer.sender_dsa_pk.as_bytes(),
            &offer.sdp,
        );

        // 2. Verify sender's ML-DSA signature
        let is_valid = offer
            .sender_dsa_pk
            .verify(&offer_transcript, &offer.signature)?;
        if !is_valid {
            return Err(CryptoError::SignatureVerificationFailed);
        }

        // 3. Encapsulate shared secret using sender's ML-KEM public key
        let (ciphertext, shared_secret) = offer.sender_kem_pk.encapsulate()?;

        // 4. Reconstruct canonical answer transcript chained to offer signature
        let receiver_kem_pk = self.kem_keypair.public_key();
        let receiver_dsa_pk = self.dsa_keypair.public_key();
        let answer_transcript = SignalingTranscript::answer_bytes(
            offer.signature.as_bytes(),
            &self.session_id,
            ciphertext.as_bytes(),
            receiver_kem_pk.as_bytes(),
            receiver_dsa_pk.as_bytes(),
            sdp,
        );

        // 5. Sign answer transcript with receiver's ML-DSA private key
        let signature = self.dsa_keypair.private_key().sign(&answer_transcript)?;

        // 6. Derive hybrid session secrets bound to out-of-band Room Secret
        let (session_key, session_iv) = derive_session_secrets(&shared_secret, &self.room_secret)?;
        let sas = ShortAuthenticationString::from_session_key(&session_key);

        let answer = HandshakeAnswer {
            session_id: self.session_id.clone(),
            ciphertext,
            receiver_kem_pk,
            receiver_dsa_pk: receiver_dsa_pk.clone(),
            sdp: sdp.to_string(),
            signature,
        };

        let result = HandshakeResult {
            session_key,
            session_iv,
            sas,
            peer_dsa_pk: offer.sender_dsa_pk.clone(),
            peer_kem_pk: offer.sender_kem_pk.clone(),
        };

        Ok((answer, result))
    }
}
