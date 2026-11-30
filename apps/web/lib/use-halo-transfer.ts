import { useState, useEffect, useRef, useCallback } from "react";
import {
  HaloSession,
  SignalingClient,
  WebRTCAdapter,
  ShortAuthenticationString,
  SessionManifest,
  ReceiverEvent,
  IncrementalFileHasher,
} from "@halo/core";
import {
  parseRoomCredentials,
  formatShareableUrl,
  RoomCredentials,
} from "./url-secret";
import { createFileSink, FileSink, FileSinkOptions, FileSinkResult } from "./disk-sink";

export type TransferStatus =
  | "idle"
  | "staging"
  | "connecting"
  | "sharing"
  | "verifying_sas"
  | "streaming"
  | "completed"
  | "cancelled"
  | "failed";

export type TransferRole = "sender" | "receiver";

export interface StagedFile {
  file: File;
  name: string;
  size: number;
  relativePath?: string;
}

export interface TransferMetrics {
  bytesTransferred: number;
  totalBytes: number;
  percentage: number;
  speedMBs: number;
  timeRemainingSec: number;
  isStalled?: boolean;
}

export interface HaloTransferConfig {
  signalingUrl?: string;
  signalingFactory?: (url: string, sessionId: string) => SignalingClient;
  sessionFactory?: (
    role: "initiator" | "responder",
    sessionId: string,
    roomSecret: Uint8Array
  ) => Promise<HaloSession | any>;
  adapterFactory?: (options: any) => WebRTCAdapter;
  sinkFactory?: (options: FileSinkOptions) => Promise<FileSink>;
  initialCredentials?: RoomCredentials | null;
  onStateChange?: (state: TransferStatus) => void;
  onMetricsUpdate?: (metrics: TransferMetrics) => void;
  onError?: (err: Error) => void;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function getDefaultRelayUrl(): string {
  if (process.env.NEXT_PUBLIC_RELAY_URL) {
    return process.env.NEXT_PUBLIC_RELAY_URL;
  }
  if (typeof window !== "undefined" && window.location.hostname) {
    const isHttps = window.location.protocol === "https:";
    const scheme = isHttps ? "wss:" : "ws:";
    const host = window.location.hostname;
    // In production HTTPS, reverse proxies generally terminate SSL on standard port 443
    const port = isHttps ? "" : ":8080";
    return `${scheme}//${host}${port}/ws`;
  }
  return "ws://127.0.0.1:8080/ws";
}

const CHUNK_SIZE = 32 * 1024; // 32 KiB bounded chunks (safely under 64 KiB SCTP limit after framing + AEAD)
const STALL_TIMEOUT_MS = 10_000;

function getDefaultRtcConfig(): RTCConfiguration | undefined {
  const turnUrl = process.env.NEXT_PUBLIC_TURN_URL;
  if (!turnUrl) return undefined;

  const iceServers: RTCIceServer[] = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:global.stun.twilio.com:3478" },
    {
      urls: turnUrl,
      ...(process.env.NEXT_PUBLIC_TURN_USERNAME
        ? { username: process.env.NEXT_PUBLIC_TURN_USERNAME }
        : {}),
      ...(process.env.NEXT_PUBLIC_TURN_CREDENTIAL
        ? { credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL }
        : {}),
    },
  ];
  return { iceServers };
}

async function readFileSlice(file: File, start: number, end: number): Promise<Uint8Array> {
  const slice = file.slice(start, end);
  if (typeof slice.arrayBuffer === "function") {
    return new Uint8Array(await slice.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = reject;
    reader.readAsArrayBuffer(slice);
  });
}

async function computeFileBlake3(file: File): Promise<string> {
  const hasher = await IncrementalFileHasher.create();
  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(offset + CHUNK_SIZE, file.size);
    const chunk = await readFileSlice(file, offset, end);
    hasher.update(chunk);
    chunk.fill(0); // Zeroize temporary slice buffer
    offset = end;
  }
  return hasher.finalize();
}

export class HaloTransferCoordinator {
  public status: TransferStatus = "idle";
  public role: TransferRole = "sender";
  public stagedFiles: StagedFile[] = [];
  public totalBatchSize = 0;
  public shareableUrl = "";
  public sas: ShortAuthenticationString | null = null;
  public metrics: TransferMetrics = {
    bytesTransferred: 0,
    totalBytes: 0,
    percentage: 0,
    speedMBs: 0,
    timeRemainingSec: 0,
    isStalled: false,
  };
  public error: string | null = null;
  public completedResult?: FileSinkResult;

