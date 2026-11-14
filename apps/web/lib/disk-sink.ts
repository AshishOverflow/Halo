import { IncrementalFileHasher } from "@halo/core";

export interface FileSinkOptions {
  filename: string;
  expectedSize?: number;
  expectedBlake3Hash?: string;
  mimeType?: string;
  forceMemoryFallback?: boolean;
  saveFilePicker?: (options?: { suggestedName?: string }) => Promise<FileSystemFileHandleLike>;
}

export interface FileSinkResult {
  filename: string;
  bytesWritten: number;
  verifiedBlake3Hash: string;
  mode: "disk" | "memory-fallback";
  blob?: Blob;
}

export interface FileSystemWritableFileStreamLike {
  write(data: Uint8Array | BlobPart): Promise<void>;
  close(): Promise<void>;
  abort(reason?: Error): Promise<void>;
}

export interface FileSystemFileHandleLike {
  createWritable(): Promise<FileSystemWritableFileStreamLike>;
}

export interface FileSink {
  readonly mode: "disk" | "memory-fallback";
  readonly filename: string;
  readonly bytesWritten: number;
  write(chunk: Uint8Array): Promise<void>;
  finalize(expectedBlake3Hash?: string): Promise<FileSinkResult>;
  abort(reason?: Error): Promise<void>;
}

class DiskFileSink implements FileSink {
  public readonly mode = "disk";
  public readonly filename: string;
  private writable: FileSystemWritableFileStreamLike;
  private hasher: IncrementalFileHasher;
  private _bytesWritten = 0;
  private isClosed = false;

  constructor(
    filename: string,
    writable: FileSystemWritableFileStreamLike,
    hasher: IncrementalFileHasher
  ) {
    this.filename = filename;
    this.writable = writable;
    this.hasher = hasher;
  }

  public get bytesWritten(): number {
    return this._bytesWritten;
  }

  public async write(chunk: Uint8Array): Promise<void> {
    if (this.isClosed) throw new Error("FileSink is already closed or aborted");
    // Write chunk directly to disk via FileSystemWritableFileStream without RAM ballooning
    await this.writable.write(chunk);
    this.hasher.update(chunk);
    this._bytesWritten += chunk.byteLength;
  }

  public async finalize(expectedBlake3Hash?: string): Promise<FileSinkResult> {
    if (this.isClosed) throw new Error("FileSink is already closed or aborted");

    const actualHash = this.hasher.finalize();

    if (expectedBlake3Hash && actualHash !== expectedBlake3Hash) {
      await this.abort(new Error("BLAKE3 hash mismatch"));
      throw new Error(
        `BLAKE3 integrity verification failed: expected ${expectedBlake3Hash}, got ${actualHash}`
      );
    }

    await this.writable.close();
    this.isClosed = true;

    return {
      filename: this.filename,
      bytesWritten: this._bytesWritten,
      verifiedBlake3Hash: actualHash,
      mode: "disk",
    };
  }

  public async abort(reason?: Error): Promise<void> {
    if (this.isClosed) return;
    this.isClosed = true;

    try {
      this.hasher.free();
      if (this.writable && typeof this.writable.abort === "function") {
        await this.writable.abort(reason);
      }
    } catch (e) {
      console.warn("Failed to abort writable stream:", e);
    }
  }
}

class MemoryFallbackFileSink implements FileSink {
  public readonly mode = "memory-fallback";
  public readonly filename: string;
  private mimeType: string;
  private hasher: IncrementalFileHasher;
  private _bytesWritten = 0;
  private bufferedChunks: Uint8Array[] = [];
  private isClosed = false;

  constructor(
    filename: string,
    hasher: IncrementalFileHasher,
    mimeType = "application/octet-stream"
  ) {
    this.filename = filename;
    this.hasher = hasher;
    this.mimeType = mimeType;
  }

  public get bytesWritten(): number {
    return this._bytesWritten;
  }

  public async write(chunk: Uint8Array): Promise<void> {
    if (this.isClosed) throw new Error("FileSink is already closed or aborted");
    this.hasher.update(chunk);
    this._bytesWritten += chunk.byteLength;
    this.bufferedChunks.push(new Uint8Array(chunk));
  }

  public async finalize(expectedBlake3Hash?: string): Promise<FileSinkResult> {
    if (this.isClosed) throw new Error("FileSink is already closed or aborted");

    const actualHash = this.hasher.finalize();

    if (expectedBlake3Hash && actualHash !== expectedBlake3Hash) {
      await this.abort(new Error("BLAKE3 hash mismatch"));
      throw new Error(
        `BLAKE3 integrity verification failed: expected ${expectedBlake3Hash}, got ${actualHash}`
      );
    }

    const blob = new Blob(this.bufferedChunks as BlobPart[], { type: this.mimeType });
    this.isClosed = true;

    // Zeroize memory buffers
    for (const chunk of this.bufferedChunks) {
      chunk.fill(0);
    }
    this.bufferedChunks = [];

    return {
      filename: this.filename,
      bytesWritten: this._bytesWritten,
      verifiedBlake3Hash: actualHash,
      mode: "memory-fallback",
      blob,
    };
  }

  public async abort(reason?: Error): Promise<void> {
    if (this.isClosed) return;
    this.isClosed = true;

    this.hasher.free();
    for (const chunk of this.bufferedChunks) {
      chunk.fill(0);
    }
    this.bufferedChunks = [];
  }
}

/**
 * Creates a streaming FileSink writing decrypted chunks either directly to disk
 * via the File System Access API with O(1) RAM usage, or into a fallback memory buffer.
 */
export async function createFileSink(options: FileSinkOptions): Promise<FileSink> {
  const {
    filename,
    forceMemoryFallback = false,
    mimeType = "application/octet-stream",
    saveFilePicker,
  } = options;

  const hasher = await IncrementalFileHasher.create();

  if (!forceMemoryFallback) {
    const picker =
      saveFilePicker ||
      (typeof window !== "undefined" && "showSaveFilePicker" in window
        ? (window as any).showSaveFilePicker.bind(window)
        : null);

    if (picker) {
      try {
        const handle = await picker({
          suggestedName: filename,
        });
        if (handle && typeof handle.createWritable === "function") {
          const writable = await handle.createWritable();
          return new DiskFileSink(filename, writable, hasher);
        }
      } catch (err: any) {
        if (err?.name === "AbortError") {
          hasher.free();
          throw err;
        }
        console.warn("showSaveFilePicker unavailable or denied, falling back to memory:", err);
      }
    }
  }

  return new MemoryFallbackFileSink(filename, hasher, mimeType);
}

/**
 * Triggers a browser file download from a memory-buffered Blob.
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
