use halo_core::crypto::{KemKeyPair, KemPublicKey, KemPrivateKey, KemCiphertext, SharedSecret};

#[test]
fn test_kem_keygen_encap_decap_agreement() {
    // 1. Generate keypair for receiver
    let keypair = KemKeyPair::generate().expect("keypair generation should succeed");
    let public_key: KemPublicKey = keypair.public_key();
    let private_key: &KemPrivateKey = keypair.private_key();

    // Verify key sizes according to FIPS 203 ML-KEM-768
    // Public key: 1184 bytes, Ciphertext: 1088 bytes, Shared secret: 32 bytes (256 bits)
    let pk_bytes = public_key.as_bytes();
    assert_eq!(pk_bytes.len(), 1184);

    // 2. Encapsulate shared secret using receiver's public key (sender side)
    let (ciphertext, sender_secret): (KemCiphertext, SharedSecret) = public_key
        .encapsulate()
        .expect("encapsulation should succeed");

    assert_eq!(ciphertext.as_bytes().len(), 1088);
    assert_eq!(sender_secret.as_bytes().len(), 32);

    // 3. Decapsulate shared secret using receiver's private key (receiver side)
    let receiver_secret: SharedSecret = private_key
        .decapsulate(&ciphertext)
        .expect("decapsulation should succeed");

    assert_eq!(receiver_secret.as_bytes().len(), 32);

    // 4. Sender and receiver secrets must match byte-for-byte
    assert_eq!(sender_secret.as_bytes(), receiver_secret.as_bytes());
}

#[test]
fn test_kem_serialization_roundtrip() {
    let keypair = KemKeyPair::generate().expect("keypair generation should succeed");
    let pk_bytes = keypair.public_key().as_bytes().to_vec();
    let reconstructed_pk = KemPublicKey::from_bytes(&pk_bytes).expect("deserialization should succeed");
    assert_eq!(reconstructed_pk.as_bytes(), pk_bytes.as_slice());

    let (ciphertext, _) = reconstructed_pk.encapsulate().expect("encapsulate with reconstructed pk");
    let ct_bytes = ciphertext.as_bytes().to_vec();
    let reconstructed_ct = KemCiphertext::from_bytes(&ct_bytes).expect("deserialization should succeed");
    assert_eq!(reconstructed_ct.as_bytes(), ct_bytes.as_slice());
}
