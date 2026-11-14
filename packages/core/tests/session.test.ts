import { describe, it, expect, vi } from 'vitest';
import { HaloSession } from '../src/index.js';
import type { SessionManifest, SessionState } from '../src/types.js';

describe('@halo/core WebAssembly & TypeScript Bindings', () => {
  it('generates cryptographically secure session parameters', () => {
    const params1 = HaloSession.generateSessionParameters();
    const params2 = HaloSession.generateSessionParameters();

    expect(params1.sessionId).toHaveLength(32);
    expect(params1.roomSecret).toHaveLength(32);
    expect(params1.roomSecretHex).toHaveLength(64);

    expect(params1.sessionId).not.toEqual(params2.sessionId);
    expect(params1.roomSecretHex).not.toEqual(params2.roomSecretHex);
  });

  it('computes 256-bit BLAKE3 hashes matching the cryptographic core', async () => {
    const data = new TextEncoder().encode('Halo Post-Quantum BLAKE3 Verification');
    const hash = await HaloSession.computeBlake3Hash(data);

    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    // Deterministic verification
    const hash2 = await HaloSession.computeBlake3Hash(data);
    expect(hash2).toEqual(hash);
  });

  it('executes a full end-to-end PQC handshake, SAS verification, chunk streaming, and completion', async () => {
    const { sessionId, roomSecret } = HaloSession.generateSessionParameters();

    // 1. Initialize sessions
    const initiator = await HaloSession.createInitiator({ sessionId, roomSecret });
    const responder = await HaloSession.createResponder(sessionId, roomSecret);

    expect(initiator.state).toBe('Idle');
    expect(responder.state).toBe('Idle');
    expect(initiator.role).toBe('Initiator');
    expect(responder.role).toBe('Responder');

    // Track state changes
    const initiatorStates: SessionState[] = [];
    const responderStates: SessionState[] = [];
    initiator.onStateChange((s) => initiatorStates.push(s));
    responder.onStateChange((s) => responderStates.push(s));

    // 2. Initiator creates signed SDP offer
    const sdpOffer = 'v=0\r\no=alice 1000 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
    const offer = initiator.createOffer(sdpOffer);

    expect(initiator.state).toBe('Handshaking');
    expect(offer.session_id).toBe(sessionId);
    expect(offer.sdp).toBe(sdpOffer);
    expect(offer.sender_kem_pk.length).toBeGreaterThan(0);
    expect(offer.sender_dsa_pk.length).toBeGreaterThan(0);
    expect(offer.signature.length).toBeGreaterThan(0);

    // 3. Responder accepts offer and responds
    const sdpAnswer = 'v=0\r\no=bob 2000 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
    const answer = responder.acceptOfferAndRespond(offer, sdpAnswer);

    expect(responder.state).toBe('VerifyingSAS');
    expect(answer.session_id).toBe(sessionId);
    expect(answer.sdp).toBe(sdpAnswer);
    expect(answer.ciphertext.length).toBeGreaterThan(0);
    expect(answer.signature.length).toBeGreaterThan(0);

    // 4. Initiator accepts answer
    initiator.acceptAnswer(answer);
    expect(initiator.state).toBe('VerifyingSAS');

    // 5. Short Authentication String (SAS) verification
    const sasInitiator = initiator.getSAS();
    const sasResponder = responder.getSAS();

    expect(sasInitiator.words).toHaveLength(4);
    expect(sasInitiator.emojis).toHaveLength(4);
    expect(sasInitiator.words).toEqual(sasResponder.words);
    expect(sasInitiator.emojis).toEqual(sasResponder.emojis);
    expect(sasInitiator.words_string).toEqual(sasResponder.words_string);
    expect(sasInitiator.emojis_string).toEqual(sasResponder.emojis_string);

    // 6. Confirm SAS transitions both to Streaming
    initiator.confirmSAS();
    responder.confirmSAS();
    expect(initiator.state).toBe('Streaming');
    expect(responder.state).toBe('Streaming');

    // 7. Streaming: Transmit Manifest
    const manifest: SessionManifest = {
      files: [
        {
          name: 'quantum_secrets.txt',
          relative_path: 'docs/quantum_secrets.txt',
          size: 42,
          blake3_hash: '00'.repeat(32),
        },
      ],
    };

    const manifestFrame = initiator.encryptManifest(manifest);
    expect(manifestFrame.byteLength).toBeGreaterThan(0);

    const manifestEvent = responder.processIncomingFrame(manifestFrame);
    expect(manifestEvent.type).toBe('ManifestReceived');
    if (manifestEvent.type === 'ManifestReceived') {
      expect(manifestEvent.manifest.files).toHaveLength(1);
      expect(manifestEvent.manifest.files[0].name).toBe('quantum_secrets.txt');
    }

    // 8. Streaming: Transmit Chunk Data
    const rawPayload = new TextEncoder().encode('Post-Quantum Secure Payload over WebRTC Wasm!');
    const chunkFrame = initiator.encryptChunk(rawPayload);
    expect(chunkFrame.byteLength).toBeGreaterThan(0);

    const chunkEvent = responder.processIncomingFrame(chunkFrame);
    expect(chunkEvent.type).toBe('ChunkReceived');
    if (chunkEvent.type === 'ChunkReceived') {
      expect(chunkEvent.sequence_number).toBe(1);
      expect(new TextDecoder().decode(chunkEvent.data)).toBe(
        'Post-Quantum Secure Payload over WebRTC Wasm!'
      );
    }

    // 9. Flow-Control: Checkpoint ACK
    const ackFrame = responder.createCheckpointAck(1);
    const ackEvent = initiator.processIncomingFrame(ackFrame);
    expect(ackEvent.type).toBe('CheckpointAck');
    if (ackEvent.type === 'CheckpointAck') {
      expect(ackEvent.sequence_number).toBe(1);
    }

    // 10. Transfer Completion
    const completeFrame = responder.createTransferComplete();
    expect(responder.state).toBe('Completed');

    const completeEvent = initiator.processIncomingFrame(completeFrame);
    expect(completeEvent.type).toBe('TransferComplete');
    expect(initiator.state).toBe('Completed');

    // 11. Verify state change callback history
    expect(initiatorStates).toEqual([
      'Handshaking',
      'VerifyingSAS',
      'Streaming',
      'Completed',
    ]);
    expect(responderStates).toEqual(['VerifyingSAS', 'Streaming', 'Completed']);

    // 12. Cleanup
    initiator.close();
    responder.close();
  });

  it('enforces finite state machine transition invariants', async () => {
    const { sessionId, roomSecret } = HaloSession.generateSessionParameters();
    const session = await HaloSession.createInitiator({ sessionId, roomSecret });

    // Cannot encrypt chunk while in Idle
    expect(() => session.encryptChunk(new Uint8Array([1, 2, 3]))).toThrow(
      /Streaming/
    );

    // Cannot confirm SAS while in Idle
    expect(() => session.confirmSAS()).toThrow(/VerifyingSAS/);

    // Cannot get SAS while in Idle
    expect(() => session.getSAS()).toThrow(/SAS is not available/);

    session.close();
  });

  it('supports cancellation and transitions to Failed state', async () => {
    const { sessionId, roomSecret } = HaloSession.generateSessionParameters();
    const initiator = await HaloSession.createInitiator({ sessionId, roomSecret });
    const responder = await HaloSession.createResponder(sessionId, roomSecret);

    const offer = initiator.createOffer('sdp');
    const answer = responder.acceptOfferAndRespond(offer, 'sdp');
    initiator.acceptAnswer(answer);
    initiator.confirmSAS();
    responder.confirmSAS();

    // Initiator cancels
    const cancelFrame = initiator.cancel();
    expect(initiator.state).toBe('Failed');

    // Responder receives cancel frame
    const event = responder.processIncomingFrame(cancelFrame);
    expect(event.type).toBe('Cancelled');
    expect(responder.state).toBe('Failed');

    initiator.close();
    responder.close();
  });
});
