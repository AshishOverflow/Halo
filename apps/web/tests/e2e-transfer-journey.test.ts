import { describe, it, expect, vi } from "vitest";
import { HaloTransferCoordinator } from "../lib/use-halo-transfer";
import {
  parseRoomCredentials,
  formatShareableUrl,
  scrubRoomCredentialsFromUrl,
} from "../lib/url-secret";
import { HaloSession, WebRTCAdapter, SignalingClient } from "@halo/core";

// Minimal in-memory Signaling bus for simulated two-tab environment
function createInMemorySignalingPair(sessionId: string) {
  const aliceSubscribers = new Set<(envelope: any) => void>();
  const bobSubscribers = new Set<(envelope: any) => void>();

  const aliceSignaling = {
    connect: vi.fn().mockResolvedValue(undefined),
    send: vi.fn((envelope: any) => {
      setTimeout(() => {
        for (const sub of bobSubscribers) sub(envelope);
      }, 0);
    }),
    onEnvelope: vi.fn((cb: (envelope: any) => void) => {
      aliceSubscribers.add(cb);
      return () => aliceSubscribers.delete(cb);
    }),
    close: vi.fn(),
  } as unknown as SignalingClient;

  const bobSignaling = {
    connect: vi.fn().mockResolvedValue(undefined),
    send: vi.fn((envelope: any) => {
      setTimeout(() => {
        for (const sub of aliceSubscribers) sub(envelope);
      }, 0);
    }),
    onEnvelope: vi.fn((cb: (envelope: any) => void) => {
      bobSubscribers.add(cb);
      return () => bobSubscribers.delete(cb);
    }),
    close: vi.fn(),
  } as unknown as SignalingClient;

  return { aliceSignaling, bobSignaling };
}

// In-memory loopback DataChannel and PeerConnection pair
function createLoopbackPeerConnectionPair() {
  class LoopbackChannel {
    readyState = "open";
    bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    binaryType = "arraybuffer";
    onopen: any = null;
    onmessage: any = null;
    onclose: any = null;
    onerror: any = null;
    onbufferedamountlow: any = null;
    peerChannel: LoopbackChannel | null = null;

    constructor(public label: string) {}

    send(data: any) {
      if (this.peerChannel && this.peerChannel.readyState === "open") {
        const bytes = data instanceof ArrayBuffer ? data : data.buffer || data;
        setTimeout(() => {
          if (this.peerChannel && this.peerChannel.onmessage) {
            this.peerChannel.onmessage({ data: bytes });
          }
        }, 0);
      }
    }

    close() {
      this.readyState = "closed";
      if (this.onclose) this.onclose({ type: "close" });
    }
  }

  let alicePC: any = null;
  let bobPC: any = null;

  class LoopbackPC {
    localDescription: any = null;
    remoteDescription: any = null;
    onicecandidate: any = null;
    ondatachannel: any = null;
    dc: LoopbackChannel | null = null;

    constructor(public isInitiator: boolean) {
      if (isInitiator) alicePC = this;
      else bobPC = this;
    }

    createDataChannel(label: string) {
      const dc = new LoopbackChannel(label);
      this.dc = dc;
      return dc;
    }

    async createOffer() {
      return { type: "offer", sdp: "v=0\r\no=alice 1000 1 IN IP4 127.0.0.1\r\n" };
    }

    async createAnswer() {
      return { type: "answer", sdp: "v=0\r\no=bob 2000 1 IN IP4 127.0.0.1\r\n" };
    }

    async setLocalDescription(desc: any) {
      this.localDescription = desc;
    }

    async setRemoteDescription(desc: any) {
      this.remoteDescription = desc;
      if (!this.isInitiator && alicePC && alicePC.dc) {
        const bobDC = new LoopbackChannel(alicePC.dc.label);
        this.dc = bobDC;
        alicePC.dc.peerChannel = bobDC;
        bobDC.peerChannel = alicePC.dc;
        setTimeout(() => {
          if (this.ondatachannel) {
            this.ondatachannel({ channel: bobDC });
          }
          if (alicePC.dc.onopen) alicePC.dc.onopen({ type: "open" });
          if (bobDC.onopen) bobDC.onopen({ type: "open" });
        }, 5);
      }
    }

    async addIceCandidate() {}
    close() {
      if (this.dc) this.dc.close();
    }
  }

  return {
    aliceFactory: () => new LoopbackPC(true) as unknown as RTCPeerConnection,
    bobFactory: () => new LoopbackPC(false) as unknown as RTCPeerConnection,
  };
}

