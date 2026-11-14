import {
  getHaloWasm,
  HaloWasmExports,
  initHaloWasm,
  invokeWasmWithOutput,
  readString,
  writeBytes,
  writeString,
  getLastError,
} from './wasm-loader.js';
import type {
  HandshakeAnswer,
  HandshakeOffer,
  ReceiverEvent,
  SessionManifest,
  SessionParameters,
  SessionRole,
  SessionState,
  ShortAuthenticationString,
  StateChangeListener,
} from './types.js';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const STATE_MAP: Record<number, SessionState> = {
  0: 'Idle',
  1: 'Handshaking',
  2: 'VerifyingSAS',
  3: 'Streaming',
  4: 'Completed',
  5: 'Failed',
};

export class HaloSession {
  private ptr: number;
  private wasm: HaloWasmExports;
  private currentState: SessionState;
  private readonly sessionRole: SessionRole;
  private listeners: Set<StateChangeListener> = new Set();

  private constructor(ptr: number, role: SessionRole, wasm: HaloWasmExports) {
    this.ptr = ptr;
    this.sessionRole = role;
    this.wasm = wasm;
    this.currentState = 'Idle';
  }

  /**
   * Generates cryptographically secure session parameters (Session ID and Room Secret).
   */
  public static generateSessionParameters(): SessionParameters {
    const rawSessionId = new Uint8Array(16);
    crypto.getRandomValues(rawSessionId);
    const sessionId = bytesToHex(rawSessionId);

    const roomSecret = new Uint8Array(32);
    crypto.getRandomValues(roomSecret);
    const roomSecretHex = bytesToHex(roomSecret);

    return {
      sessionId,
      roomSecret,
      roomSecretHex,
    };
  }

  /**
   * Computes the 256-bit BLAKE3 whole-file verification digest for a given data slice.
   */
  public static async computeBlake3Hash(data: Uint8Array): Promise<string> {
    const wasm = await initHaloWasm();
    const dataBuf = writeBytes(wasm, data);
    try {
      const hashBytes = invokeWasmWithOutput(wasm, (outPtr, outLen) =>
        wasm.halo_blake3_hash(dataBuf.ptr, dataBuf.len, outPtr, outLen)
      );
      return new TextDecoder().decode(hashBytes);
    } finally {
      dataBuf.free();
    }
  }

  /**
   * Creates an incremental streaming BLAKE3 hasher for O(1) memory hashing of multi-gigabyte streams.
   */
  public static async createIncrementalHasher(): Promise<IncrementalFileHasher> {
    return IncrementalFileHasher.create();
  }

  /**
   * Instantiates an Initiator (Sender) transfer session.
   */
  public static async createInitiator(options?: {
    sessionId?: string;
    roomSecret?: Uint8Array;
  }): Promise<HaloSession> {
    const wasm = await initHaloWasm();
    const sessionId =
      options?.sessionId || HaloSession.generateSessionParameters().sessionId;
    const roomSecret =
      options?.roomSecret || HaloSession.generateSessionParameters().roomSecret;

    const idBuf = writeString(wasm, sessionId);
    const secretBuf = writeBytes(wasm, roomSecret);

    try {
      const ptr = wasm.halo_session_new_initiator(
        idBuf.ptr,
        idBuf.len,
        secretBuf.ptr,
        secretBuf.len
      );
      if (ptr === 0) {
        throw new Error(`Failed to create initiator session: ${getLastError(wasm)}`);
      }
      return new HaloSession(ptr, 'Initiator', wasm);
    } finally {
      idBuf.free();
      secretBuf.free();
    }
  }

  /**
   * Instantiates a Responder (Receiver) transfer session.
   */
  public static async createResponder(
    sessionId: string,
    roomSecret: Uint8Array
  ): Promise<HaloSession> {
    const wasm = await initHaloWasm();
    const idBuf = writeString(wasm, sessionId);
    const secretBuf = writeBytes(wasm, roomSecret);

    try {
      const ptr = wasm.halo_session_new_responder(
        idBuf.ptr,
        idBuf.len,
        secretBuf.ptr,
        secretBuf.len
      );
      if (ptr === 0) {
        throw new Error(`Failed to create responder session: ${getLastError(wasm)}`);
      }
      return new HaloSession(ptr, 'Responder', wasm);
    } finally {
      idBuf.free();
      secretBuf.free();
    }
  }

  public get state(): SessionState {
    this.refreshState();
    return this.currentState;
  }

  public get role(): SessionRole {
    return this.sessionRole;
  }

