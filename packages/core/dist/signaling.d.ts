import type { HandshakeAnswer, HandshakeOffer } from './types.js';
export type SignalingEnvelope = {
    type: 'offer';
    payload: HandshakeOffer;
} | {
    type: 'answer';
    payload: HandshakeAnswer;
} | {
    type: 'candidate';
    payload: RTCIceCandidateInit;
} | {
    type: 'bye';
};
export interface SignalingClientOptions {
    url: string;
    sessionId: string;
    WebSocketClass?: typeof WebSocket;
}
export type EnvelopeListener = (envelope: SignalingEnvelope) => void;
export type ErrorListener = (error: Event | Error) => void;
export type CloseListener = (event: CloseEvent) => void;
/**
 * Client WebSocket transport communicating with the untrusted Go Signaling Relay
 * using JSON envelopes over `/ws?room=<sessionId>`.
 */
export declare class SignalingClient {
    private readonly url;
    private readonly sessionId;
    private readonly wsClass;
    private ws;
    private envelopeListeners;
    private bufferedEnvelopes;
    private errorListeners;
    private closeListeners;
    constructor(options: SignalingClientOptions);
    get isConnected(): boolean;
    /**
     * Connects to the Go Signaling Relay at `/ws?room=<sessionId>`.
     */
    connect(): Promise<void>;
    /**
     * Transmits a JSON-encoded signaling envelope to the peer via the relay.
     */
    send(envelope: SignalingEnvelope): void;
    /**
     * Registers a listener for incoming peer signaling envelopes.
     */
    onEnvelope(listener: EnvelopeListener): () => void;
    /**
     * Registers a listener for signaling connection errors.
     */
    onError(listener: ErrorListener): () => void;
    /**
     * Registers a listener for signaling connection closure.
     */
    onClose(listener: CloseListener): () => void;
    /**
     * Gracefully closes the signaling WebSocket connection.
     */
    close(): void;
}
//# sourceMappingURL=signaling.d.ts.map