use halo_core::hasher::{FileHasher, HashDigest, HasherError};

#[test]
fn test_hasher_incremental_streaming_matches_known_digest() {
    let mut hasher = FileHasher::new();
    let data_part1 = b"Hello, ";
    let data_part2 = b"Halo post-quantum world!";
    let full_data = b"Hello, Halo post-quantum world!";

    hasher.update(data_part1);
    assert_eq!(hasher.bytes_hashed(), data_part1.len() as u64);

    hasher.update(data_part2);
    assert_eq!(hasher.bytes_hashed(), full_data.len() as u64);

    let digest = hasher.finalize();
    
    // Compare with independent BLAKE3 computation of full_data
    let expected_hash = blake3::hash(full_data);
    assert_eq!(digest.as_bytes(), expected_hash.as_bytes());
    assert_eq!(digest.to_hex(), expected_hash.to_hex().as_str());

    // Verification methods
    assert!(hasher.verify_hex(&expected_hash.to_hex().as_str()));
    assert!(hasher.verify_bytes(expected_hash.as_bytes()));
    assert!(!hasher.verify_hex("0000000000000000000000000000000000000000000000000000000000000000"));
}

#[test]
fn test_hasher_multi_chunk_64k_streaming() {
    let chunk_size = 64 * 1024;
    // Generate 3 chunks of test data
    let total_size = chunk_size * 2 + 12345;
    let mut full_payload = Vec::with_capacity(total_size);
    for i in 0..total_size {
        full_payload.push((i % 251) as u8);
    }

    let mut hasher = FileHasher::new();
    for chunk in full_payload.chunks(chunk_size) {
        hasher.update(chunk);
    }

    assert_eq!(hasher.bytes_hashed(), total_size as u64);
    let expected = blake3::hash(&full_payload);
    assert_eq!(hasher.finalize().as_bytes(), expected.as_bytes());
}

#[test]
fn test_hash_digest_hex_conversion() {
    let valid_hex = "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262";
    let digest = HashDigest::from_hex(valid_hex).expect("valid hex");
    assert_eq!(digest.to_hex(), valid_hex);

    // Invalid length
    assert!(matches!(
        HashDigest::from_hex("abcd"),
        Err(HasherError::InvalidHexLength { expected: 64, actual: 4 })
    ));

    // Invalid character
    assert!(matches!(
        HashDigest::from_hex("zz1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262"),
        Err(HasherError::InvalidHexCharacter(_))
    ));
}
