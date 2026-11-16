"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SignalingClient = void 0;
/**
 * Client WebSocket transport communicating with the untrusted Go Signaling Relay
 * using JSON envelopes over `/ws?room=<sessionId>`.
 */
class SignalingClient {
    url;
    sessionId;
    wsClass;
    ws = null;
    envelopeListeners = new Set();
    bufferedEnvelopes = [];
    errorListeners = new Set();
    closeListeners = new Set();
    constructor(options) {
        this.url = options.url;
        this.sessionId = options.sessionId;
        this.wsClass =
            options.WebSocketClass ||
                (typeof WebSocket !== 'undefined'
                    ? WebSocket
                    : globalThis.WebSocket);
        if (!this.wsClass) {
            throw new Error('WebSocket implementation is not available in the current environment.');
        }
    }
    get isConnected() {
        return this.ws !== null && this.ws.readyState === 1; // 1 = OPEN
    }
    /**
     * Connects to the Go Signaling Relay at `/ws?room=<sessionId>`.
     */
    connect() {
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
                socket.onerror = (err) => {
                    for (const listener of this.errorListeners) {
                        try {
                            listener(err);
                        }
                        catch (e) {
                            console.error('Error in SignalingClient error listener:', e);
                        }
                    }
                    if (!opened) {
                        const errorMsg = err?.message ||
                            err?.error?.message ||
                            (err instanceof Error ? err.message : JSON.stringify(err) || String(err));
                        reject(new Error(`Signaling WebSocket connection failed: ${errorMsg}`));
                    }
                };
                socket.onclose = (event) => {
                    for (const listener of this.closeListeners) {
                        try {
                            listener(event);
                        }
                        catch (e) {
                            console.error('Error in SignalingClient close listener:', e);
                        }
                    }
                    if (!opened) {
                        reject(new Error(`Signaling WebSocket closed before open (code ${event.code}: ${event.reason})`));
                    }
                };
                socket.onmessage = (event) => {
                    try {
                        const dataStr = typeof event.data === 'string'
                            ? event.data
                            : new TextDecoder().decode(event.data);
                        const envelope = JSON.parse(dataStr);
                        if (this.envelopeListeners.size === 0) {
                            this.bufferedEnvelopes.push(envelope);
                        }
                        else {
                            for (const listener of this.envelopeListeners) {
                                try {
                                    listener(envelope);
                                }
                                catch (e) {
                                    console.error('Error in SignalingClient envelope listener:', e);
                                }
                            }
                        }
                    }
                    catch (err) {
                        console.error('Failed to parse incoming signaling envelope JSON:', err);
                    }
                };
            }
            catch (err) {
                reject(err);
            }
        });
    }
    /**
     * Transmits a JSON-encoded signaling envelope to the peer via the relay.
     */
    send(envelope) {
        if (!this.isConnected || !this.ws) {
            throw new Error('SignalingClient is not connected. Call connect() first.');
        }
        this.ws.send(JSON.stringify(envelope));
    }
    /**
     * Registers a listener for incoming peer signaling envelopes.
     */
    onEnvelope(listener) {
        this.envelopeListeners.add(listener);
        // Flush any envelopes buffered prior to listener registration
        if (this.bufferedEnvelopes.length > 0) {
            const pending = [...this.bufferedEnvelopes];
            this.bufferedEnvelopes = [];
            for (const env of pending) {
                try {
                    listener(env);
                }
                catch (e) {
                    console.error('Error in SignalingClient buffered envelope dispatch:', e);
                }
            }
        }
        return () => this.envelopeListeners.delete(listener);
    }
    /**
     * Registers a listener for signaling connection errors.
     */
    onError(listener) {
        this.errorListeners.add(listener);
        return () => this.errorListeners.delete(listener);
    }
    /**
     * Registers a listener for signaling connection closure.
     */
    onClose(listener) {
        this.closeListeners.add(listener);
        return () => this.closeListeners.delete(listener);
    }
    /**
     * Gracefully closes the signaling WebSocket connection.
     */
    close() {
        if (this.ws) {
            try {
                this.ws.close();
            }
            catch (e) {
                // ignore
            }
            this.ws = null;
        }
    }
}
exports.SignalingClient = SignalingClient;
//# sourceMappingURL=signaling.js.map