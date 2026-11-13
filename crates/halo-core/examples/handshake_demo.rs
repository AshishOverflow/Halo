//! Halo Protocol: Post-Quantum Handshake Live Demonstration
//!
//! Run with:
//!     cargo run --example handshake_demo -p halo-core

use halo_core::error::CryptoError;
use halo_core::handshake::{HandshakeAnswer, HandshakeInitiator, HandshakeOffer, HandshakeResponder};

fn print_divider(title: &str) {
    println!("\n================================================================================");
    println!("  {title}");
    println!("================================================================================");
}

fn truncate_hex(bytes: &[u8], keep: usize) -> String {
    let hex_full = hex::encode(bytes);
    if hex_full.len() > keep * 2 {
        format!("{}...{} ({} bytes total)", &hex_full[..keep], &hex_full[hex_full.len() - keep..], bytes.len())
    } else {
        hex_full
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("\n╔══════════════════════════════════════════════════════════════════════════════╗");
    println!("║                    HALO PROTOCOL: POST-QUANTUM DEMO                          ║");
    println!("║       NIST FIPS 203 (ML-KEM-768) + FIPS 204 (ML-DSA-65) + Hybrid HKDF        ║");
    println!("╚══════════════════════════════════════════════════════════════════════════════╝");

    // -------------------------------------------------------------------------
    // Phase 1: Rendezvous & Out-of-Band Room Secret Generation
    // -------------------------------------------------------------------------
    print_divider("PHASE 1: OUT-OF-BAND ROOM SECRET SETUP");

    let session_id = "halo-sess-8f3a9e21b7c4";
    let room_secret = b"url-fragment-secret-32-bytes!!"; // Found only in client URL `#key=...`

    println!("Alice generates a shareable rendezvous link:");
    println!("  URL: https://halo.app/#room={session_id}&key={}", std::str::from_utf8(room_secret)?);
    println!("  [*] The key after '#' is NEVER sent over HTTP to any signaling relay server.");

    // Alice initializes her handshake engine
    let alice = HandshakeInitiator::new(session_id.to_string(), room_secret.to_vec())?;
    println!("  [+] Alice generated ephemeral ML-KEM-768 keypair and ML-DSA-65 signing keypair.");

    // Bob opens the link, extracting session_id and room_secret from URL fragment
    let bob = HandshakeResponder::new(session_id.to_string(), room_secret.to_vec())?;
    println!("  [+] Bob received the link and generated ephemeral keypairs.");

    // -------------------------------------------------------------------------
    // Phase 2: Alice creates Offer and signs Signaling Transcript
    // -------------------------------------------------------------------------
    print_divider("PHASE 2: ALICE GENERATES SIGNED PQC OFFER");

    let alice_sdp = "v=0\r\no=alice 3847291 1 IN IP4 192.168.1.10\r\ns=-\r\nt=0 0\r\n";
    let offer: HandshakeOffer = alice.create_offer(alice_sdp)?;

    println!("Alice prepares HandshakeOffer:");
    println!("  • ML-KEM-768 Public Key : {}", truncate_hex(offer.sender_kem_pk.as_bytes(), 12));
    println!("  • ML-DSA-65 Public Key  : {}", truncate_hex(offer.sender_dsa_pk.as_bytes(), 12));
    println!("  • WebRTC SDP Offer      : {} bytes", offer.sdp.len());
    println!("  • ML-DSA-65 Signature   : {}", truncate_hex(offer.signature.as_bytes(), 12));

    // Serialize to JSON envelope (as sent over Go WebSocket relay)
    let offer_json = serde_json::to_string_pretty(&offer)?;
    println!("\nSerialized JSON Envelope to send through Go Signaling Relay:");
    println!("  Envelope length: {} bytes", offer_json.len());

    // -------------------------------------------------------------------------
    // Phase 3: Bob verifies Offer, encapsulates secret, and returns Answer
    // -------------------------------------------------------------------------
    print_divider("PHASE 3: BOB VERIFIES ALICE'S OFFER & ENCAPSULATES SECRET");

    let received_offer: HandshakeOffer = serde_json::from_str(&offer_json)?;
    let bob_sdp = "v=0\r\no=bob 9918231 1 IN IP4 192.168.1.20\r\ns=-\r\nt=0 0\r\n";

    println!("Bob processes Alice's offer:");
    println!("  1. Bob verifies Alice's ML-DSA-65 signature over canonical offer transcript... OK");
    println!("  2. Bob encapsulates a 256-bit quantum-resistant shared secret using Alice's ML-KEM key...");

    let (answer, bob_result) = bob.accept_offer_and_respond(&received_offer, bob_sdp)?;

    println!("  3. Bob generates HandshakeAnswer chained to Alice's offer signature:");
    println!("     • KEM Ciphertext     : {}", truncate_hex(answer.ciphertext.as_bytes(), 12));
    println!("     • Bob ML-KEM PubKey  : {}", truncate_hex(answer.receiver_kem_pk.as_bytes(), 12));
    println!("     • Bob ML-DSA PubKey  : {}", truncate_hex(answer.receiver_dsa_pk.as_bytes(), 12));
    println!("     • ML-DSA-65 Signature: {}", truncate_hex(answer.signature.as_bytes(), 12));

    let answer_json = serde_json::to_string_pretty(&answer)?;
    println!("\nSerialized JSON Answer to send back through Go Signaling Relay:");
    println!("  Envelope length: {} bytes", answer_json.len());

    // -------------------------------------------------------------------------
    // Phase 4: Alice decapsulates secret & derives matching session key
    // -------------------------------------------------------------------------
    print_divider("PHASE 4: ALICE COMPLETES HANDSHAKE");

    let received_answer: HandshakeAnswer = serde_json::from_str(&answer_json)?;

    println!("Alice receives Bob's answer:");
    println!("  1. Alice verifies Bob's ML-DSA-65 signature over chained transcript... OK");
    println!("  2. Alice decapsulates ML-KEM-768 ciphertext using her private key... OK");
    println!("  3. Both peers compute: K_session = HKDF(ikm = SS, salt = RoomSecret, info = 'halo-v1-session')");

    let alice_result = alice.accept_answer(&received_answer)?;

    // -------------------------------------------------------------------------
    // Phase 5: Verification & Human-Readable SAS Comparison
    // -------------------------------------------------------------------------
    print_divider("PHASE 5: DERIVED SESSION KEYS & SHORT AUTHENTICATION STRINGS (SAS)");

    let alice_key_hex = hex::encode(alice_result.session_key.as_bytes());
    let bob_key_hex = hex::encode(bob_result.session_key.as_bytes());

    println!("Alice's Derived Session Key : {}", alice_key_hex);
    println!("Bob's Derived Session Key   : {}", bob_key_hex);

    assert_eq!(alice_key_hex, bob_key_hex, "Cryptographic keys must match!");
    println!("  => MATCH: Both peers derived identical 256-bit AES-GCM session keys!");

    println!("\nHuman-Readable Out-of-Band Short Authentication Strings (SAS):");
    println!("  Alice screen displays: {}", alice_result.sas);
    println!("  Bob screen displays  : {}", bob_result.sas);

    assert_eq!(alice_result.sas.to_string(), bob_result.sas.to_string());
    println!("  => MATCH: Visual emojis and words match across screens!");

    // -------------------------------------------------------------------------
    // Phase 6: Man-in-the-Middle (MitM) Tamper Attack Simulation
    // -------------------------------------------------------------------------
    print_divider("SECURITY TEST: RELAY TAMPER ATTACK DETECTION");

    println!("Simulating a malicious relay altering Alice's SDP offer in transit...");
    let mut tampered_offer = offer.clone();
    tampered_offer.sdp = "v=0\r\no=evil-mitm 666 1 IN IP4 6.6.6.6\r\n".to_string();

    match bob.accept_offer_and_respond(&tampered_offer, bob_sdp) {
        Err(CryptoError::SignatureVerificationFailed) => {
            println!("  [V] SUCCESS: Bob detected tampering! Signature verification failed.");
            println!("      Connection dropped before any key agreement occurred.");
        }
        _ => panic!("Tampering should have failed verification!"),
    }

    print_divider("PROTOCOL HANDSHAKE COMPLETE");
    println!("All ephemeral private keys and secret buffers are zeroized upon drop.");
    println!("The connection is now fully authenticated and ready for 64 KiB chunk streaming!\n");

    Ok(())
}
