import type { HandshakeAnswer, HandshakeOffer, ReceiverEvent, SessionManifest, SessionParameters, SessionRole, SessionState, ShortAuthenticationString, StateChangeListener } from './types.js';
export declare class HaloSession {
    private ptr;
    private wasm;
    private currentState;
    private readonly sessionRole;
    private listeners;
    private constructor();
    /**
     * Generates cryptographically secure session parameters (Session ID and Room Secret).
     */
    static generateSessionParameters(): SessionParameters;
    /**
     * Computes the 256-bit BLAKE3 whole-file verification digest for a given data slice.
     */
    static computeBlake3Hash(data: Uint8Array): Promise<string>;
    /**
     * Creates an incremental streaming BLAKE3 hasher for O(1) memory hashing of multi-gigabyte streams.
     */
    static createIncrementalHasher(): Promise<IncrementalFileHasher>;
    /**
     * Instantiates an Initiator (Sender) transfer session.
     */
    static createInitiator(options?: {
        sessionId?: string;
        roomSecret?: Uint8Array;
    }): Promise<HaloSession>;
    /**
     * Instantiates a Responder (Receiver) transfer session.
     */
    static createResponder(sessionId: string, roomSecret: Uint8Array): Promise<HaloSession>;
    get state(): SessionState;
    get role(): SessionRole;
    /**
     * Registers a reactive listener notified upon state transitions.
     */
    onStateChange(listener: StateChangeListener): () => void;
    private refreshState;
    private ensureAlive;
    /**
     * Initiator: Generates ephemeral ML-KEM/ML-DSA keys, signs SDP transcript, and transitions to Handshaking.
     */
    createOffer(sdp: string): HandshakeOffer;
    /**
     * Initiator: Accepts responder's answer, decapsulates shared secret, derives session key, and transitions to VerifyingSAS.
     */
    acceptAnswer(answer: HandshakeAnswer): void;
    /**
     * Responder: Accepts sender's offer, encapsulates shared secret, signs answer transcript, and transitions to VerifyingSAS.
     */
    acceptOfferAndRespond(offer: HandshakeOffer, sdp: string): HandshakeAnswer;
    /**
     * Retrieves the post-quantum Short Authentication String (SAS) for peer comparison.
     */
    getSAS(): ShortAuthenticationString;
    /**
     * Confirms SAS match and transitions to Streaming state.
     */
    confirmSAS(): void;
    /**
     * Sender: Encrypts Session Manifest into an authenticated Wire Frame.
     */
    encryptManifest(manifest: SessionManifest): Uint8Array;
    /**
     * Sender: Slices and encrypts a bounded 64 KiB chunk into an authenticated Wire Frame.
     */
    encryptChunk(chunkData: Uint8Array): Uint8Array;
    /**
     * Decodes and decrypts an incoming Wire Frame from the peer.
     * Directly extracts raw binary chunks with zero base64 serialization overhead.
     */
    processIncomingFrame(frameBytes: Uint8Array): ReceiverEvent;
    /**
     * Receiver: Creates an authenticated CheckpointAck Wire Frame.
     */
    createCheckpointAck(sequenceNumber: number): Uint8Array;
    /**
     * Receiver: Emits TransferComplete Wire Frame and transitions to Completed.
     */
    createTransferComplete(): Uint8Array;
    /**
     * Aborts transfer, emits Cancel Wire Frame, zeroizes memory, and transitions to Failed.
     */
    cancel(): Uint8Array;
    /**
     * Explicitly closes the session, notifies state listeners, and scrubs all cryptographic material.
     */
    close(): void;
}
/**
 * Incremental BLAKE3 whole-file streaming hasher for O(1) memory verification.
 */
export declare class IncrementalFileHasher {
    private ptr;
    private wasm;
    private constructor();
    static create(): Promise<IncrementalFileHasher>;
    update(chunk: Uint8Array): void;
    finalize(): string;
    free(): void;
}
//# sourceMappingURL=session.d.ts.map