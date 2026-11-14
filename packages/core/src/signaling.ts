import type { HandshakeAnswer, HandshakeOffer } from './types.js';

export type SignalingEnvelope =
  | { type: 'offer'; payload: HandshakeOffer }
  | { type: 'answer'; payload: HandshakeAnswer }
  | { type: 'candidate'; payload: RTCIceCandidateInit }
  | { type: 'bye' };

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
export class SignalingClient {
  private readonly url: string;
  private readonly sessionId: string;
  private readonly wsClass: typeof WebSocket;
  private ws: WebSocket | null = null;
  private envelopeListeners: Set<EnvelopeListener> = new Set();
  private bufferedEnvelopes: SignalingEnvelope[] = [];
  private errorListeners: Set<ErrorListener> = new Set();
  private closeListeners: Set<CloseListener> = new Set();

  constructor(options: SignalingClientOptions) {
    this.url = options.url;
    this.sessionId = options.sessionId;
    this.wsClass =
      options.WebSocketClass ||
      (typeof WebSocket !== 'undefined'
        ? WebSocket
        : (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket);
    if (!this.wsClass) {
      throw new Error('WebSocket implementation is not available in the current environment.');
    }
  }

  public get isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === 1; // 1 = OPEN
  }

  /**
   * Connects to the Go Signaling Relay at `/ws?room=<sessionId>`.
   */
  public connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws && this.ws.readyState === 1) {
        resolve();
        return;
      }

      const separator = this.url.includes('?') ? '&' : '?';
      const fullUrl = `${this.url}${separator}room=${encodeURIComponent(this.sessionId)}`;

      try {
        const socket = new this.wsClass(fullUrl);
        this.ws = socket;

        let opened = false;

        socket.onopen = () => {
          opened = true;
          resolve();
        };

        socket.onerror = (err: any) => {
          for (const listener of this.errorListeners) {
            try {
              listener(err);
            } catch (e) {
              console.error('Error in SignalingClient error listener:', e);
            }
          }
          if (!opened) {
            const errorMsg =
              err?.message ||
              err?.error?.message ||
              (err instanceof Error ? err.message : JSON.stringify(err) || String(err));
            reject(new Error(`Signaling WebSocket connection failed: ${errorMsg}`));
          }
        };

        socket.onclose = (event: CloseEvent) => {
          for (const listener of this.closeListeners) {
            try {
              listener(event);
            } catch (e) {
              console.error('Error in SignalingClient close listener:', e);
            }
          }
          if (!opened) {
            reject(new Error(`Signaling WebSocket closed before open (code ${event.code}: ${event.reason})`));
          }
        };

        socket.onmessage = (event: MessageEvent) => {
          try {
            const dataStr =
              typeof event.data === 'string'
                ? event.data
                : new TextDecoder().decode(event.data as ArrayBuffer);
            const envelope = JSON.parse(dataStr) as SignalingEnvelope;
            if (this.envelopeListeners.size === 0) {
              this.bufferedEnvelopes.push(envelope);
            } else {
              for (const listener of this.envelopeListeners) {
                try {
                  listener(envelope);
                } catch (e) {
                  console.error('Error in SignalingClient envelope listener:', e);
                }
              }
            }
          } catch (err) {
            console.error('Failed to parse incoming signaling envelope JSON:', err);
          }
        };
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * Transmits a JSON-encoded signaling envelope to the peer via the relay.
   */
  public send(envelope: SignalingEnvelope): void {
    if (!this.isConnected || !this.ws) {
      throw new Error('SignalingClient is not connected. Call connect() first.');
    }
    this.ws.send(JSON.stringify(envelope));
  }

  /**
   * Registers a listener for incoming peer signaling envelopes.
   */
  public onEnvelope(listener: EnvelopeListener): () => void {
    this.envelopeListeners.add(listener);

    // Flush any envelopes buffered prior to listener registration
    if (this.bufferedEnvelopes.length > 0) {
      const pending = [...this.bufferedEnvelopes];
      this.bufferedEnvelopes = [];
      for (const env of pending) {
        try {
          listener(env);
        } catch (e) {
          console.error('Error in SignalingClient buffered envelope dispatch:', e);
        }
      }
    }

    return () => this.envelopeListeners.delete(listener);
  }

  /**
   * Registers a listener for signaling connection errors.
   */
  public onError(listener: ErrorListener): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  /**
   * Registers a listener for signaling connection closure.
   */
  public onClose(listener: CloseListener): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  /**
   * Gracefully closes the signaling WebSocket connection.
   */
  public close(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch (e) {
        // ignore
      }
      this.ws = null;
    }
  }
}
