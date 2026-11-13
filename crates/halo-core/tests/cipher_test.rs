use halo_core::cipher::{ChunkCipher, CipherError};
use halo_core::kdf::{SessionIv, SessionKey};
use halo_core::wire::FrameTag;

#[test]
fn test_chunk_cipher_encrypt_decrypt_roundtrip() {
    let key_bytes = [0x42u8; 32];
    let iv_bytes = [0x19u8; 8];
    let session_key = SessionKey::from_bytes(key_bytes);
    let session_iv = SessionIv::from_bytes(iv_bytes);

    let cipher = ChunkCipher::new(&session_key, &session_iv);
    let plaintext = b"Top secret post-quantum payload data to encrypt and stream";

    let frame = cipher
        .encrypt_frame(FrameTag::ChunkData, 1, plaintext)
        .expect("encryption succeeds");

    assert_eq!(frame.tag, FrameTag::ChunkData);
    assert_eq!(frame.sequence_number, 1);
    assert_eq!(frame.payload.len(), plaintext.len());
    // Ciphertext must not match plaintext
    assert_ne!(frame.payload.as_slice(), plaintext.as_slice());

    // Decrypt
    let decrypted = cipher.decrypt_frame(&frame).expect("decryption succeeds");
    assert_eq!(decrypted.as_slice(), plaintext.as_slice());
}

#[test]
fn test_chunk_cipher_tampered_ciphertext_fails() {
    let session_key = SessionKey::from_bytes([0x55u8; 32]);
    let session_iv = SessionIv::from_bytes([0x77u8; 8]);
    let cipher = ChunkCipher::new(&session_key, &session_iv);

    let plaintext = b"Authenticated chunk data";
    let mut frame = cipher
        .encrypt_frame(FrameTag::ChunkData, 5, plaintext)
        .unwrap();

    // Tamper with ciphertext payload
    frame.payload[0] ^= 0xFF;

    let res = cipher.decrypt_frame(&frame);
    assert!(matches!(res, Err(CipherError::AuthenticationFailed)));
}

#[test]
fn test_chunk_cipher_tampered_sequence_number_fails() {
    let session_key = SessionKey::from_bytes([0x12u8; 32]);
    let session_iv = SessionIv::from_bytes([0x34u8; 8]);
    let cipher = ChunkCipher::new(&session_key, &session_iv);

    let plaintext = b"Authenticated sequence number test";
    let mut frame = cipher
        .encrypt_frame(FrameTag::ChunkData, 10, plaintext)
        .unwrap();

    // Attacker modifies sequence number in the frame
    frame.sequence_number = 11;

    let res = cipher.decrypt_frame(&frame);
    assert!(matches!(res, Err(CipherError::AuthenticationFailed)));
}

#[test]
fn test_chunk_cipher_tampered_tag_fails() {
    let session_key = SessionKey::from_bytes([0x88u8; 32]);
    let session_iv = SessionIv::from_bytes([0x99u8; 8]);
    let cipher = ChunkCipher::new(&session_key, &session_iv);

    let plaintext = b"Tagged frame payload";
    let mut frame = cipher
        .encrypt_frame(FrameTag::Manifest, 0, plaintext)
        .unwrap();

    // Tamper with tag in header (protected by AAD)
    frame.tag = FrameTag::ChunkData;

    let res = cipher.decrypt_frame(&frame);
    assert!(matches!(res, Err(CipherError::AuthenticationFailed)));
}

#[test]
fn test_chunk_cipher_nonce_construction() {
    let session_iv = SessionIv::from_bytes([1, 2, 3, 4, 5, 6, 7, 8]);
    let seq = 0x01020304u32;
    let nonce = ChunkCipher::build_nonce(&session_iv, seq);

    // Expected 12 bytes: 8 bytes IV || 4 bytes Sequence Number (BE)
    let expected_nonce: [u8; 12] = [1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4];
    assert_eq!(nonce, expected_nonce);
}
