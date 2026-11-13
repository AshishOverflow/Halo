use halo_core::crypto::{KemKeyPair, SigKeyPair, SharedSecret};
use halo_core::kdf::derive_session_key;
use zeroize::Zeroize;

#[test]
fn test_shared_secret_zeroization() {
    let mut secret = SharedSecret::from_bytes([0x42; 32]);
    assert_eq!(secret.as_bytes(), &[0x42; 32]);
    secret.zeroize();
    assert_eq!(secret.as_bytes(), &[0x00; 32]);
}

#[test]
fn test_session_key_zeroization() {
    let ss = SharedSecret::from_bytes([0x88; 32]);
    let mut key = derive_session_key(&ss, b"salt").unwrap();
    assert_ne!(key.as_bytes(), &[0x00; 32]);
    key.zeroize();
    assert_eq!(key.as_bytes(), &[0x00; 32]);
}

#[test]
fn test_kem_private_key_zeroize() {
    let keypair = KemKeyPair::generate().expect("kem keygen");
    let mut priv_key = keypair.private_key_cloned();
    priv_key.zeroize();
}

#[test]
fn test_dsa_private_key_zeroize() {
    let keypair = SigKeyPair::generate().expect("dsa keygen");
    let mut priv_key = keypair.private_key_cloned();
    priv_key.zeroize();
}
