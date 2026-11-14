use halo_core::manifest::{ManifestError, ManifestFileEntry, SessionManifest};

#[test]
fn test_session_manifest_serialization_roundtrip() {
    let files = vec![
        ManifestFileEntry {
            name: "test.txt".to_string(),
            relative_path: "docs/test.txt".to_string(),
            size: 1024,
            blake3_hash: "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262".to_string(),
        },
        ManifestFileEntry {
            name: "image.png".to_string(),
            relative_path: "images/image.png".to_string(),
            size: 204800,
            blake3_hash: "0000000000000000000000000000000000000000000000000000000000000000".to_string(),
        },
    ];

    let manifest = SessionManifest::new(files);
    assert_eq!(manifest.files.len(), 2);
    assert_eq!(manifest.total_size(), 1024 + 204800);

    let bytes = manifest.to_bytes().expect("serialization to bytes succeeds");
    let deserialized = SessionManifest::from_bytes(&bytes).expect("deserialization from bytes succeeds");

    assert_eq!(manifest, deserialized);
    assert_eq!(deserialized.total_chunks(64 * 1024), 1 + 4); // 1024 -> 1 chunk; 204800 / 65536 = 3.125 -> 4 chunks. Total 5
}

#[test]
fn test_manifest_empty_files_validation() {
    let empty_manifest = SessionManifest::new(vec![]);
    assert_eq!(empty_manifest.total_size(), 0);
    assert_eq!(empty_manifest.total_chunks(64 * 1024), 0);

    let bytes = empty_manifest.to_bytes().unwrap();
    let decoded = SessionManifest::from_bytes(&bytes).unwrap();
    assert_eq!(decoded.files.len(), 0);

    // Single zero-byte file counts as 1 chunk frame
    let zero_byte_manifest = SessionManifest::new(vec![ManifestFileEntry {
        name: "empty.bin".to_string(),
        relative_path: "empty.bin".to_string(),
        size: 0,
        blake3_hash: "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262".to_string(),
    }]);
    assert_eq!(zero_byte_manifest.total_size(), 0);
    assert_eq!(zero_byte_manifest.total_chunks(64 * 1024), 1);
}

#[test]
fn test_manifest_deserialization_invalid_json() {
    let invalid_bytes = b"{ not valid json }";
    let res = SessionManifest::from_bytes(invalid_bytes);
    assert!(matches!(res, Err(ManifestError::JsonError(_))));
}
