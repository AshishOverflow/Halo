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
    const sessionId = Array.from(rawSessionId)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const roomSecret = new Uint8Array(32);
    crypto.getRandomValues(roomSecret);
    const roomSecretHex = Array.from(roomSecret)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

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

      const parsed = JSON.parse(new TextDecoder().decode(eventBytes));
      if (parsed.type === 'ChunkReceived') {
        const raw = atob(parsed.plaintext_base64);
        const data = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) {
          data[i] = raw.charCodeAt(i);
        }
        return {
          type: 'ChunkReceived',
          sequence_number: parsed.sequence_number,
          data,
        };
      }
      return parsed as ReceiverEvent;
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
   * Explicitly closes the session and scrubs all cryptographic material.
   */
  public close(): void {
    if (this.ptr !== 0) {
      this.wasm.halo_session_free(this.ptr);
      this.ptr = 0;
      this.refreshState();
    }
  }
}