  private config: HaloTransferConfig;
  private signaling: SignalingClient | null = null;
  private adapter: WebRTCAdapter | null = null;
  private currentSink: FileSink | null = null;
  private session: HaloSession | null = null;
  private credentials: RoomCredentials | null = null;
  private listeners: Set<() => void> = new Set();

  private streamStartTime = 0;
  private lastMetricTime = 0;
  private lastTransferredBytes = 0;
  private expectedManifest: SessionManifest | null = null;
  private currentFileIndex = 0;
  private currentFileBytesReceived = 0;
  private wireEventQueue: Promise<void> = Promise.resolve();
  private manifestAckResolvers: Array<() => void> = [];
  private sinkOpeningPromise: Promise<void> | null = null;
  private nextSendSeq = 1;
  private expectedReceiveSeq = 1;
  private pendingAckBytes = new Map<number, number>();
  private lastProgressTime = 0;
  private stallCheckTimer: ReturnType<typeof setInterval> | null = null;

  constructor(config: HaloTransferConfig = {}) {
    this.config = config;
    if (config.initialCredentials) {
      this.credentials = config.initialCredentials;
      this.role = "receiver";
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    if (this.config.onStateChange) {
      this.config.onStateChange(this.status);
    }
    if (this.config.onMetricsUpdate) {
      this.config.onMetricsUpdate(this.metrics);
    }
    for (const listener of this.listeners) {
      listener();
    }
  }

  public stageFiles(files: File[]): void {
    if (this.status !== "idle" && this.status !== "staging") return;

    for (const file of files) {
      this.stagedFiles.push({
        file,
        name: file.name,
        size: file.size,
        relativePath: (file as any).webkitRelativePath || file.name,
      });
    }
    this.totalBatchSize = this.stagedFiles.reduce((acc, f) => acc + f.size, 0);
    this.metrics.totalBytes = this.totalBatchSize;
    this.status = "staging";
    this.notify();
  }

  public removeStagedFile(index: number): void {
    if (this.status !== "staging") return;
    this.stagedFiles.splice(index, 1);
    this.totalBatchSize = this.stagedFiles.reduce((acc, f) => acc + f.size, 0);
    this.metrics.totalBytes = this.totalBatchSize;
    if (this.stagedFiles.length === 0) {
      this.status = "idle";
    }
    this.notify();
  }

  public async startTransfer(baseUrl = typeof window !== "undefined" ? window.location.origin : "https://halo.app"): Promise<void> {
    if (this.stagedFiles.length === 0) return;

    this.role = "sender";
    this.status = "connecting";
    this.notify();

    try {
      const { sessionId, roomSecret, roomSecretHex } = HaloSession.generateSessionParameters();
      this.credentials = { sessionId, roomSecretHex };
      this.shareableUrl = formatShareableUrl(baseUrl, this.credentials);

      const defaultRelayUrl = getDefaultRelayUrl();
      console.log(`[halo] Initiating transfer session ${sessionId} via relay ${defaultRelayUrl}`);

      this.signaling = this.config.signalingFactory
        ? this.config.signalingFactory(defaultRelayUrl, sessionId)
        : new SignalingClient({
            url: defaultRelayUrl,
            sessionId,
          });

      this.session = this.config.sessionFactory
        ? await this.config.sessionFactory("initiator", sessionId, roomSecret)
        : await HaloSession.createInitiator({
            sessionId,
            roomSecret,
          });

      this.setupSessionListeners();

      this.adapter = this.config.adapterFactory
        ? this.config.adapterFactory({
            session: this.session!,
            signaling: this.signaling,
          })
        : new WebRTCAdapter({
            session: this.session!,
            signaling: this.signaling,
            rtcConfig: getDefaultRtcConfig(),
          });

      this.setupAdapterListeners();

      this.status = "sharing";
      this.notify();

      await this.signaling.connect();
      console.log(`[halo] Sender connected to signaling relay, sending PQC offer`);
      await this.adapter.initiate();
    } catch (err: any) {
      console.error("[halo] Sender initialization failed:", err);
      this.fail(err);
    }
  }

  public async initReceiver(creds?: RoomCredentials): Promise<void> {
    if (creds) {
      this.credentials = creds;
    }
    if (!this.credentials) return;

    this.role = "receiver";
    this.status = "connecting";
    this.notify();

    try {
      const defaultRelayUrl = getDefaultRelayUrl();
      console.log(`[halo] Connecting receiver to signaling relay at ${defaultRelayUrl} for room ${this.credentials.sessionId}`);

      this.signaling = this.config.signalingFactory
        ? this.config.signalingFactory(defaultRelayUrl, this.credentials.sessionId)
        : new SignalingClient({
            url: defaultRelayUrl,
            sessionId: this.credentials.sessionId,
          });

      const roomSecret = hexToBytes(this.credentials.roomSecretHex);
      this.session = this.config.sessionFactory
        ? await this.config.sessionFactory("responder", this.credentials.sessionId, roomSecret)
        : await HaloSession.createResponder(
            this.credentials.sessionId,
            roomSecret
          );

      this.setupSessionListeners();

      this.adapter = this.config.adapterFactory
        ? this.config.adapterFactory({
            session: this.session!,
            signaling: this.signaling,
          })
        : new WebRTCAdapter({
            session: this.session!,
            signaling: this.signaling,
            rtcConfig: getDefaultRtcConfig(),
          });

      this.setupAdapterListeners();

      // Listen before connecting so incoming envelopes from the relay are immediately dispatched
      await this.adapter.listen();

      await this.signaling.connect();
      console.log(`[halo] Receiver connected to signaling relay, awaiting PQC offer`);
    } catch (err: any) {
      console.error("[halo] Receiver initialization failed:", err);
      this.fail(err);
    }
  }

  private setupSessionListeners(): void {
    if (!this.session) return;
    this.session.onStateChange((newState) => {
      if (newState === "VerifyingSAS" && this.adapter) {
        try {
          this.sas = this.adapter.getSAS();
        } catch {
          // ignore
        }
        this.status = "verifying_sas";
        this.notify();
      } else if (newState === "Failed") {
        this.status = "failed";
        this.notify();
      }
    });
  }

  private notifyManifestAck(): void {
    const resolvers = [...this.manifestAckResolvers];
    this.manifestAckResolvers = [];
    for (const resolve of resolvers) {
      resolve();
    }
  }

  private waitForManifestAck(timeoutMs = 120000): Promise<void> {
    return new Promise((resolve) => {
      let resolved = false;
      const timer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      }, timeoutMs);

      this.manifestAckResolvers.push(() => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          resolve();
        }
      });
    });
  }

  private async openSinkForCurrentFile(): Promise<void> {
    if (!this.expectedManifest) return;
    const fileMeta = this.expectedManifest.files[this.currentFileIndex];
    if (fileMeta) {
      const sinkFactory = this.config.sinkFactory || createFileSink;
      const promise = (async () => {
        this.currentSink = await sinkFactory({
          filename: fileMeta.name,
          expectedSize: fileMeta.size,
          expectedBlake3Hash: fileMeta.blake3_hash,
        });
      })();
      this.sinkOpeningPromise = promise;
      try {
        await promise;
      } finally {
        this.sinkOpeningPromise = null;
      }
    }
  }

  private startStallMonitor(): void {
    this.stopStallMonitor();
    this.lastProgressTime = Date.now();
    this.stallCheckTimer = setInterval(() => {
      if (this.status !== "streaming") {
        this.stopStallMonitor();
        return;
      }
      const stalled = Date.now() - this.lastProgressTime >= STALL_TIMEOUT_MS;
      if (stalled !== Boolean(this.metrics.isStalled)) {
        this.metrics = { ...this.metrics, isStalled: stalled };
        this.notify();
      }
    }, 1000);
  }

  private stopStallMonitor(): void {
    if (this.stallCheckTimer !== null) {
      clearInterval(this.stallCheckTimer);
      this.stallCheckTimer = null;
    }
  }

  private setupAdapterListeners(): void {
    if (!this.adapter) return;

    if (typeof this.adapter.onError === "function") {
      this.adapter.onError((err: Error) => {
        if (this.status === "streaming" || this.status === "verifying_sas" || this.status === "connecting" || this.status === "sharing") {
          this.fail(err);
        }
      });
    }

    this.adapter.onWireEvent((event: ReceiverEvent) => {
      if (event.type === "TransferComplete") {
        this.stopStallMonitor();
        this.notifyManifestAck();
        this.metrics = {
          ...this.metrics,
          bytesTransferred: this.metrics.totalBytes,
          percentage: 100,
          timeRemainingSec: 0,
          isStalled: false,
        };
        this.status = "completed";
        if (this.adapter) {
          this.adapter.close();
        }
        this.notify();
        return;
      }

      if (event.type === "Cancelled") {
        this.stopStallMonitor();
        this.notifyManifestAck();
        this.status = "cancelled";
        if (this.adapter) {
          this.adapter.close();
        }
        this.notify();
        return;
      }

      if (event.type === "CheckpointAck") {
        if (event.sequence_number === 0) {
          this.notifyManifestAck();
        } else {
          const ackedBytes = this.pendingAckBytes.get(event.sequence_number);
          if (ackedBytes !== undefined) {
            this.pendingAckBytes.delete(event.sequence_number);
            this.updateMetrics(ackedBytes);
          }
        }
        return;
      }

      this.wireEventQueue = this.wireEventQueue
        .then(() => this.handleWireEvent(event))
        .catch((err) => {
          console.error("[halo] Wire event processing error:", err);
          this.fail(err);
        });
    });
  }

  private async handleWireEvent(event: ReceiverEvent): Promise<void> {
    if (event.type === "ManifestReceived") {
      this.expectedManifest = event.manifest;
      this.currentFileIndex = 0;
      this.currentFileBytesReceived = 0;
      const total = event.manifest.files.reduce((a, b) => a + b.size, 0);
      this.metrics.totalBytes = total;
      this.notify();

      await this.openSinkForCurrentFile();

      // Acknowledge sequence 0 (Manifest) so sender knows receiver is ready for chunks
      if (this.adapter) {
        await this.adapter.sendCheckpointAck(0);
      }
    } else if (event.type === "ChunkReceived") {
      if (event.sequence_number !== this.expectedReceiveSeq) {
        throw new Error(
          `Missing or out-of-order chunk: expected sequence ${this.expectedReceiveSeq}, got ${event.sequence_number}`
        );
      }
      this.expectedReceiveSeq++;

      if (!this.currentSink && this.sinkOpeningPromise) {
        await this.sinkOpeningPromise;
      }

      if (this.currentSink) {
        await this.currentSink.write(event.data);
        this.currentFileBytesReceived += event.data.byteLength;
        this.updateMetrics(event.data.byteLength);

        if (this.adapter) {
          await this.adapter.sendCheckpointAck(event.sequence_number);
        }

        const currentTargetFile = this.expectedManifest?.files[this.currentFileIndex];
        if (currentTargetFile && this.currentFileBytesReceived >= currentTargetFile.size) {
          this.completedResult = await this.currentSink.finalize(currentTargetFile.blake3_hash);
          this.currentFileIndex++;
          this.currentFileBytesReceived = 0;

          if (this.expectedManifest && this.currentFileIndex < this.expectedManifest.files.length) {
            await this.openSinkForCurrentFile();
            if (this.adapter) {
              await this.adapter.sendCheckpointAck(0);
            }
          } else {
            if (this.adapter) {
              await this.adapter.sendTransferComplete();
              this.adapter.close();
            }
            this.status = "completed";
            this.notify();
          }
        }
      }
    } else if (event.type === "CheckpointAck") {
      if (event.sequence_number === 0) {
        this.notifyManifestAck();
      }
    } else if (event.type === "TransferComplete") {
      this.notifyManifestAck();
      this.status = "completed";
      if (this.adapter) {
        this.adapter.close();
      }
      this.notify();
    } else if (event.type === "Cancelled") {
      this.notifyManifestAck();
      this.status = "cancelled";
      if (this.adapter) {
        this.adapter.close();
      }
      this.notify();
    }
  }

  public async confirmSAS(): Promise<void> {
    if (!this.adapter) return;

    this.adapter.confirmSAS();
    this.status = "streaming";
    this.streamStartTime = Date.now();
    this.lastMetricTime = this.streamStartTime;
    this.startStallMonitor();
    this.notify();

    if (this.role === "sender") {
      this.runSenderPipeline().catch((err) => this.fail(err));
    }
  }

  public async rejectSAS(): Promise<void> {
    await this.cancel();
  }

  private async runSenderPipeline(): Promise<void> {
    if (!this.adapter) return;

    await this.adapter.waitForDataChannel();

    // 1. Prepare manifest using incremental BLAKE3 streaming
    const manifestFiles = [];
    for (const staged of this.stagedFiles) {
      const blake3Hash = await computeFileBlake3(staged.file);
      manifestFiles.push({
        name: staged.name,
        relative_path: staged.relativePath || staged.name,
        size: staged.size,
        blake3_hash: blake3Hash,
      });
    }

    const manifest: SessionManifest = { files: manifestFiles };
    await this.adapter.sendManifest(manifest);

    // Wait for receiver to acknowledge Manifest (indicating file sink is opened/picked and ready)
    await this.waitForManifestAck();

    // 2. Stream 64 KiB chunks with native backpressure
    for (const staged of this.stagedFiles) {
      let offset = 0;

      while (offset < staged.file.size) {
        if (this.status !== "streaming") break;

        const end = Math.min(offset + CHUNK_SIZE, staged.file.size);
        const chunk = await readFileSlice(staged.file, offset, end);
        const seq = this.nextSendSeq++;
        this.pendingAckBytes.set(seq, chunk.byteLength);
        await this.adapter.sendChunk(chunk);

        chunk.fill(0); // Zeroize plaintext chunk buffer immediately after dispatch
        offset = end;
      }
    }
  }

  private updateMetrics(addedBytes: number): void {
    this.metrics.bytesTransferred += addedBytes;
    this.lastProgressTime = Date.now();
    this.metrics.isStalled = false;

    const now = Date.now();
    const elapsedSeconds = (now - this.streamStartTime) / 1000;
    const windowElapsed = (now - this.lastMetricTime) / 1000;

    if (windowElapsed >= 0.2 || this.metrics.bytesTransferred >= this.metrics.totalBytes) {
      const windowBytes = this.metrics.bytesTransferred - this.lastTransferredBytes;
      const speedMBs = windowElapsed > 0 ? windowBytes / (1024 * 1024) / windowElapsed : 0;
      this.metrics.speedMBs = Math.max(0, Number(speedMBs.toFixed(2)));

      const remainingBytes = Math.max(0, this.metrics.totalBytes - this.metrics.bytesTransferred);
      const avgSpeed = elapsedSeconds > 0 ? this.metrics.bytesTransferred / elapsedSeconds : 0;
      this.metrics.timeRemainingSec = avgSpeed > 0 ? Math.ceil(remainingBytes / avgSpeed) : 0;

      this.lastMetricTime = now;
      this.lastTransferredBytes = this.metrics.bytesTransferred;
    }

    this.metrics.percentage =
      this.metrics.totalBytes > 0
        ? Math.min(100, Math.floor((this.metrics.bytesTransferred / this.metrics.totalBytes) * 100))
        : 0;

    this.notify();
  }

  public async cancel(): Promise<void> {
    this.stopStallMonitor();
    this.status = "cancelled";
    this.notifyManifestAck();
    if (this.currentSink) {
      await this.currentSink.abort(new Error("Transfer cancelled"));
      this.currentSink = null;
    }
    if (this.adapter) {
      await this.adapter.cancel();
      this.adapter = null;
    }
    if (this.signaling) {
      this.signaling.close();
      this.signaling = null;
    }
    this.notify();
  }

  private fail(err: Error): void {
    console.error("Transfer error:", err);
    this.stopStallMonitor();
    this.error = err.message || "An error occurred during transfer";
    this.status = "failed";
    if (this.config.onError) {
      this.config.onError(err);
    }
    this.cancel().catch(() => {});
    this.notify();
  }
}

