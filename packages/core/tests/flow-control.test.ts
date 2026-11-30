import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DataChannelFlowController,
  DEFAULT_HIGH_WATERMARK,
  DEFAULT_LOW_WATERMARK,
} from '../src/flow-control.js';

class MockRTCDataChannel {
  readyState: RTCDataChannelState = 'open';
  bufferedAmount: number = 0;
  bufferedAmountLowThreshold: number = 0;
  sentPayloads: (ArrayBuffer | ArrayBufferView)[] = [];
  onbufferedamountlow: ((event: Event) => void) | null = null;
  onclose: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;

  addEventListener(type: string, listener: any) {
    if (type === 'bufferedamountlow') this.onbufferedamountlow = listener;
    if (type === 'close') this.onclose = listener;
    if (type === 'error') this.onerror = listener;
  }

  removeEventListener(type: string, listener: any) {
    if (type === 'bufferedamountlow' && this.onbufferedamountlow === listener) {
      this.onbufferedamountlow = null;
    }
  }

  send(data: ArrayBuffer | ArrayBufferView) {
    if (this.readyState !== 'open') {
      throw new Error('InvalidStateError: RTCDataChannel is not open');
    }
    this.sentPayloads.push(data);
    this.bufferedAmount += (data as any).byteLength ?? 0;
  }

  drain(amount: number) {
    this.bufferedAmount = Math.max(0, this.bufferedAmount - amount);
    if (this.bufferedAmount <= this.bufferedAmountLowThreshold && this.onbufferedamountlow) {
      this.onbufferedamountlow(new Event('bufferedamountlow'));
    }
  }

  close() {
    this.readyState = 'closed';
    if (this.onclose) {
      this.onclose(new Event('close'));
    }
  }
}

describe('Seam 2: DataChannelFlowController', () => {
  it('initializes with default watermarks per ADR-0003 and configures threshold', () => {
    const mockDc = new MockRTCDataChannel();
    const controller = new DataChannelFlowController(mockDc as unknown as RTCDataChannel);

    expect(controller.highWatermark).toBe(DEFAULT_HIGH_WATERMARK); // 1 MiB
    expect(controller.lowWatermark).toBe(DEFAULT_LOW_WATERMARK);   // 256 KiB
    expect(mockDc.bufferedAmountLowThreshold).toBe(DEFAULT_LOW_WATERMARK);
  });

  it('sends immediately when bufferedAmount is below high watermark', async () => {
    const mockDc = new MockRTCDataChannel();
    const controller = new DataChannelFlowController(mockDc as unknown as RTCDataChannel);

    const chunk = new Uint8Array(64 * 1024); // 64 KiB
    await controller.send(chunk);

    expect(mockDc.sentPayloads).toHaveLength(1);
    expect(mockDc.bufferedAmount).toBe(64 * 1024);
  });

  it('pauses and waits for drain when bufferedAmount reaches 1 MiB high watermark', async () => {
    const mockDc = new MockRTCDataChannel();
    const controller = new DataChannelFlowController(mockDc as unknown as RTCDataChannel);

    // Send 16 chunks of 64 KiB = 1024 KiB = 1 MiB
    const chunkSize = 64 * 1024;
    const chunk = new Uint8Array(chunkSize);

    for (let i = 0; i < 15; i++) {
      await controller.send(chunk);
    }
    expect(mockDc.sentPayloads).toHaveLength(15);
    expect(mockDc.bufferedAmount).toBe(15 * chunkSize);

    // The 16th chunk will push bufferedAmount to 1024 KiB (>= 1 MiB)
    let sendResolved = false;
    const sendPromise = controller.send(chunk).then(() => {
      sendResolved = true;
    });

    // Should be waiting for drain
    expect(mockDc.sentPayloads).toHaveLength(16);
    expect(mockDc.bufferedAmount).toBe(1024 * 1024);
    expect(sendResolved).toBe(false);

    // Drain partially to 512 KiB (still above 256 KiB low watermark)
    mockDc.drain(512 * 1024);
    expect(mockDc.bufferedAmount).toBe(512 * 1024);
    expect(sendResolved).toBe(false);

    // Drain down to 256 KiB (at or below low watermark) -> fires bufferedamountlow
    mockDc.drain(256 * 1024);
    expect(mockDc.bufferedAmount).toBe(256 * 1024);

    await sendPromise;
    expect(sendResolved).toBe(true);
  });

  it('rejects pending drain promise if dataChannel closes during wait', async () => {
    const mockDc = new MockRTCDataChannel();
    const controller = new DataChannelFlowController(mockDc as unknown as RTCDataChannel);

    mockDc.bufferedAmount = 1024 * 1024; // already at 1 MiB
    const drainPromise = controller.waitForDrain();

    mockDc.close();
    await expect(drainPromise).rejects.toThrow('RTCDataChannel closed or errored while waiting for buffer drain');
  });

  it('throws immediately when sending on non-open dataChannel', async () => {
    const mockDc = new MockRTCDataChannel();
    mockDc.readyState = 'closed';
    const controller = new DataChannelFlowController(mockDc as unknown as RTCDataChannel);

    const chunk = new Uint8Array(100);
    await expect(controller.send(chunk)).rejects.toThrow('RTCDataChannel is not open');
  });

  it('resolves waitForDrain via fallback poll even if bufferedamountlow event does not fire', async () => {
    const mockDc = new MockRTCDataChannel();
    const controller = new DataChannelFlowController(mockDc as unknown as RTCDataChannel);

    mockDc.bufferedAmount = 1024 * 1024;
    const drainPromise = controller.waitForDrain();

    // Simulate browser draining bufferedAmount silently without firing bufferedamountlow
    mockDc.bufferedAmount = 0;

    await expect(drainPromise).resolves.toBeUndefined();
  });
});