  /**
   * Registers a reactive listener notified upon state transitions.
   */
  public onStateChange(listener: StateChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private refreshState(): void {
    if (this.ptr === 0) return;
    const stateNum = this.wasm.halo_session_state(this.ptr);
    const newState = STATE_MAP[stateNum] || 'Failed';
    if (newState !== this.currentState) {
      const oldState = this.currentState;
      this.currentState = newState;
      for (const listener of this.listeners) {
        try {
          listener(newState, oldState);
        } catch (e) {
          console.error('Error in onStateChange listener:', e);
        }
      }
    }
  }

  private ensureAlive(): void {
    if (this.ptr === 0) {
      throw new Error('Session has been closed or terminated.');
    }
  }

  /**
   * Initiator: Generates ephemeral ML-KEM/ML-DSA keys, signs SDP transcript, and transitions to Handshaking.
   */
  public createOffer(sdp: string): HandshakeOffer {
    this.ensureAlive();
    const sdpBuf = writeString(this.wasm, sdp);
    try {
      const offerBytes = invokeWasmWithOutput(this.wasm, (outPtr, outLen) =>
        this.wasm.halo_session_create_offer(this.ptr, sdpBuf.ptr, sdpBuf.len, outPtr, outLen)
      );
      this.refreshState();
      return JSON.parse(new TextDecoder().decode(offerBytes));
    } finally {
      sdpBuf.free();
    }
  }

  /**
   * Initiator: Accepts responder's answer, decapsulates shared secret, derives session key, and transitions to VerifyingSAS.
   */
  public acceptAnswer(answer: HandshakeAnswer): void {
    this.ensureAlive();
    const jsonStr = JSON.stringify(answer);
    const answerBuf = writeString(this.wasm, jsonStr);
    try {
      const code = this.wasm.halo_session_accept_answer(
        this.ptr,
        answerBuf.ptr,
        answerBuf.len
      );
      if (code !== 0) {
        throw new Error(`acceptAnswer failed: ${getLastError(this.wasm)}`);
      }
      this.refreshState();
    } finally {
      answerBuf.free();
    }
  }

  /**
   * Responder: Accepts sender's offer, encapsulates shared secret, signs answer transcript, and transitions to VerifyingSAS.
   */
  public acceptOfferAndRespond(offer: HandshakeOffer, sdp: string): HandshakeAnswer {
    this.ensureAlive();
    const offerBuf = writeString(this.wasm, JSON.stringify(offer));
    const sdpBuf = writeString(this.wasm, sdp);
    try {
      const answerBytes = invokeWasmWithOutput(this.wasm, (outPtr, outLen) =>
        this.wasm.halo_session_accept_offer_and_respond(
          this.ptr,
          offerBuf.ptr,
          offerBuf.len,
          sdpBuf.ptr,
          sdpBuf.len,
          outPtr,
          outLen
        )
      );
      this.refreshState();
      return JSON.parse(new TextDecoder().decode(answerBytes));
    } finally {
      offerBuf.free();
      sdpBuf.free();
    }
  }

  /**
   * Retrieves the post-quantum Short Authentication String (SAS) for peer comparison.
   */
  public getSAS(): ShortAuthenticationString {
    this.ensureAlive();
    const bytes = invokeWasmWithOutput(this.wasm, (outPtr, outLen) =>
      this.wasm.halo_session_get_sas(this.ptr, outPtr, outLen)
    );
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  /**
   * Confirms SAS match and transitions to Streaming state.
   */
  public confirmSAS(): void {
    this.ensureAlive();
    const code = this.wasm.halo_session_confirm_sas(this.ptr);
    if (code !== 0) {
      throw new Error(`confirmSAS failed: ${getLastError(this.wasm)}`);
    }
    this.refreshState();
  }

  /**
   * Sender: Encrypts Session Manifest into an authenticated Wire Frame.
   */
  public encryptManifest(manifest: SessionManifest): Uint8Array {
    this.ensureAlive();
    const manifestBuf = writeString(this.wasm, JSON.stringify(manifest));
    try {
      return invokeWasmWithOutput(this.wasm, (outPtr, outLen) =>
        this.wasm.halo_session_encrypt_manifest(
          this.ptr,
          manifestBuf.ptr,
          manifestBuf.len,
          outPtr,
          outLen
        )
      );
    } finally {
      manifestBuf.free();
    }
  }

  /**
   * Sender: Slices and encrypts a bounded 64 KiB chunk into an authenticated Wire Frame.
   */
  public encryptChunk(chunkData: Uint8Array): Uint8Array {
    this.ensureAlive();
    const chunkBuf = writeBytes(this.wasm, chunkData);
    try {
      return invokeWasmWithOutput(this.wasm, (outPtr, outLen) =>
        this.wasm.halo_session_encrypt_chunk(
          this.ptr,
          chunkBuf.ptr,
          chunkBuf.len,
          outPtr,
          outLen
        )
      );
    } finally {
      chunkBuf.free();
    }
  }

  /**
   * Decodes and decrypts an incoming Wire Frame from the peer.
   * Directly extracts raw binary chunks with zero base64 serialization overhead.
   */
  public processIncomingFrame(frameBytes: Uint8Array): ReceiverEvent {
    this.ensureAlive();
    const frameBuf = writeBytes(this.wasm, frameBytes);
    try {
      const eventBytes = invokeWasmWithOutput(this.wasm, (outPtr, outLen) =>
        this.wasm.halo_session_process_incoming_frame(
          this.ptr,
          frameBuf.ptr,
          frameBuf.len,
          outPtr,
          outLen
        )
      );
      this.refreshState();

      const tag = eventBytes[0];
      if (tag === 0x01) {
        const manifest = JSON.parse(new TextDecoder().decode(eventBytes.subarray(1)));
        return { type: 'ManifestReceived', manifest };
      } else if (tag === 0x02) {
        const view = new DataView(
          eventBytes.buffer,
          eventBytes.byteOffset,
          eventBytes.byteLength
        );
        const sequence_number = view.getUint32(1, false);
        const data = eventBytes.slice(5);
        return {
          type: 'ChunkReceived',
          sequence_number,
          data,
        };
      } else if (tag === 0x03) {
        const view = new DataView(
          eventBytes.buffer,
          eventBytes.byteOffset,
          eventBytes.byteLength
        );
        const sequence_number = view.getUint32(1, false);
        return { type: 'CheckpointAck', sequence_number };
      } else if (tag === 0x04) {
        return { type: 'TransferComplete' };
      } else if (tag === 0x05) {
        return { type: 'Cancelled' };
      } else {
        throw new Error(`Unknown incoming frame tag: 0x${tag.toString(16)}`);
      }
    } finally {
      frameBuf.free();
    }
  }

  /**
   * Receiver: Creates an authenticated CheckpointAck Wire Frame.
   */
  public createCheckpointAck(sequenceNumber: number): Uint8Array {
    this.ensureAlive();
    return invokeWasmWithOutput(this.wasm, (outPtr, outLen) =>
      this.wasm.halo_session_create_checkpoint_ack(
        this.ptr,
        sequenceNumber,
        outPtr,
        outLen
      )
    );
  }

  /**
   * Receiver: Emits TransferComplete Wire Frame and transitions to Completed.
   */
  public createTransferComplete(): Uint8Array {
    this.ensureAlive();
    const bytes = invokeWasmWithOutput(this.wasm, (outPtr, outLen) =>
      this.wasm.halo_session_create_transfer_complete(this.ptr, outPtr, outLen)
    );
    this.refreshState();
    return bytes;
  }

  /**
   * Aborts transfer, emits Cancel Wire Frame, zeroizes memory, and transitions to Failed.
   */
  public cancel(): Uint8Array {
    if (this.ptr === 0) return new Uint8Array(0);
    const bytes = invokeWasmWithOutput(this.wasm, (outPtr, outLen) =>
      this.wasm.halo_session_cancel(this.ptr, outPtr, outLen)
    );
    this.refreshState();
    return bytes;
  }

  /**
   * Explicitly closes the session, notifies state listeners, and scrubs all cryptographic material.
   */
  public close(): void {
    if (this.ptr !== 0) {
      this.wasm.halo_session_free(this.ptr);
      this.ptr = 0;
      if (this.currentState !== 'Completed' && this.currentState !== 'Failed') {
        const oldState = this.currentState;
        this.currentState = 'Failed';
        for (const listener of this.listeners) {
          try {
            listener('Failed', oldState);
          } catch (e) {
            console.error('Error in onStateChange listener:', e);
          }
        }
      }
    }
  }
}

/**
 * Incremental BLAKE3 whole-file streaming hasher for O(1) memory verification.
 */
export class IncrementalFileHasher {
  private ptr: number;
  private wasm: HaloWasmExports;

  private constructor(ptr: number, wasm: HaloWasmExports) {
    this.ptr = ptr;
    this.wasm = wasm;
  }

  public static async create(): Promise<IncrementalFileHasher> {
    const wasm = await initHaloWasm();
    const ptr = wasm.halo_hasher_new();
    if (ptr === 0) {
      throw new Error('Failed to allocate native BLAKE3 hasher');
    }
    return new IncrementalFileHasher(ptr, wasm);
  }

  public update(chunk: Uint8Array): void {
    if (this.ptr === 0) throw new Error('Hasher already finalized or freed');
    const buf = writeBytes(this.wasm, chunk);
    try {
      this.wasm.halo_hasher_update(this.ptr, buf.ptr, buf.len);
    } finally {
      buf.free();
    }
  }

  public finalize(): string {
    if (this.ptr === 0) throw new Error('Hasher already finalized or freed');
    try {
      const hashBytes = invokeWasmWithOutput(this.wasm, (outPtr, outLen) =>
        this.wasm.halo_hasher_finalize(this.ptr, outPtr, outLen)
      );
      return new TextDecoder().decode(hashBytes);
    } finally {
      this.free();
    }
  }

  public free(): void {
    if (this.ptr !== 0) {
      this.wasm.halo_hasher_free(this.ptr);
      this.ptr = 0;
    }
  }
}
