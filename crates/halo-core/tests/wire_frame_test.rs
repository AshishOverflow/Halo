use halo_core::wire::{FrameTag, WireError, WireFrame};

#[test]
fn test_wire_frame_encode_decode_roundtrip() {
    let payload = vec![0x11, 0x22, 0x33, 0x44, 0x55];
    let auth_tag = [0xAA; 16];
    let frame = WireFrame {
        tag: FrameTag::ChunkData,
        sequence_number: 42,
        payload: payload.clone(),
        auth_tag,
    };

    let encoded = frame.encode();
    // Header (12 bytes) + payload (5 bytes) + tag (16 bytes) = 33 bytes
    assert_eq!(encoded.len(), 12 + 5 + 16);

    // Verify header layout:
    // [0] = tag (0x02)
    // [1..4] = reserved (0, 0, 0)
    // [4..8] = sequence_number (42 as u32 BE)
    // [8..12] = payload length (5 as u32 BE)
    assert_eq!(encoded[0], 0x02);
    assert_eq!(&encoded[1..4], &[0, 0, 0]);
    assert_eq!(&encoded[4..8], &42u32.to_be_bytes());
    assert_eq!(&encoded[8..12], &5u32.to_be_bytes());

    // Payload slice
    assert_eq!(&encoded[12..17], payload.as_slice());

    // Auth tag
    assert_eq!(&encoded[17..33], &auth_tag);

    // Decode and verify
    let decoded = WireFrame::decode(&encoded).expect("decode should succeed");
    assert_eq!(decoded.tag, FrameTag::ChunkData);
    assert_eq!(decoded.sequence_number, 42);
    assert_eq!(decoded.payload, payload);
    assert_eq!(decoded.auth_tag, auth_tag);
}

#[test]
fn test_wire_frame_tags_values() {
    assert_eq!(FrameTag::Manifest as u8, 0x01);
    assert_eq!(FrameTag::ChunkData as u8, 0x02);
    assert_eq!(FrameTag::CheckpointAck as u8, 0x03);
    assert_eq!(FrameTag::TransferComplete as u8, 0x04);
    assert_eq!(FrameTag::Cancel as u8, 0x05);

    assert_eq!(FrameTag::from_u8(0x01).unwrap(), FrameTag::Manifest);
    assert_eq!(FrameTag::from_u8(0x02).unwrap(), FrameTag::ChunkData);
    assert_eq!(FrameTag::from_u8(0x03).unwrap(), FrameTag::CheckpointAck);
    assert_eq!(FrameTag::from_u8(0x04).unwrap(), FrameTag::TransferComplete);
    assert_eq!(FrameTag::from_u8(0x05).unwrap(), FrameTag::Cancel);

    // Invalid tag
    assert!(matches!(FrameTag::from_u8(0x00), Err(WireError::InvalidTag(0x00))));
    assert!(matches!(FrameTag::from_u8(0x06), Err(WireError::InvalidTag(0x06))));
}

#[test]
fn test_wire_frame_decode_errors() {
    // Too short (less than 28 bytes header + tag)
    let too_short = vec![0x01; 20];
    assert!(matches!(
        WireFrame::decode(&too_short),
        Err(WireError::BufferTooShort { expected_at_least: 28, actual: 20 })
    ));

    // Header says payload length is 100 bytes, but buffer only has 30 bytes total
    let mut header = vec![
        0x01, 0x00, 0x00, 0x00, // Tag, Reserved
        0x00, 0x00, 0x00, 0x01, // Sequence number = 1
        0x00, 0x00, 0x00, 0x64, // Payload len = 100
    ];
    header.extend_from_slice(&[0u8; 18]); // total 30 bytes
    assert!(matches!(
        WireFrame::decode(&header),
        Err(WireError::PayloadLengthMismatch { expected_total: 128, actual: 30 })
    ));
}