/**
 * React hook wrapping HaloTransferCoordinator for Next.js App Router presentation.
 */
export function useHaloTransfer(config: HaloTransferConfig = {}) {
  const coordinatorRef = useRef<HaloTransferCoordinator | null>(null);
  const [, setTick] = useState(0);

  if (!coordinatorRef.current) {
    coordinatorRef.current = new HaloTransferCoordinator(config);
  }

  const coordinator = coordinatorRef.current;

  useEffect(() => {
    const unsubscribe = coordinator.subscribe(() => {
      setTick((t) => t + 1);
    });
    return () => unsubscribe();
  }, [coordinator]);

  return {
    status: coordinator.status,
    role: coordinator.role,
    stagedFiles: coordinator.stagedFiles,
    totalBatchSize: coordinator.totalBatchSize,
    shareableUrl: coordinator.shareableUrl,
    sas: coordinator.sas,
    metrics: coordinator.metrics,
    error: coordinator.error,
    completedResult: coordinator.completedResult,
    stageFiles: useCallback((files: File[]) => coordinator.stageFiles(files), [coordinator]),
    removeStagedFile: useCallback((index: number) => coordinator.removeStagedFile(index), [coordinator]),
    startTransfer: useCallback((baseUrl?: string) => coordinator.startTransfer(baseUrl), [coordinator]),
    initReceiver: useCallback((creds?: RoomCredentials) => coordinator.initReceiver(creds), [coordinator]),
    confirmSAS: useCallback(() => coordinator.confirmSAS(), [coordinator]),
    rejectSAS: useCallback(() => coordinator.rejectSAS(), [coordinator]),
    cancel: useCallback(() => coordinator.cancel(), [coordinator]),
  };
}
