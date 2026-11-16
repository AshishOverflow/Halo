import type { HaloSession } from './session.js';
import type { SignalingClient } from './signaling.js';
import { DataChannelFlowController } from './flow-control.js';
import type { ReceiverEvent, SessionManifest, ShortAuthenticationString } from './types.js';
export interface WebRTCAdapterOptions {
    session: HaloSession;
    signaling: SignalingClient;
    /**
     * Optional custom WebRTC configuration containing STUN/TURN servers.
     */
    rtcConfig?: RTCConfiguration;
    peerConnectionFactory?: (config?: RTCConfiguration) => RTCPeerConnection;
}
export type WireEventListener = (event: ReceiverEvent) => void;
/**
 * WebRTC DataChannel & Signaling Adapter bridging the Go Signaling Relay
 * with browser WebRTC DataChannels, establishing a reliable ordered SCTP
 * connection wrapping the Wasm PQC handshake.
 */
export declare class WebRTCAdapter {
    readonly session: HaloSession;
    readonly signaling: SignalingClient;
    private readonly rtcConfig;
    private readonly pcFactory;
    private pc;
    private dc;
    private flowController;
    private pendingIceCandidates;
    private pendingWireFrames;
    private unsubscribeSignaling;
    private wireEventListeners;
    private dcOpenResolvers;
    private dcOpenRejecters;
    constructor(options: WebRTCAdapterOptions);
    get peerConnection(): RTCPeerConnection | null;
    get dataChannel(): RTCDataChannel | null;
    get isDataChannelReady(): boolean;
    private getFlowController;
    /**
     * Initiator: Creates RTCPeerConnection and reliable ordered RTCDataChannel,
     * generates signed PQC SDP offer, and transmits it via SignalingClient.
     */
    initiate(): Promise<void>;
    /**
     * Responder: Listens for incoming signed offer on SignalingClient,
     * accepts offer in Wasm, creates signed answer, and establishes DataChannel.
     */
    listen(): Promise<void>;
    private createPeerConnection;
    private setupDataChannel;
    private processFrameOrBuffer;
    private drainPendingWireFrames;
    private setupSignalingSubscription;
    private handleIncomingEnvelope;
    private handleOffer;
    private handleAnswer;
    private handleCandidate;
    private drainPendingIceCandidates;
    /**
     * Retrieves the human-readable Short Authentication String (SAS).
     */
    getSAS(): ShortAuthenticationString;
    /**
     * Confirms SAS match and transitions state machine to Streaming.
     */
    confirmSAS(): void;
    /**
     * Awaits until the underlying DataChannel transitions to 'open'.
     */
    waitForDataChannel(): Promise<DataChannelFlowController>;
    /**
     * Registers a listener for decrypted wire frame events received on the DataChannel.
     */
    onWireEvent(listener: WireEventListener): () => void;
    /**
     * Sender: Encrypts and sends Session Manifest over the flow-controlled DataChannel.
     */
    sendManifest(manifest: SessionManifest): Promise<void>;
    /**
     * Sender: Encrypts and transmits a single chunk over the flow-controlled DataChannel.
     */
    sendChunk(chunkData: Uint8Array): Promise<void>;
    /**
     * Flow-controlled sender pipeline pausing chunk reads when dataChannel.bufferedAmount >= 1 MiB
     * and resuming on bufferedamountlow (threshold 256 KiB).
     */
    streamChunks(chunks: AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>): Promise<void>;
    /**
     * Receiver: Creates and sends an authenticated CheckpointAck Wire Frame.
     */
    sendCheckpointAck(sequenceNumber: number): Promise<void>;
    /**
     * Receiver: Creates and transmits a TransferComplete Wire Frame.
     */
    sendTransferComplete(): Promise<void>;
    /**
     * Immediately aborts transfer, emits Cancel Wire Frame, and zeroizes memory.
     */
    cancel(): Promise<void>;
    /**
     * Closes DataChannel, RTCPeerConnection, signaling listeners, and zeroizes Wasm session.
     */
    close(): void;
}
//# sourceMappingURL=webrtc.d.ts.map