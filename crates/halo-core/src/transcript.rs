/// Canonical transcript builder for ML-DSA-65 signing and verification during signaling.
pub struct SignalingTranscript;

impl SignalingTranscript {
    /// Computes canonical transcript bytes for the Sender's HandshakeOffer.
    pub fn offer_bytes(
        session_id: &str,
        sender_kem_pk: &[u8],
        sender_dsa_pk: &[u8],
        sdp: &str,
    ) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"halo-v1-offer\0");
        append_length_prefixed(&mut bytes, session_id.as_bytes());
        append_length_prefixed(&mut bytes, sender_kem_pk);
        append_length_prefixed(&mut bytes, sender_dsa_pk);
        append_length_prefixed(&mut bytes, sdp.as_bytes());
        bytes
    }

    /// Computes canonical transcript bytes for the Receiver's HandshakeAnswer.
    /// Binds the sender's offer signature to prevent transcript splicing attacks.
    pub fn answer_bytes(
        offer_signature: &[u8],
        session_id: &str,
        ciphertext: &[u8],
        receiver_kem_pk: &[u8],
        receiver_dsa_pk: &[u8],
        sdp: &str,
    ) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"halo-v1-answer\0");
        append_length_prefixed(&mut bytes, offer_signature);
        append_length_prefixed(&mut bytes, session_id.as_bytes());
        append_length_prefixed(&mut bytes, ciphertext);
        append_length_prefixed(&mut bytes, receiver_kem_pk);
        append_length_prefixed(&mut bytes, receiver_dsa_pk);
        append_length_prefixed(&mut bytes, sdp.as_bytes());
        bytes
    }
}

fn append_length_prefixed(buf: &mut Vec<u8>, data: &[u8]) {
    buf.extend_from_slice(&(data.len() as u32).to_be_bytes());
    buf.extend_from_slice(data);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_canonical_transcript_deterministic() {
        let b1 = SignalingTranscript::offer_bytes("session-1", b"kem-pk", b"dsa-pk", "sdp-data");
        let b2 = SignalingTranscript::offer_bytes("session-1", b"kem-pk", b"dsa-pk", "sdp-data");
        assert_eq!(b1, b2);

        let b3 = SignalingTranscript::offer_bytes("session-2", b"kem-pk", b"dsa-pk", "sdp-data");
        assert_ne!(b1, b3);
    }
}
