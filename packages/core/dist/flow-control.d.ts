/**
 * Default High Watermark: 1 MiB (1,048,576 bytes)
 * When RTCDataChannel.bufferedAmount exceeds this threshold,
 * the sender pipeline pauses reading and encrypting further chunks.
 */
export declare const DEFAULT_HIGH_WATERMARK: number;
/**
 * Default Low Watermark: 256 KiB (262,144 bytes)
 * When bufferedAmount drains down to this threshold,
 * the browser emits 'bufferedamountlow' and streaming resumes.
 */
export declare const DEFAULT_LOW_WATERMARK: number;
export interface FlowControllerOptions {
    highWatermark?: number;
    lowWatermark?: number;
}
/**
 * Manages native WebRTC SCTP backpressure and flow control via
 * bufferedAmount and bufferedamountlow events per ADR-0003.
 */
export declare class DataChannelFlowController {
    readonly dataChannel: RTCDataChannel;
    readonly highWatermark: number;
    readonly lowWatermark: number;
    private pendingDrainResolvers;
    private pendingDrainRejecters;
    private isListeningForDrain;
    private drainPollTimer;
    constructor(dataChannel: RTCDataChannel, options?: FlowControllerOptions);
    get bufferedAmount(): number;
    private onBufferedAmountLow;
    private onChannelClosedOrErrored;
    private attachDrainListener;
    private detachDrainListener;
    /**
     * Suspends execution until the SCTP send buffer drains below the low watermark (256 KiB).
     */
    waitForDrain(): Promise<void>;
    /**
     * Sends a Wire Frame with native flow control.
     * If bufferedAmount reaches or exceeds the high watermark (1 MiB),
     * waits until bufferedAmount drops to or below the low watermark (256 KiB).
     */
    send(data: ArrayBuffer | ArrayBufferView): Promise<void>;
}
//# sourceMappingURL=flow-control.d.ts.map