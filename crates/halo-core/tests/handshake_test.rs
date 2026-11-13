use halo_core::crypto::KemCiphertext;
use halo_core::error::CryptoError;
use halo_core::handshake::{HandshakeInitiator, HandshakeOffer, HandshakeResponder};

#[test]
fn test_complete_pqc_handshake_loopback() {
    let session_id = "test-session-128bit-random";
    let room_secret = b"halo-out-of-band-secret-key-32b!";

    // 1. Initialize Sender (Initiator) and Receiver (Responder) with same Room Secret
    let sender = HandshakeInitiator::new(session_id.to_string(), room_secret.to_vec())
        .expect("create sender");
    let receiver = HandshakeResponder::new(session_id.to_string(), room_secret.to_vec())
        .expect("create receiver");

    // 2. Sender creates Offer with SDP
    let sender_sdp = "v=0\r\no=halo-sender 12345 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n";
    let offer: HandshakeOffer = sender.create_offer(sender_sdp).expect("create offer");

    assert_eq!(offer.session_id, session_id);
    assert_eq!(offer.sdp, sender_sdp);
    assert_eq!(offer.sender_kem_pk.as_bytes().len(), 1184);
    assert_eq!(offer.sender_dsa_pk.as_bytes().len(), 1952);
    assert_eq!(offer.signature.as_bytes().len(), 3309);

    // 3. Receiver accepts offer and generates Answer
    let receiver_sdp = "v=0\r\no=halo-receiver 67890 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n";
    let (answer, receiver_result) = receiver
        .accept_offer_and_respond(&offer, receiver_sdp)
        .expect("receiver accept offer");

    assert_eq!(answer.session_id, session_id);
    assert_eq!(answer.sdp, receiver_sdp);
    assert_eq!(answer.ciphertext.as_bytes().len(), 1088);
    assert_eq!(answer.receiver_kem_pk.as_bytes().len(), 1184);
    assert_eq!(answer.receiver_dsa_pk.as_bytes().len(), 1952);
    assert_eq!(answer.signature.as_bytes().len(), 3309);

    // 4. Sender accepts Answer and completes Handshake
    let sender_result = sender.accept_answer(&answer).expect("sender accept answer");

    // 5. Verify derived session keys match byte-for-byte
    assert_eq!(
        sender_result.session_key.as_bytes(),
        receiver_result.session_key.as_bytes(),
        "Session keys must match byte-for-byte across peers"
    );
    assert_eq!(sender_result.peer_dsa_pk, answer.receiver_dsa_pk);
    assert_eq!(sender_result.peer_kem_pk, answer.receiver_kem_pk);
    assert_eq!(receiver_result.peer_dsa_pk, offer.sender_dsa_pk);
    assert_eq!(receiver_result.peer_kem_pk, offer.sender_kem_pk);

    // 6. Verify derived SAS matches word-for-word and emoji-for-emoji
    assert_eq!(
        sender_result.sas.words(),
        receiver_result.sas.words(),
        "SAS words must match across peers"
    );
    assert_eq!(
        sender_result.sas.emojis(),
        receiver_result.sas.emojis(),
        "SAS emojis must match across peers"
    );
    assert_eq!(sender_result.sas.to_string(), receiver_result.sas.to_string());
}

#[test]
fn test_tampered_offer_sdp_rejected() {
    let session_id = "test-session-tamper-offer";
    let room_secret = b"halo-out-of-band-secret-key-32b!";

    let sender = HandshakeInitiator::new(session_id.to_string(), room_secret.to_vec()).unwrap();
    let receiver = HandshakeResponder::new(session_id.to_string(), room_secret.to_vec()).unwrap();

    let mut offer = sender.create_offer("original sdp").unwrap();
    // Tamper with SDP
    offer.sdp = "tampered sdp by relay".to_string();

    let result = receiver.accept_offer_and_respond(&offer, "answer sdp");
    assert!(
        matches!(result, Err(CryptoError::SignatureVerificationFailed)),
        "Tampered offer SDP must trigger SignatureVerificationFailed"
    );
}

#[test]
fn test_tampered_answer_ciphertext_rejected() {
    let session_id = "test-session-tamper-answer";
    let room_secret = b"halo-out-of-band-secret-key-32b!";

    let sender = HandshakeInitiator::new(session_id.to_string(), room_secret.to_vec()).unwrap();
    let receiver = HandshakeResponder::new(session_id.to_string(), room_secret.to_vec()).unwrap();

    let offer = sender.create_offer("original offer sdp").unwrap();
    let (mut answer, _) = receiver.accept_offer_and_respond(&offer, "original answer sdp").unwrap();

    // Tamper with ciphertext
    let mut bad_ct_bytes = answer.ciphertext.as_bytes().to_vec();
    bad_ct_bytes[20] ^= 0xaa;
    answer.ciphertext = KemCiphertext::from_bytes(&bad_ct_bytes).unwrap();

    let result = sender.accept_answer(&answer);
    assert!(
        matches!(result, Err(CryptoError::SignatureVerificationFailed)),
        "Tampered answer ciphertext must trigger SignatureVerificationFailed"
    );
}

#[test]
fn test_room_secret_mismatch_prevents_matching_session_key() {
    let session_id = "test-session-mismatched-secret";
    let sender_secret = b"correct-sender-secret-key-32b!!!";
    let wrong_secret = b"wrong-secret-from-mitm-or-typo!!";

    let sender = HandshakeInitiator::new(session_id.to_string(), sender_secret.to_vec()).unwrap();
    let receiver = HandshakeResponder::new(session_id.to_string(), wrong_secret.to_vec()).unwrap();

    let offer = sender.create_offer("offer sdp").unwrap();
    let (answer, receiver_result) = receiver.accept_offer_and_respond(&offer, "answer sdp").unwrap();
    let sender_result = sender.accept_answer(&answer).unwrap();

    // The signatures pass, but the derived session keys and SAS MUST NOT match!
    assert_ne!(
        sender_result.session_key.as_bytes(),
        receiver_result.session_key.as_bytes(),
        "Mismatched Room Secrets must produce completely different session keys"
    );
    assert_ne!(
        sender_result.sas.to_string(),
        receiver_result.sas.to_string(),
        "Mismatched Room Secrets must produce completely different SAS"
    );
}
