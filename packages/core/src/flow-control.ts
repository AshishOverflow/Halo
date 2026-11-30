/**
 * Default High Watermark: 1 MiB (1,048,576 bytes)
 * When RTCDataChannel.bufferedAmount exceeds this threshold,
 * the sender pipeline pauses reading and encrypting further chunks.
 */
export const DEFAULT_HIGH_WATERMARK = 1024 * 1024; // 1 MiB

/**
 * Default Low Watermark: 256 KiB (262,144 bytes)
 * When bufferedAmount drains down to this threshold,
 * the browser emits 'bufferedamountlow' and streaming resumes.
 */
export const DEFAULT_LOW_WATERMARK = 256 * 1024; // 256 KiB

export interface FlowControllerOptions {
  highWatermark?: number;
  lowWatermark?: number;
}

/**
 * Manages native WebRTC SCTP backpressure and flow control via
 * bufferedAmount and bufferedamountlow events per ADR-0003.
 */
export class DataChannelFlowController {
  public readonly dataChannel: RTCDataChannel;
  public readonly highWatermark: number;
  public readonly lowWatermark: number;

  private pendingDrainResolvers: Array<() => void> = [];
  private pendingDrainRejecters: Array<(err: Error) => void> = [];
  private isListeningForDrain = false;
  private drainPollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(dataChannel: RTCDataChannel, options?: FlowControllerOptions) {
    this.dataChannel = dataChannel;
    this.highWatermark = options?.highWatermark ?? DEFAULT_HIGH_WATERMARK;
    this.lowWatermark = options?.lowWatermark ?? DEFAULT_LOW_WATERMARK;

    // Configure the native browser event threshold
    try {
      this.dataChannel.bufferedAmountLowThreshold = this.lowWatermark;
    } catch (e) {
      // In some mock or partial environments this might throw
    }

    this.onBufferedAmountLow = this.onBufferedAmountLow.bind(this);
    this.onChannelClosedOrErrored = this.onChannelClosedOrErrored.bind(this);

    // Listen for close or error to abort pending drain waits
    if (this.dataChannel.addEventListener) {
      this.dataChannel.addEventListener('close', this.onChannelClosedOrErrored);
      this.dataChannel.addEventListener('error', this.onChannelClosedOrErrored);
    }
  }

  public get bufferedAmount(): number {
    return this.dataChannel.bufferedAmount;
  }

  private onBufferedAmountLow(): void {
    if (this.dataChannel.bufferedAmount <= this.lowWatermark) {
      this.detachDrainListener();
      const resolvers = [...this.pendingDrainResolvers];
      this.pendingDrainResolvers = [];
      this.pendingDrainRejecters = [];
      for (const resolve of resolvers) {
        resolve();
      }
    }
  }

  private onChannelClosedOrErrored(): void {
    this.detachDrainListener();
    const rejecters = [...this.pendingDrainRejecters];
    this.pendingDrainResolvers = [];
    this.pendingDrainRejecters = [];
    const error = new Error('RTCDataChannel closed or errored while waiting for buffer drain');
    for (const reject of rejecters) {
      reject(error);
    }
  }

  private attachDrainListener(): void {
    if (!this.isListeningForDrain) {
      this.isListeningForDrain = true;
      if (this.dataChannel.addEventListener) {
        this.dataChannel.addEventListener('bufferedamountlow', this.onBufferedAmountLow);
      } else {
        (this.dataChannel as any).onbufferedamountlow = this.onBufferedAmountLow;
      }
      // Fallback poll for browsers (e.g. Safari) where bufferedamountlow may not fire reliably
      this.drainPollTimer = setInterval(() => {
        if (this.dataChannel.readyState !== 'open') {
          this.onChannelClosedOrErrored();
        } else if (this.dataChannel.bufferedAmount <= this.lowWatermark) {
          this.onBufferedAmountLow();
        }
      }, 100);
    }
  }

  private detachDrainListener(): void {
    if (this.isListeningForDrain) {
      this.isListeningForDrain = false;
      if (this.drainPollTimer !== null) {
        clearInterval(this.drainPollTimer);
        this.drainPollTimer = null;
      }
      if (this.dataChannel.removeEventListener) {
        this.dataChannel.removeEventListener('bufferedamountlow', this.onBufferedAmountLow);
      } else if ((this.dataChannel as any).onbufferedamountlow === this.onBufferedAmountLow) {
        (this.dataChannel as any).onbufferedamountlow = null;
      }
    }
  }

  /**
   * Suspends execution until the SCTP send buffer drains below the low watermark (256 KiB).
   */
  public waitForDrain(): Promise<void> {
    if (this.dataChannel.readyState !== 'open') {
      return Promise.reject(
        new Error('RTCDataChannel closed or errored while waiting for buffer drain')
      );
    }

    if (this.dataChannel.bufferedAmount <= this.lowWatermark) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      this.pendingDrainResolvers.push(resolve);
      this.pendingDrainRejecters.push(reject);
      this.attachDrainListener();
    });
  }

  /**
   * Sends a Wire Frame with native flow control.
   * If bufferedAmount reaches or exceeds the high watermark (1 MiB),
   * waits until bufferedAmount drops to or below the low watermark (256 KiB).
   */
  public async send(data: ArrayBuffer | ArrayBufferView): Promise<void> {
    if (this.dataChannel.readyState !== 'open') {
      throw new Error(`RTCDataChannel is not open (current state: ${this.dataChannel.readyState})`);
    }

    // If already backpressured before sending, wait for drain first
    if (this.dataChannel.bufferedAmount >= this.highWatermark) {
      await this.waitForDrain();
    }

    (this.dataChannel as any).send(data);

    // If this send reached or exceeded the high watermark, pause for drain
    if (this.dataChannel.bufferedAmount >= this.highWatermark) {
      await this.waitForDrain();
    }
  }
}
