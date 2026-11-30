import { describe, it, expect, vi, beforeEach } from "vitest";
import { HaloTransferCoordinator } from "./use-halo-transfer";
import { HaloSession } from "@halo/core";

describe("Seam 3: Halo Transfer Orchestrator & Reactive Metrics", () => {
  let mockSignaling: any;
  let mockAdapter: any;
  let mockSession: any;
  let mockSink: any;

  beforeEach(() => {
    mockSignaling = {
      connect: vi.fn().mockResolvedValue(undefined),
      send: vi.fn(),
      onEnvelope: vi.fn().mockReturnValue(() => {}),
      close: vi.fn(),
    };

    mockSession = {
      state: "Idle",
      onStateChange: vi.fn((cb) => {
        mockSession._onStateChange = cb;
        return () => {};
      }),
      close: vi.fn(),
      cancel: vi.fn(),
    };

    mockAdapter = {
      session: mockSession,
      signaling: mockSignaling,
      initiate: vi.fn().mockResolvedValue(undefined),
      listen: vi.fn().mockResolvedValue(undefined),
      getSAS: vi.fn().mockReturnValue({
        words: ["quantum", "falcon", "orbit", "cipher"],
        words_string: "quantum-falcon-orbit-cipher",
        emojis: ["🚀", "🛡️", "💎", "⚡"],
        emojis_string: "🚀 🛡️ 💎 ⚡",
      }),
      confirmSAS: vi.fn(),
      waitForDataChannel: vi.fn().mockResolvedValue({
        bufferedAmount: 0,
        send: vi.fn().mockResolvedValue(undefined),
        waitForDrain: vi.fn().mockResolvedValue(undefined),
      }),
      onWireEvent: vi.fn((cb) => {
        mockAdapter._onWireEvent = cb;
        return () => {};
      }),
      onError: vi.fn((cb) => {
        mockAdapter._onError = cb;
        return () => {};
      }),
      sendManifest: vi.fn().mockResolvedValue(undefined),
      sendChunk: vi.fn().mockResolvedValue(undefined),
      sendCheckpointAck: vi.fn().mockResolvedValue(undefined),
      sendTransferComplete: vi.fn().mockResolvedValue(undefined),
      cancel: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
    };

    mockSink = {
      mode: "disk",
      bytesWritten: 0,
      write: vi.fn().mockResolvedValue(undefined),
      finalize: vi.fn().mockResolvedValue({
        filename: "test.txt",
        bytesWritten: 100,
        verifiedBlake3Hash: "abc",
        mode: "disk",
      }),
      abort: vi.fn().mockResolvedValue(undefined),
    };
  });

  it("manages sender workflow: staging files, generating share URL, and waiting for SAS", async () => {
    const coordinator = new HaloTransferCoordinator({
      signalingFactory: () => mockSignaling,
      sessionFactory: async () => mockSession,
      adapterFactory: () => mockAdapter,
    });

    expect(coordinator.status).toBe("idle");

    // 1. Stage file
    const sampleFile = new File(["Halo PQC Test Content"], "halo_doc.txt", {
      type: "text/plain",
    });
    coordinator.stageFiles([sampleFile]);

    expect(coordinator.status).toBe("staging");
    expect(coordinator.stagedFiles.length).toBe(1);
    expect(coordinator.stagedFiles[0].name).toBe("halo_doc.txt");
    expect(coordinator.totalBatchSize).toBe(sampleFile.size);

    // 2. Start transfer
    await coordinator.startTransfer("https://halo.app");

    expect(coordinator.status).toBe("sharing");
    expect(coordinator.shareableUrl).toContain("#room=");
    expect(coordinator.shareableUrl).toContain("&key=");
    expect(mockAdapter.initiate).toHaveBeenCalledTimes(1);

    // 3. Peer connects and transitions to VerifyingSAS
    mockSession._onStateChange("VerifyingSAS", "Handshaking");
    expect(coordinator.status).toBe("verifying_sas");
    expect(coordinator.sas).toBeDefined();
    expect(coordinator.sas?.words_string).toBe("quantum-falcon-orbit-cipher");
  });

  it("handles receiver workflow: auto-connects with URL credentials and confirms SAS before sink writes", async () => {
    const sampleSessionId = "0123456789abcdef0123456789abcdef";
    const sampleKey = "a0b1c2d3e4f5061728394a5b6c7d8e9fa0b1c2d3e4f5061728394a5b6c7d8e9f";

    const coordinator = new HaloTransferCoordinator({
      initialCredentials: { sessionId: sampleSessionId, roomSecretHex: sampleKey },
      signalingFactory: () => mockSignaling,
      sessionFactory: async () => mockSession,
      adapterFactory: () => mockAdapter,
      sinkFactory: async () => mockSink,
    });

    await coordinator.initReceiver();

    expect(coordinator.role).toBe("receiver");
    expect(mockAdapter.listen).toHaveBeenCalledTimes(1);

    // Peer connects and enters SAS verification
    mockSession._onStateChange("VerifyingSAS", "Handshaking");
    expect(coordinator.status).toBe("verifying_sas");

    // Confirm SAS
    await coordinator.confirmSAS();
    expect(mockAdapter.confirmSAS).toHaveBeenCalledTimes(1);
    expect(coordinator.status).toBe("streaming");
  });

  it("updates real-time metrics during chunk streaming and completes when TransferComplete is handled", async () => {
    const coordinator = new HaloTransferCoordinator({
      signalingFactory: () => mockSignaling,
      sessionFactory: async () => mockSession,
      adapterFactory: () => mockAdapter,
    });

    const sampleFile = new File([new Uint8Array(200)], "payload.bin");
    coordinator.stageFiles([sampleFile]);
    await coordinator.startTransfer("https://halo.app");

    mockSession._onStateChange("VerifyingSAS", "Handshaking");
    await coordinator.confirmSAS();

    expect(coordinator.status).toBe("streaming");

    // Simulate wire event TransferComplete
    mockAdapter._onWireEvent({ type: "TransferComplete" });
    expect(coordinator.status).toBe("completed");
    expect(mockAdapter.close).toHaveBeenCalledTimes(1);
  });

  it("cancels transfer and closes adapter when cancel() is called", async () => {
    const coordinator = new HaloTransferCoordinator({
      signalingFactory: () => mockSignaling,
      sessionFactory: async () => mockSession,
      adapterFactory: () => mockAdapter,
    });

    const sampleFile = new File(["test"], "cancel.txt");
    coordinator.stageFiles([sampleFile]);
    await coordinator.startTransfer("https://halo.app");

    await coordinator.cancel();
    expect(coordinator.status).toBe("cancelled");
    expect(mockAdapter.cancel).toHaveBeenCalledTimes(1);
  });

  it("reports adapter connection drop errors via onError during streaming", async () => {
    const onError = vi.fn();
    const coordinator = new HaloTransferCoordinator({
      signalingFactory: () => mockSignaling,
      sessionFactory: async () => mockSession,
      adapterFactory: () => mockAdapter,
      onError,
    });

    const sampleFile = new File([new Uint8Array(200)], "payload.bin");
    coordinator.stageFiles([sampleFile]);
    await coordinator.startTransfer("https://halo.app");

    mockSession._onStateChange("VerifyingSAS", "Handshaking");
    await coordinator.confirmSAS();
    expect(coordinator.status).toBe("streaming");

    mockAdapter._onError(new Error("RTCDataChannel closed unexpectedly during transfer"));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(coordinator.error).toBe("RTCDataChannel closed unexpectedly during transfer");
  });

  it("fails fast on receiver when a chunk sequence gap is detected", async () => {
    const onError = vi.fn();
    const mockSink = {
      mode: "memory-fallback" as const,
      filename: "payload.bin",
      bytesWritten: 0,
      write: vi.fn().mockResolvedValue(undefined),
      finalize: vi.fn().mockResolvedValue({
        filename: "payload.bin",
        bytesWritten: 100,
        verifiedBlake3Hash: "hash",
        mode: "memory-fallback" as const,
      }),
      abort: vi.fn().mockResolvedValue(undefined),
    };

    const coordinator = new HaloTransferCoordinator({
      initialCredentials: { sessionId: "seq-gap-room", roomSecretHex: "aa".repeat(32) },
      signalingFactory: () => mockSignaling,
      sessionFactory: async () => mockSession,
      adapterFactory: () => mockAdapter,
      sinkFactory: async () => mockSink,
      onError,
    });

    await coordinator.initReceiver();
    mockSession._onStateChange("VerifyingSAS", "Handshaking");
    await coordinator.confirmSAS();

    mockAdapter._onWireEvent({
      type: "ManifestReceived",
      manifest: {
        files: [{ name: "payload.bin", relative_path: "payload.bin", size: 200, blake3_hash: "hash" }],
      },
    });
    mockAdapter._onWireEvent({
      type: "ChunkReceived",
      sequence_number: 2,
      data: new Uint8Array(100),
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(coordinator.error).toContain("expected sequence 1, got 2");
  });
});
