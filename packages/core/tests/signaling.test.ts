import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SignalingClient, type SignalingEnvelope } from '../src/signaling.js';
import type { HandshakeOffer } from '../src/types.js';

// Mock WebSocket implementation for unit testing Seam 1
class MockWebSocket {
  static instances: MockWebSocket[] = [];
  url: string;
  readyState: number = 0; // CONNECTING
  sentData: string[] = [];
  onopen: ((event: any) => void) | null = null;
  onmessage: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  onclose: ((event: any) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  simulateOpen() {
    this.readyState = 1; // OPEN
    if (this.onopen) {
      this.onopen({ type: 'open' });
    }
  }

  simulateMessage(data: string) {
    if (this.onmessage) {
      this.onmessage({ data });
    }
  }

  simulateError(error: any) {
    if (this.onerror) {
      this.onerror(error);
    }
  }

  simulateClose(code = 1000, reason = 'Normal Closure') {
    this.readyState = 3; // CLOSED
    if (this.onclose) {
      this.onclose({ code, reason, wasClean: true });
    }
  }

  send(data: string) {
    if (this.readyState !== 1) {
      throw new Error('WebSocket is not open');
    }
    this.sentData.push(data);
  }

  close() {
    this.simulateClose();
  }
}

describe('Seam 1: SignalingClient', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
  });

  it('connects to relay with encoded room parameter and resolves on open', async () => {
    const client = new SignalingClient({
      url: 'ws://localhost:8080/ws',
      sessionId: 'session-123-abc',
      WebSocketClass: MockWebSocket as any,
    });

    const connectPromise = client.connect();
    expect(MockWebSocket.instances).toHaveLength(1);
    const ws = MockWebSocket.instances[0];
    expect(ws.url).toBe('ws://localhost:8080/ws?room=session-123-abc');
    expect(client.isConnected).toBe(false);

    ws.simulateOpen();
    await connectPromise;
    expect(client.isConnected).toBe(true);
  });

  it('rejects connect promise if connection fails during handshake', async () => {
    const client = new SignalingClient({
      url: 'ws://localhost:8080/ws',
      sessionId: 'session-fail',
      WebSocketClass: MockWebSocket as any,
    });

    const connectPromise = client.connect();
    const ws = MockWebSocket.instances[0];
    ws.simulateError(new Error('Connection refused'));

    await expect(connectPromise).rejects.toThrow();
    expect(client.isConnected).toBe(false);
  });

  it('serializes and sends JSON envelopes over WebSocket', async () => {
    const client = new SignalingClient({
      url: 'ws://localhost:8080/ws',
      sessionId: 'session-456',
      WebSocketClass: MockWebSocket as any,
    });

    const connectPromise = client.connect();
    const ws = MockWebSocket.instances[0];
    ws.simulateOpen();
    await connectPromise;

    const offer: HandshakeOffer = {
      session_id: 'session-456',
      sender_kem_pk: 'kem-pk-hex',
      sender_dsa_pk: 'dsa-pk-hex',
      sdp: 'v=0\r\n',
      signature: 'sig-hex',
    };

    client.send({ type: 'offer', payload: offer });

    expect(ws.sentData).toHaveLength(1);
    const sentObj = JSON.parse(ws.sentData[0]);
    expect(sentObj).toEqual({ type: 'offer', payload: offer });
  });

  it('throws when sending on disconnected client', () => {
    const client = new SignalingClient({
      url: 'ws://localhost:8080/ws',
      sessionId: 'session-unconnected',
      WebSocketClass: MockWebSocket as any,
    });

    expect(() => {
      client.send({ type: 'bye' });
    }).toThrow('SignalingClient is not connected');
  });

  it('dispatches incoming envelopes to registered listeners', async () => {
    const client = new SignalingClient({
      url: 'ws://localhost:8080/ws',
      sessionId: 'session-listen',
      WebSocketClass: MockWebSocket as any,
    });

    const connectPromise = client.connect();
    const ws = MockWebSocket.instances[0];
    ws.simulateOpen();
    await connectPromise;

    const received: SignalingEnvelope[] = [];
    const unsubscribe = client.onEnvelope((env) => {
      received.push(env);
    });

    const envelope: SignalingEnvelope = {
      type: 'candidate',
      payload: { candidate: 'candidate:1 1 UDP ...', sdpMid: '0', sdpMLineIndex: 0 },
    };

    ws.simulateMessage(JSON.stringify(envelope));
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual(envelope);

    unsubscribe();
    ws.simulateMessage(JSON.stringify({ type: 'bye' }));
    expect(received).toHaveLength(1);
  });

  it('closes WebSocket cleanly and updates isConnected', async () => {
    const client = new SignalingClient({
      url: 'ws://localhost:8080/ws',
      sessionId: 'session-close',
      WebSocketClass: MockWebSocket as any,
    });

    const connectPromise = client.connect();
    const ws = MockWebSocket.instances[0];
    ws.simulateOpen();
    await connectPromise;

    expect(client.isConnected).toBe(true);
    client.close();
    expect(client.isConnected).toBe(false);
  });
});
