use halo_core::crypto::SharedSecret;
use halo_core::kdf::{derive_session_key, SESSION_KEY_BYTES};
use halo_core::sas::ShortAuthenticationString;
use zeroize::Zeroize;

#[test]
fn test_session_key_derivation_agreement_and_binding() {
    let shared_secret_bytes = [0x55u8; 32];
    let sender_ss = SharedSecret::from_bytes(shared_secret_bytes);
    let receiver_ss = SharedSecret::from_bytes(shared_secret_bytes);

    let room_secret = b"halo-test-room-secret-32-bytes!!";

    // 1. Both peers derive session key with identical shared secret and room secret
    let sender_key = derive_session_key(&sender_ss, room_secret).expect("sender kdf");
    let receiver_key = derive_session_key(&receiver_ss, room_secret).expect("receiver kdf");

    assert_eq!(sender_key.as_bytes().len(), SESSION_KEY_BYTES);
    assert_eq!(sender_key.as_bytes(), receiver_key.as_bytes(), "Session keys must match byte-for-byte");

    // 2. Different room secret produces completely different session key
    let wrong_room_secret = b"different-room-secret-tampered!!";
    let attacker_key = derive_session_key(&sender_ss, wrong_room_secret).expect("attacker kdf");
    assert_ne!(sender_key.as_bytes(), attacker_key.as_bytes(), "Different room secrets must yield distinct keys");

    // 3. Different shared secret produces completely different session key
    let different_ss = SharedSecret::from_bytes([0x99u8; 32]);
    let other_key = derive_session_key(&different_ss, room_secret).expect("other kdf");
    assert_ne!(sender_key.as_bytes(), other_key.as_bytes(), "Different shared secrets must yield distinct keys");
}

#[test]
fn test_session_key_zeroization() {
    let ss = SharedSecret::from_bytes([0x77u8; 32]);
    let mut key = derive_session_key(&ss, b"room-secret").expect("kdf");
    assert_ne!(key.as_bytes(), &[0u8; SESSION_KEY_BYTES]);
    key.zeroize();
    assert_eq!(key.as_bytes(), &[0u8; SESSION_KEY_BYTES]);
}

#[test]
fn test_sas_generation_and_matching() {
    let ss = SharedSecret::from_bytes([0x33u8; 32]);
    let room_secret = b"room-secret-for-sas-test";

    let key1 = derive_session_key(&ss, room_secret).expect("kdf 1");
    let key2 = derive_session_key(&ss, room_secret).expect("kdf 2");

    let sas1 = ShortAuthenticationString::from_session_key(&key1);
    let sas2 = ShortAuthenticationString::from_session_key(&key2);

    // Matching session keys MUST generate identical SAS words and emojis
    assert_eq!(sas1.words(), sas2.words());
    assert_eq!(sas1.emojis(), sas2.emojis());
    assert_eq!(sas1.to_string(), sas2.to_string());
    assert!(!sas1.words().is_empty());
    assert!(!sas1.emojis().is_empty());

    // Different session key MUST generate different SAS
    let different_key = derive_session_key(&ss, b"wrong-room-secret").expect("diff kdf");
    let sas_diff = ShortAuthenticationString::from_session_key(&different_key);
    assert_ne!(sas1.words(), sas_diff.words());
    assert_ne!(sas1.emojis(), sas_diff.emojis());
}