describe("Seam 5: End-to-End User Journey", () => {
  it("executes complete lifecycle: file selection, URL secret exchange, scrubbing, SAS agreement, direct-to-disk streaming, and whole-file BLAKE3 verification", async () => {
    // 1. Prepare simulated file payload (128 KiB: two 64 KiB chunks)
    const fileBytes = new Uint8Array(128 * 1024);
    for (let i = 0; i < fileBytes.length; i++) {
      fileBytes[i] = (i * 31 + 7) & 0xff;
    }
    const expectedBlake3 = await HaloSession.computeBlake3Hash(fileBytes);

    const testFile = new File([fileBytes], "pqc_whitepaper.pdf", {
      type: "application/pdf",
    });

    const { aliceFactory, bobFactory } = createLoopbackPeerConnectionPair();
    let signalingPair: ReturnType<typeof createInMemorySignalingPair> | null = null;

    // Direct-to-disk mock sink for Bob
    const writtenChunks: Uint8Array[] = [];
    const mockWritable = {
      write: vi.fn(async (chunk: Uint8Array) => {
        writtenChunks.push(new Uint8Array(chunk));
      }),
      close: vi.fn().mockResolvedValue(undefined),
      abort: vi.fn().mockResolvedValue(undefined),
    };
    const mockHandle = {
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };
    const saveFilePicker = vi.fn().mockResolvedValue(mockHandle);

    // 2. Sender (Alice) stages file and initiates transfer
    const alice = new HaloTransferCoordinator({
      signalingFactory: (_url, sessionId) => {
        signalingPair = createInMemorySignalingPair(sessionId);
        return signalingPair.aliceSignaling;
      },
      adapterFactory: (opts) =>
        new WebRTCAdapter({
          ...opts,
          peerConnectionFactory: aliceFactory,
        }),
    });

    alice.stageFiles([testFile]);
    expect(alice.status).toBe("staging");
    expect(alice.totalBatchSize).toBe(128 * 1024);

    await alice.startTransfer("https://halo.app");
    expect(alice.status).toBe("sharing");
    expect(alice.shareableUrl).toContain("#room=");
    expect(alice.shareableUrl).toContain("&key=");

    // 3. Receiver (Bob) receives link, extracts URL fragment, and immediately scrubs it
    const credentials = parseRoomCredentials(alice.shareableUrl);
    expect(credentials).not.toBeNull();

    const replaceStateMock = vi.fn();
    const fakeHistory = { replaceState: replaceStateMock } as unknown as History;
    const fakeLocation = {
      pathname: "/",
      search: "",
      hash: `#room=${credentials!.sessionId}&key=${credentials!.roomSecretHex}`,
    } as unknown as Location;

    scrubRoomCredentialsFromUrl(fakeHistory, fakeLocation);
    expect(replaceStateMock).toHaveBeenCalledWith(null, "", "/");

    // 4. Bob connects as receiver
    const bob = new HaloTransferCoordinator({
      initialCredentials: credentials,
      signalingFactory: () => signalingPair!.bobSignaling,
      adapterFactory: (opts) =>
        new WebRTCAdapter({
          ...opts,
          peerConnectionFactory: bobFactory,
        }),
      sinkFactory: (opts) =>
        import("../lib/disk-sink").then((m) =>
          m.createFileSink({
            ...opts,
            saveFilePicker,
          })
        ),
    });

    await bob.initReceiver();

    // 5. Wait for WebRTC PQC Handshake and transition to VerifyingSAS on both peers
    const timeout = Date.now() + 5000;
    while ((alice.status !== "verifying_sas" || bob.status !== "verifying_sas") && Date.now() < timeout) {
      await new Promise((r) => setTimeout(r, 20));
    }

    expect(alice.status).toBe("verifying_sas");
    expect(bob.status).toBe("verifying_sas");

    // 6. Verify human-readable SAS strings match identically
    expect(alice.sas).toBeDefined();
    expect(bob.sas).toBeDefined();
    expect(alice.sas?.words_string).toBe(bob.sas?.words_string);
    expect(alice.sas?.emojis_string).toBe(bob.sas?.emojis_string);

    // 7. Both peers confirm SAS to authorize data transfer
    await Promise.all([alice.confirmSAS(), bob.confirmSAS()]);

    // 8. Wait for transfer streaming, disk sink commits, and completion
    const streamTimeout = Date.now() + 5000;
    while (
      (alice.status !== "completed" || bob.status !== "completed") &&
      Date.now() < streamTimeout
    ) {
      await new Promise((r) => setTimeout(r, 20));
    }

    expect(bob.status).toBe("completed");
    expect(alice.status).toBe("completed");

    // 9. Verify direct-to-disk write and integrity
    expect(mockWritable.write).toHaveBeenCalled();
    expect(mockWritable.close).toHaveBeenCalledTimes(1);

    const reassembled = new Uint8Array(128 * 1024);
    let offset = 0;
    for (const chunk of writtenChunks) {
      reassembled.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const reassembledHash = await HaloSession.computeBlake3Hash(reassembled);
    expect(reassembledHash).toBe(expectedBlake3);
    expect(bob.completedResult?.verifiedBlake3Hash).toBe(expectedBlake3);
    expect(bob.completedResult?.mode).toBe("disk");
  });

  it("handles receiver save dialog delay and asymmetric SAS confirmation without dropping chunks", async () => {
    const rawFileBytes = new Uint8Array(64 * 1024);
    for (let i = 0; i < rawFileBytes.length; i++) {
      rawFileBytes[i] = (i * 13) % 256;
    }
    const expectedBlake3 = await HaloSession.computeBlake3Hash(rawFileBytes);
    const testFile = new File([rawFileBytes], "delayed-save.bin");

    const { aliceFactory, bobFactory } = createLoopbackPeerConnectionPair();
    let signalingPair: ReturnType<typeof createInMemorySignalingPair> | null = null;

    const writtenChunks: Uint8Array[] = [];
    const mockWritable = {
      write: vi.fn(async (chunk: Uint8Array) => {
        writtenChunks.push(new Uint8Array(chunk));
      }),
      close: vi.fn().mockResolvedValue(undefined),
      abort: vi.fn().mockResolvedValue(undefined),
    };
    const mockHandle = {
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };

    // Simulate user taking time to choose destination in file picker dialog
    const saveFilePicker = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 80));
      return mockHandle;
    });

    const alice = new HaloTransferCoordinator({
      signalingFactory: (_url, sessionId) => {
        signalingPair = createInMemorySignalingPair(sessionId);
        return signalingPair.aliceSignaling;
      },
      adapterFactory: (opts) =>
        new WebRTCAdapter({
          ...opts,
          peerConnectionFactory: aliceFactory,
        }),
    });

    alice.stageFiles([testFile]);
    await alice.startTransfer("https://halo.app");

    const credentials = parseRoomCredentials(alice.shareableUrl)!;

    const bob = new HaloTransferCoordinator({
      initialCredentials: credentials,
      signalingFactory: () => signalingPair!.bobSignaling,
      adapterFactory: (opts) =>
        new WebRTCAdapter({
          ...opts,
          peerConnectionFactory: bobFactory,
        }),
      sinkFactory: (opts) =>
        import("../lib/disk-sink").then((m) =>
          m.createFileSink({
            ...opts,
            saveFilePicker,
          })
        ),
    });

    await bob.initReceiver();

    const timeout = Date.now() + 5000;
    while ((alice.status !== "verifying_sas" || bob.status !== "verifying_sas") && Date.now() < timeout) {
      await new Promise((r) => setTimeout(r, 20));
    }

    // Alice confirms SAS FIRST; Bob confirms SAS 60ms later
    await alice.confirmSAS();
    await new Promise((r) => setTimeout(r, 60));
    await bob.confirmSAS();

    const streamTimeout = Date.now() + 5000;
    while (
      (alice.status !== "completed" || bob.status !== "completed") &&
      Date.now() < streamTimeout
    ) {
      await new Promise((r) => setTimeout(r, 20));
    }

    expect(bob.status).toBe("completed");
    expect(alice.status).toBe("completed");
    expect(mockWritable.write).toHaveBeenCalled();
    expect(mockWritable.close).toHaveBeenCalledTimes(1);

    const reassembled = new Uint8Array(64 * 1024);
    let offset = 0;
    for (const chunk of writtenChunks) {
      reassembled.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const reassembledHash = await HaloSession.computeBlake3Hash(reassembled);
    expect(reassembledHash).toBe(expectedBlake3);
    expect(bob.completedResult?.verifiedBlake3Hash).toBe(expectedBlake3);
  });
});
