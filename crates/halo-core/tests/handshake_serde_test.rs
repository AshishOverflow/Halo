use halo_core::handshake::{HandshakeInitiator, HandshakeOffer, HandshakeResponder, HandshakeAnswer};

#[test]
fn test_handshake_json_serialization_roundtrip() {
    let session_id = "test-session-serde";
    let room_secret = b"halo-test-secret-32-bytes-long!!";

    let sender = HandshakeInitiator::new(session_id.to_string(), room_secret.to_vec()).unwrap();
    let receiver = HandshakeResponder::new(session_id.to_string(), room_secret.to_vec()).unwrap();

    // 1. Sender produces offer and serializes to JSON
    let offer = sender.create_offer("sender sdp").unwrap();
    let offer_json = serde_json::to_string(&offer).expect("serialize offer to json");
    assert!(!offer_json.is_empty());

    // 2. Receiver deserializes offer from JSON
    let parsed_offer: HandshakeOffer = serde_json::from_str(&offer_json).expect("deserialize offer from json");
    assert_eq!(offer, parsed_offer);

    // 3. Receiver produces answer and serializes to JSON
    let (answer, receiver_res) = receiver.accept_offer_and_respond(&parsed_offer, "receiver sdp").unwrap();
    let answer_json = serde_json::to_string(&answer).expect("serialize answer to json");
    assert!(!answer_json.is_empty());

    // 4. Sender deserializes answer from JSON
    let parsed_answer: HandshakeAnswer = serde_json::from_str(&answer_json).expect("deserialize answer from json");
    assert_eq!(answer, parsed_answer);

    // 5. Complete handshake
    let sender_res = sender.accept_answer(&parsed_answer).unwrap();
    assert_eq!(sender_res.session_key.as_bytes(), receiver_res.session_key.as_bytes());
    assert_eq!(sender_res.sas.to_string(), receiver_res.sas.to_string());
}
