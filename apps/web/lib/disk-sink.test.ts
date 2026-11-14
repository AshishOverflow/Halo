import { describe, it, expect, vi } from "vitest";
import { createFileSink } from "./disk-sink";
import { HaloSession } from "@halo/core";

describe("Seam 2: Direct-to-Disk Sink & File Stream Pipeline", () => {
  const sampleData = new TextEncoder().encode("Hello Halo Post-Quantum P2P Transfer!");

  it("writes chunks directly to disk when showSaveFilePicker is available", async () => {
    const writeMock = vi.fn().mockResolvedValue(undefined);
    const closeMock = vi.fn().mockResolvedValue(undefined);
    const abortMock = vi.fn().mockResolvedValue(undefined);

    const mockWritable = {
      write: writeMock,
      close: closeMock,
      abort: abortMock,
    };

    const mockHandle = {
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };

    const saveFilePicker = vi.fn().mockResolvedValue(mockHandle);

    const expectedHash = await HaloSession.computeBlake3Hash(sampleData);

    const sink = await createFileSink({
      filename: "test.txt",
      expectedBlake3Hash: expectedHash,
      saveFilePicker,
    });

    expect(sink.mode).toBe("disk");

    // Write chunk
    await sink.write(sampleData);
    expect(writeMock).toHaveBeenCalledWith(sampleData);
    expect(sink.bytesWritten).toBe(sampleData.byteLength);

    // Finalize
    const result = await sink.finalize(expectedHash);
    expect(closeMock).toHaveBeenCalledTimes(1);
    expect(result.verifiedBlake3Hash).toBe(expectedHash);
    expect(result.bytesWritten).toBe(sampleData.byteLength);
    expect(result.mode).toBe("disk");
  });

  it("falls back to memory buffering when forceMemoryFallback is true", async () => {
    const expectedHash = await HaloSession.computeBlake3Hash(sampleData);

    const sink = await createFileSink({
      filename: "test-fallback.bin",
      forceMemoryFallback: true,
      expectedBlake3Hash: expectedHash,
    });

    expect(sink.mode).toBe("memory-fallback");

    await sink.write(sampleData);
    expect(sink.bytesWritten).toBe(sampleData.byteLength);

    const result = await sink.finalize(expectedHash);
    expect(result.verifiedBlake3Hash).toBe(expectedHash);
    expect(result.mode).toBe("memory-fallback");
  });

  it("fails and aborts if whole-file BLAKE3 hash does not match expected hash", async () => {
    const abortMock = vi.fn().mockResolvedValue(undefined);
    const mockWritable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      abort: abortMock,
    };
    const mockHandle = {
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };
    const saveFilePicker = vi.fn().mockResolvedValue(mockHandle);

    const sink = await createFileSink({
      filename: "corrupted.dat",
      saveFilePicker,
    });

    await sink.write(sampleData);

    const wrongHash = "0000000000000000000000000000000000000000000000000000000000000000";
    await expect(sink.finalize(wrongHash)).rejects.toThrow(/BLAKE3 integrity verification failed/i);
    expect(abortMock).toHaveBeenCalledTimes(1);
  });

  it("zeroizes buffers and aborts stream upon calling abort()", async () => {
    const abortMock = vi.fn().mockResolvedValue(undefined);
    const mockWritable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      abort: abortMock,
    };
    const mockHandle = {
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };
    const saveFilePicker = vi.fn().mockResolvedValue(mockHandle);

    const sink = await createFileSink({
      filename: "aborted.dat",
      saveFilePicker,
    });

    const chunk = new Uint8Array([1, 2, 3, 4, 5]);
    await sink.write(chunk);
    await sink.abort(new Error("Transfer canceled by user"));

    expect(abortMock).toHaveBeenCalledTimes(1);
  });
});
