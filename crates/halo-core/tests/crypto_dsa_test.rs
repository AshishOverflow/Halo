use halo_core::crypto::{SigKeyPair, SigPublicKey, SigPrivateKey, Signature};

#[test]
fn test_dsa_keygen_sign_verify() {
    let keypair = SigKeyPair::generate().expect("ML-DSA-65 keygen should succeed");
    let public_key: SigPublicKey = keypair.public_key();
    let private_key: &SigPrivateKey = keypair.private_key();

    // Verify key sizes according to FIPS 204 ML-DSA-65
    // Public key: 1952 bytes, Signature: 3309 bytes
    let pk_bytes = public_key.as_bytes();
    assert_eq!(pk_bytes.len(), 1952);

    let message = b"SignalingTranscript: Offer { ml_kem_pk: ... }";

    // Sign message
    let signature: Signature = private_key.sign(message).expect("signing should succeed");
    assert_eq!(signature.as_bytes().len(), 3309);

    // Verify valid signature
    let is_valid = public_key.verify(message, &signature).expect("verification should succeed");
    assert!(is_valid, "Valid signature must verify successfully");

    // Verify tampered message fails
    let tampered_message = b"SignalingTranscript: Offer { ml_kem_pk: TAMPERED }";
    let is_valid_tampered = public_key.verify(tampered_message, &signature).expect("verification should run");
    assert!(!is_valid_tampered, "Tampered message must fail verification");

    // Verify tampered signature fails
    let mut bad_sig_bytes = signature.as_bytes().to_vec();
    bad_sig_bytes[10] ^= 0xff;
    if let Ok(bad_sig) = Signature::from_bytes(&bad_sig_bytes) {
        let is_valid_bad_sig = public_key.verify(message, &bad_sig).unwrap_or(false);
        assert!(!is_valid_bad_sig, "Corrupted signature must fail verification");
    }
}

#[test]
fn test_dsa_serialization_roundtrip() {
    let keypair = SigKeyPair::generate().expect("keygen should succeed");
    let pk_bytes = keypair.public_key().as_bytes().to_vec();
    let reconstructed_pk = SigPublicKey::from_bytes(&pk_bytes).expect("pk deserialization should succeed");
    assert_eq!(reconstructed_pk.as_bytes(), pk_bytes.as_slice());

    let message = b"canonical transcript bytes";
    let sig = keypair.private_key().sign(message).expect("signing");
    let sig_bytes = sig.as_bytes().to_vec();
    let reconstructed_sig = Signature::from_bytes(&sig_bytes).expect("sig deserialization should succeed");
    assert_eq!(reconstructed_sig.as_bytes(), sig_bytes.as_slice());

    assert!(reconstructed_pk.verify(message, &reconstructed_sig).expect("verify roundtrip"));
}
