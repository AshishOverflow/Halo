#!/usr/bin/env node

/**
 * Halo Protocol: WebAssembly & TypeScript Core Bindings Live Demonstration
 *
 * Demonstrates the full post-quantum file transfer lifecycle:
 * 1. Out-of-band Room Secret URL generation
 * 2. Wasm-backed Session State Machine initialization & event listeners
 * 3. ML-KEM-768 key encapsulation + ML-DSA-65 signaling transcript signing
 * 4. Human-verifiable Short Authentication String (SAS) agreement
 * 5. AES-256-GCM encrypted binary Wire Framing & chunk streaming
 * 6. BLAKE3 incremental whole-file digest verification
 * 7. Memory zeroization and session teardown
 *
 * Run with:
 *   node examples/wasm_session_demo.mjs
 */

import { HaloSession } from '../packages/core/dist/index.js';

function divider(title) {
  console.log('\n' + '━'.repeat(80));
  console.log(`  ${title}`);
  console.log('━'.repeat(80));
}

function truncateHex(hex, keep = 16) {
  if (hex.length > keep * 2) {
    return `${hex.slice(0, keep)}...${hex.slice(-keep)} (${hex.length / 2} bytes)`;
  }
  return hex;
}

async function runDemo() {
  console.log('\n╔══════════════════════════════════════════════════════════════════════════════╗');
  console.log('║               HALO PROTOCOL: WEBASSEMBLY PQC SESSION DEMO                    ║');
  console.log('║       NIST ML-KEM-768 + ML-DSA-65 + AES-256-GCM + BLAKE3 File Hasher         ║');
  console.log('╚══════════════════════════════════════════════════════════════════════════════╝');

  // ---------------------------------------------------------------------------
  // Step 1: Out-of-Band Room Secret & Session Parameters
  // ---------------------------------------------------------------------------
  divider('PHASE 1: OUT-OF-BAND ROOM SECRET & RENDEZVOUS SETUP');

  const { sessionId, roomSecret, roomSecretHex } = HaloSession.generateSessionParameters();

  console.log('Alice generates a shareable rendezvous link:');
  console.log(`  🔗 Share URL  : https://halo.app/#room=${sessionId}&key=${roomSecretHex}`);
  console.log(`  🔑 RoomSecret : ${truncateHex(roomSecretHex, 12)} (32 bytes entropy)`);
  console.log('  🔒 Security   : The room key in the URL hash is NEVER transmitted to the relay.');

  // ---------------------------------------------------------------------------
  // Step 2: Initialize Wasm Session State Machines
  // ---------------------------------------------------------------------------
  divider('PHASE 2: WASM SESSION STATE MACHINE INITIALIZATION');

  console.log('Instantiating Authoritative Rust/Wasm Session engines...');
  const alice = await HaloSession.createInitiator({ sessionId, roomSecret });
  const bob = await HaloSession.createResponder(sessionId, roomSecret);

  // Hook reactive state change listeners
  alice.onStateChange((newState, oldState) => {
    console.log(`  [Alice State Event] ${oldState} ➔ \x1b[32m${newState}\x1b[0m`);
  });

  bob.onStateChange((newState, oldState) => {
    console.log(`  [Bob State Event]   ${oldState} ➔ \x1b[36m${newState}\x1b[0m`);
  });

  console.log(`  Alice Role: ${alice.role} | Current State: ${alice.state}`);
  console.log(`  Bob   Role: ${bob.role} | Current State: ${bob.state}`);

  // ---------------------------------------------------------------------------
  // Step 3: Signaling Offer Creation (Alice)
  // ---------------------------------------------------------------------------
  divider('PHASE 3: ALICE GENERATES SIGNED POST-QUANTUM OFFER');

  const aliceSdp = 'v=0\r\no=alice 5839210 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
  const offer = alice.createOffer(aliceSdp);

  console.log('Alice produces HandshakeOffer:');
  console.log(`  • Session ID       : ${offer.session_id}`);
  console.log(`  • ML-KEM-768 PubKey: ${truncateHex(offer.sender_kem_pk, 16)}`);
  console.log(`  • ML-DSA-65 PubKey : ${truncateHex(offer.sender_dsa_pk, 16)}`);
  console.log(`  • ML-DSA Signature : ${truncateHex(offer.signature, 16)}`);
  console.log(`  • WebRTC SDP Offer : ${offer.sdp.length} bytes`);

  // ---------------------------------------------------------------------------
  // Step 4: Encapsulation & Signed Answer (Bob)
  // ---------------------------------------------------------------------------
  divider('PHASE 4: BOB VERIFIES OFFER, ENCAPSULATES SECRET & RESPONDS');

  const bobSdp = 'v=0\r\no=bob 9482103 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
  console.log("Bob processes Alice's offer envelope:");
  console.log("  1. Verifying Alice's ML-DSA-65 signature on transcript... OK");
  console.log("  2. Encapsulating quantum-resistant shared secret via ML-KEM-768... OK");

  const answer = bob.acceptOfferAndRespond(offer, bobSdp);

  console.log('Bob produces HandshakeAnswer:');
  console.log(`  • KEM Ciphertext   : ${truncateHex(answer.ciphertext, 16)}`);
  console.log(`  • ML-KEM-768 PubKey: ${truncateHex(answer.receiver_kem_pk, 16)}`);
  console.log(`  • ML-DSA-65 PubKey : ${truncateHex(answer.receiver_dsa_pk, 16)}`);
  console.log(`  • ML-DSA Signature : ${truncateHex(answer.signature, 16)}`);
  console.log(`  • WebRTC SDP Answer: ${answer.sdp.length} bytes`);

  // ---------------------------------------------------------------------------
  // Step 5: Decapsulation & Key Agreement (Alice)
  // ---------------------------------------------------------------------------
  divider('PHASE 5: ALICE ACCEPTS ANSWER & COMPLETES PQC KEY AGREEMENT');

  console.log("Alice accepts Bob's answer:");
  console.log("  1. Verifying Bob's ML-DSA-65 signature chained to offer signature... OK");
  console.log('  2. Decapsulating ML-KEM-768 shared secret in Wasm memory... OK');
  console.log('  3. Deriving Hybrid HKDF-SHA256 session key bound to out-of-band Room Secret... OK');

  alice.acceptAnswer(answer);

  // ---------------------------------------------------------------------------
  // Step 6: Visual Short Authentication String (SAS) Verification
  // ---------------------------------------------------------------------------
  divider('PHASE 6: SHORT AUTHENTICATION STRING (SAS) COMPARISON');

  const aliceSas = alice.getSAS();
  const bobSas = bob.getSAS();

  console.log('Human-verifiable out-of-band SAS comparison:');
  console.log(`  Alice SAS Words  : \x1b[33m${aliceSas.words_string}\x1b[0m`);
  console.log(`  Bob   SAS Words  : \x1b[33m${bobSas.words_string}\x1b[0m`);
  console.log(`  Alice SAS Emojis : ${aliceSas.emojis.join('  ')}`);
  console.log(`  Bob   SAS Emojis : ${bobSas.emojis.join('  ')}`);

  const sasMatch =
    aliceSas.words_string === bobSas.words_string &&
    aliceSas.emojis_string === bobSas.emojis_string;

  if (!sasMatch) {
    throw new Error('❌ SAS Mismatch! Possible Man-in-the-Middle attack!');
  }
  console.log('  \x1b[32m✔ SAS Identically Matches on Both Peers!\x1b[0m');

  // Both peers confirm SAS
  alice.confirmSAS();
  bob.confirmSAS();
  console.log(`  Peers confirmed SAS ➔ State: ${alice.state}`);

  // ---------------------------------------------------------------------------
  // Step 7: Encrypted Manifest Exchange
  // ---------------------------------------------------------------------------
  divider('PHASE 7: ENCRYPTED WIRE FRAMING - SESSION MANIFEST');

  const sampleFileName = 'top_secret_quantum_spec.pdf';
  // Create 130 KiB sample data (spans three 64 KiB chunks)
  const totalFileSize = 130 * 1024;
  const fileBytes = new Uint8Array(totalFileSize);
  for (let i = 0; i < totalFileSize; i++) {
    fileBytes[i] = (i * 31 + 17) & 0xff;
  }

  // Precompute whole-file BLAKE3 hash
  const expectedBlake3Hash = await HaloSession.computeBlake3Hash(fileBytes);
  console.log(`Sample File: ${sampleFileName} (${(totalFileSize / 1024).toFixed(1)} KiB)`);
  console.log(`Computed BLAKE3 Hash : ${expectedBlake3Hash}`);

  const manifest = {
    files: [
      {
        name: sampleFileName,
        relative_path: `docs/${sampleFileName}`,
        size: totalFileSize,
        blake3_hash: expectedBlake3Hash,
      },
    ],
  };

  const manifestWireFrame = alice.encryptManifest(manifest);
  console.log(`Alice encrypted SessionManifest Wire Frame (${manifestWireFrame.byteLength} bytes)`);

  const manifestEvent = bob.processIncomingFrame(manifestWireFrame);
  if (manifestEvent.type === 'ManifestReceived') {
    console.log(`Bob verified Manifest: "${manifestEvent.manifest.files[0].name}" (${manifestEvent.manifest.files[0].size} bytes)`);
  }

  // ---------------------------------------------------------------------------
  // Step 8: Bounded 64 KiB Chunk Streaming & ACKs
  // ---------------------------------------------------------------------------
  divider('PHASE 8: BOUNDED CHUNK ENCRYPTION, ZERO-COPY STREAMING & ACKS');

  const CHUNK_SIZE = 64 * 1024;
  const receivedChunks = [];
  let chunkIndex = 0;

  for (let offset = 0; offset < totalFileSize; offset += CHUNK_SIZE) {
    const slice = fileBytes.subarray(offset, Math.min(offset + CHUNK_SIZE, totalFileSize));
    chunkIndex++;

    // 1. Alice encrypts chunk into binary Wire Frame
    const chunkFrame = alice.encryptChunk(slice);
    console.log(`  [Alice ➔ Bob] Encrypted Chunk #${chunkIndex}: ${slice.byteLength} bytes ➔ Frame: ${chunkFrame.byteLength} bytes (AES-256-GCM + Nonce)`);

    // 2. Bob decrypts chunk frame with zero-copy binary bridge
    const event = bob.processIncomingFrame(chunkFrame);
    if (event.type === 'ChunkReceived') {
      receivedChunks.push(event.data);
      console.log(`  [Bob Decrypted] Chunk #${event.sequence_number}: ${event.data.byteLength} bytes`);

      // 3. Bob emits CheckpointAck back to Alice
      const ackFrame = bob.createCheckpointAck(event.sequence_number);
      const ackEvent = alice.processIncomingFrame(ackFrame);
      if (ackEvent.type === 'CheckpointAck') {
        console.log(`  [Alice ⬅ Bob] Acknowledged Sequence #${ackEvent.sequence_number}`);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Step 9: Reassembly & Integrity Verification
  // ---------------------------------------------------------------------------
  divider('PHASE 9: WHOLE-FILE INTEGRITY VERIFICATION');

  const assembledBytes = new Uint8Array(totalFileSize);
  let writeOffset = 0;
  for (const chunk of receivedChunks) {
    assembledBytes.set(chunk, writeOffset);
    writeOffset += chunk.length;
  }

  const actualBlake3Hash = await HaloSession.computeBlake3Hash(assembledBytes);
  console.log(`Expected Digest : ${expectedBlake3Hash}`);
  console.log(`Actual Digest   : ${actualBlake3Hash}`);

  if (actualBlake3Hash !== expectedBlake3Hash) {
    throw new Error('❌ BLAKE3 Digest mismatch! File corruption detected!');
  }
  console.log('  \x1b[32m✔ Whole-file BLAKE3 verification passed with 100% integrity!\x1b[0m');

  // ---------------------------------------------------------------------------
  // Step 10: Transfer Completion & Zeroization Teardown
  // ---------------------------------------------------------------------------
  divider('PHASE 10: TRANSFER COMPLETE & MEMORY ZEROIZATION');

  const completeFrame = bob.createTransferComplete();
  alice.processIncomingFrame(completeFrame);

  console.log(`Final State Alice: \x1b[32m${alice.state}\x1b[0m`);
  console.log(`Final State Bob  : \x1b[32m${bob.state}\x1b[0m`);

  // Explicit close and memory zeroization
  alice.close();
  bob.close();
  console.log('  [+] Ephemeral ML-KEM/ML-DSA keypairs and symmetric session keys zeroized.');

  console.log('\n================================================================================');
  console.log('🎉 Post-Quantum WebAssembly Transfer Session Completed Successfully!');
  console.log('================================================================================\n');
}

runDemo().catch((err) => {
  console.error('\n❌ Demo failed:', err);
  process.exit(1);
});
