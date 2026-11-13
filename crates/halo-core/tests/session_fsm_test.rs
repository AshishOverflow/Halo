use halo_core::manifest::{ManifestFileEntry, SessionManifest};
use halo_core::pipeline::ReceiverEvent;
use halo_core::session::{SessionError, SessionState, SessionStateMachine};

#[test]
fn test_session_state_machine_handshake_and_streaming_lifecycle() {
    let session_id = "test-session-123".to_string();
    let room_secret = vec![42u8; 32];

    // 1. Initial states
    let mut initiator = SessionStateMachine::new_initiator(session_id.clone(), room_secret.clone())
        .expect("initiator creation failed");
    let mut responder = SessionStateMachine::new_responder(session_id.clone(), room_secret.clone())
        .expect("responder creation failed");

    assert_eq!(initiator.state(), SessionState::Idle);
    assert_eq!(responder.state(), SessionState::Idle);
    assert!(initiator.get_sas().is_none());
    assert!(responder.get_sas().is_none());

    // 2. Offer creation
    let sdp_offer = "v=0\r\no=sender 1 1 IN IP4 127.0.0.1\r\n";
    let offer = initiator
        .create_offer(sdp_offer)
        .expect("create_offer failed");

    assert_eq!(initiator.state(), SessionState::Handshaking);
    assert_eq!(offer.session_id, session_id);
    assert_eq!(offer.sdp, sdp_offer);

    // 3. Responder accepts offer and responds
    let sdp_answer = "v=0\r\no=receiver 1 1 IN IP4 127.0.0.1\r\n";
    let answer = responder
        .accept_offer_and_respond(&offer, sdp_answer)
        .expect("accept_offer_and_respond failed");

    assert_eq!(responder.state(), SessionState::VerifyingSAS);
    assert!(responder.get_sas().is_some());

    // 4. Initiator accepts answer
    initiator
        .accept_answer(&answer)
        .expect("accept_answer failed");

    assert_eq!(initiator.state(), SessionState::VerifyingSAS);
    assert!(initiator.get_sas().is_some());

    // 5. Short Authentication Strings (SAS) must match identically
    let sas_initiator = initiator.get_sas().unwrap();
    let sas_responder = responder.get_sas().unwrap();
    assert_eq!(sas_initiator.words(), sas_responder.words());
    assert_eq!(sas_initiator.emojis(), sas_responder.emojis());

    // 6. Confirm SAS transitions both to Streaming
    initiator.confirm_sas().expect("initiator confirm_sas");
    responder.confirm_sas().expect("responder confirm_sas");
    assert_eq!(initiator.state(), SessionState::Streaming);
    assert_eq!(responder.state(), SessionState::Streaming);

    // 7. Streaming: Send manifest
    let manifest = SessionManifest {
        files: vec![ManifestFileEntry {
            name: "test.txt".into(),
            relative_path: "test.txt".into(),
            size: 100,
            blake3_hash: "00".repeat(32),
        }],
    };

    let manifest_frame = initiator
        .encrypt_manifest(&manifest)
        .expect("encrypt manifest failed");
    let event = responder
        .process_incoming_frame(&manifest_frame)
        .expect("process manifest failed");

    match event {
        ReceiverEvent::ManifestReceived(m) => assert_eq!(m.total_size(), 100),
        other => panic!("Expected ManifestReceived, got {:?}", other),
    }

    // 8. Streaming: Send chunk
    let payload = b"Hello Post-Quantum WebRTC World!";
    let chunk_frame = initiator
        .encrypt_chunk(payload)
        .expect("encrypt chunk failed");
    let event = responder
        .process_incoming_frame(&chunk_frame)
        .expect("process chunk failed");

    match event {
        ReceiverEvent::ChunkReceived {
            sequence_number,
            plaintext,
        } => {
            assert_eq!(sequence_number, 1);
            assert_eq!(&plaintext[..], payload);
        }
        other => panic!("Expected ChunkReceived, got {:?}", other),
    }

    // 9. Responder completes transfer
    let complete_frame = responder
        .create_transfer_complete()
        .expect("create_transfer_complete failed");
    assert_eq!(responder.state(), SessionState::Completed);

    let sender_event = initiator
        .process_incoming_frame(&complete_frame)
        .expect("process complete frame failed");
    match sender_event {
        ReceiverEvent::TransferComplete => assert_eq!(initiator.state(), SessionState::Completed),
        other => panic!("Expected TransferComplete, got {:?}", other),
    }
}

#[test]
fn test_invalid_state_transitions() {
    let session_id = "test-session-inv".to_string();
    let room_secret = vec![99u8; 32];
    let mut initiator =
        SessionStateMachine::new_initiator(session_id, room_secret).unwrap();

    // Cannot encrypt chunk while in Idle
    let res = initiator.encrypt_chunk(b"data");
    assert!(matches!(res, Err(SessionError::InvalidState { .. })));

    // Cannot confirm SAS while in Idle
    let res = initiator.confirm_sas();
    assert!(matches!(res, Err(SessionError::InvalidState { .. })));
}

#[test]
fn test_cancellation_transitions_to_failed() {
    let session_id = "test-session-cancel".to_string();
    let room_secret = vec![77u8; 32];
    let mut initiator =
        SessionStateMachine::new_initiator(session_id.clone(), room_secret.clone()).unwrap();
    let mut responder =
        SessionStateMachine::new_responder(session_id, room_secret).unwrap();

    let offer = initiator.create_offer("sdp").unwrap();
    let answer = responder.accept_offer_and_respond(&offer, "sdp").unwrap();
    initiator.accept_answer(&answer).unwrap();
    initiator.confirm_sas().unwrap();
    responder.confirm_sas().unwrap();

    let cancel_frame = initiator.cancel().expect("cancel failed");
    assert_eq!(initiator.state(), SessionState::Failed);

    let event = responder
        .process_incoming_frame(&cancel_frame)
        .expect("process cancel failed");
    assert_eq!(event, ReceiverEvent::Cancelled);
    assert_eq!(responder.state(), SessionState::Failed);
}
