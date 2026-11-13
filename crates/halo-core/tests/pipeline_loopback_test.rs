use halo_core::cipher::ChunkCipher;
use halo_core::hasher::FileHasher;
use halo_core::kdf::SessionKey;
use halo_core::manifest::{ManifestFileEntry, SessionManifest};
use halo_core::pipeline::{
    ChunkPipelineReceiver, ChunkPipelineSender, PipelineError, ReceiverEvent, CHUNK_SIZE,
};
use halo_core::wire::{FrameTag, WireFrame};
use halo_core::{HandshakeInitiator, HandshakeResponder};

#[test]
fn test_end_to_end_loopback_multi_chunk_transfer() {
    // 1. Establish PQC Handshake between Sender and Receiver virtual peers
    let session_id = "test-session-42".to_string();
    let room_secret = b"out-of-band-secret-room-token-xyz".to_vec();

    let sender_handshake = HandshakeInitiator::new(session_id.clone(), room_secret.clone()).unwrap();
    let receiver_handshake = HandshakeResponder::new(session_id.clone(), room_secret.clone()).unwrap();

    let offer = sender_handshake.create_offer("mock-sdp-offer").unwrap();
    let (answer, receiver_result) = receiver_handshake
        .accept_offer_and_respond(&offer, "mock-sdp-answer")
        .unwrap();
    let sender_result = sender_handshake.accept_answer(&answer).unwrap();

    // Verify key agreement and matching session keys + IVs
    assert_eq!(sender_result.session_key.as_bytes(), receiver_result.session_key.as_bytes());
    assert_eq!(sender_result.session_iv.as_bytes(), receiver_result.session_iv.as_bytes());
    assert_eq!(sender_result.sas, receiver_result.sas);

    // 2. Initialize Chunk Pipelines
    let sender_cipher = ChunkCipher::new(&sender_result.session_key, &sender_result.session_iv);
    let receiver_cipher = ChunkCipher::new(&receiver_result.session_key, &receiver_result.session_iv);

    let mut sender_pipeline = ChunkPipelineSender::new(sender_cipher);
    let mut receiver_pipeline = ChunkPipelineReceiver::new(receiver_cipher);

    // 3. Prepare a multi-chunk payload (e.g. 150 KiB payload across 3 chunks: 64K + 64K + 22K)
    let payload_size = CHUNK_SIZE * 2 + 22528;
    let mut original_file_data = Vec::with_capacity(payload_size);
    for i in 0..payload_size {
        original_file_data.push((i % 253) as u8);
    }

    // Compute expected BLAKE3 hash
    let mut pre_hasher = FileHasher::new();
    pre_hasher.update(&original_file_data);
    let expected_digest = pre_hasher.finalize();

    let file_entry = ManifestFileEntry {
        name: "test_large.bin".to_string(),
        relative_path: "payloads/test_large.bin".to_string(),
        size: payload_size as u64,
        blake3_hash: expected_digest.to_hex(),
    };
    let manifest = SessionManifest::new(vec![file_entry.clone()]);
    assert_eq!(manifest.total_chunks(CHUNK_SIZE), 3);

    // 4. Sender generates Manifest Wire Frame
    let manifest_frame_bytes = sender_pipeline.create_manifest_frame(&manifest).unwrap();
    
    // Receiver processes Manifest Wire Frame
    let event = receiver_pipeline.process_frame(&manifest_frame_bytes).unwrap();
    match event {
        ReceiverEvent::ManifestReceived(received_manifest) => {
            assert_eq!(received_manifest, manifest);
        }
        _ => panic!("Expected ManifestReceived event"),
    }

    // Receiver generates CheckpointAck for Manifest (seq 0)
    let ack_bytes = receiver_pipeline.create_checkpoint_ack(0).unwrap();
    let ack_event = sender_pipeline.process_ack(&ack_bytes).unwrap();
    assert_eq!(ack_event, 0);

    // 5. Sender slices file into 64 KiB chunks and encrypts each into a Wire Frame
    let chunk_frames = sender_pipeline.slice_and_encrypt_file(&original_file_data).unwrap();
    assert_eq!(chunk_frames.len(), 3);

    // 6. Receiver receives each chunk frame over virtual loopback
    let mut reassembled_data = Vec::with_capacity(payload_size);
    let mut receiver_hasher = FileHasher::new();

    for (idx, frame_bytes) in chunk_frames.iter().enumerate() {
        // Verify frame header on the wire without decrypting
        let wire_frame = WireFrame::decode(frame_bytes).unwrap();
        assert_eq!(wire_frame.tag, FrameTag::ChunkData);
        assert_eq!(wire_frame.sequence_number, (idx + 1) as u32);

        // Process and decrypt frame
        let chunk_event = receiver_pipeline.process_frame(frame_bytes).unwrap();
        match chunk_event {
            ReceiverEvent::ChunkReceived { sequence_number, plaintext } => {
                assert_eq!(sequence_number, (idx + 1) as u32);
                receiver_hasher.update(&plaintext);
                reassembled_data.extend_from_slice(&plaintext);
            }
            _ => panic!("Expected ChunkReceived event"),
        }
    }

    // 7. Verify whole-file integrity with rolling BLAKE3 hasher
    assert_eq!(reassembled_data.len(), payload_size);
    assert_eq!(reassembled_data, original_file_data);
    assert!(receiver_hasher.verify_hex(&file_entry.blake3_hash));

    // 8. Receiver sends TransferComplete frame
    let complete_frame_bytes = receiver_pipeline.create_transfer_complete().unwrap();
    let complete_event = sender_pipeline.process_frame(&complete_frame_bytes).unwrap();
    assert_eq!(complete_event, FrameTag::TransferComplete);
}

#[test]
fn test_pipeline_tampered_frame_rejected() {
    let session_key = SessionKey::from_bytes([0x77u8; 32]);
    let session_iv = halo_core::kdf::SessionIv::from_bytes([0x88u8; 8]);

    let sender_cipher = ChunkCipher::new(&session_key, &session_iv);
    let receiver_cipher = ChunkCipher::new(&session_key, &session_iv);

    let mut sender = ChunkPipelineSender::new(sender_cipher);
    let mut receiver = ChunkPipelineReceiver::new(receiver_cipher);

    let manifest = SessionManifest::new(vec![]);
    let mut frame_bytes = sender.create_manifest_frame(&manifest).unwrap();

    // Tamper with ciphertext byte on the wire
    let last = frame_bytes.len() - 20;
    frame_bytes[last] ^= 0xEE;

    let res = receiver.process_frame(&frame_bytes);
    assert!(matches!(res, Err(PipelineError::Cipher(_))));
}

#[test]
fn test_pipeline_cancellation() {
    let session_key = SessionKey::from_bytes([0x33u8; 32]);
    let session_iv = halo_core::kdf::SessionIv::from_bytes([0x44u8; 8]);

    let sender_cipher = ChunkCipher::new(&session_key, &session_iv);
    let receiver_cipher = ChunkCipher::new(&session_key, &session_iv);

    let mut sender = ChunkPipelineSender::new(sender_cipher);
    let mut receiver = ChunkPipelineReceiver::new(receiver_cipher);

    // Sender sends Cancel frame
    let cancel_bytes = sender.create_cancel().unwrap();
    let event = receiver.process_frame(&cancel_bytes).unwrap();
    assert_eq!(event, ReceiverEvent::Cancelled);
}
