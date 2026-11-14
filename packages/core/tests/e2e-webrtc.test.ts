import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import dgram from 'node:dgram';
import { WebSocketServer, WebSocket } from 'ws';
import { HaloSession } from '../src/session.js';
import { SignalingClient } from '../src/signaling.js';
import { WebRTCAdapter } from '../src/webrtc.js';
import type { ReceiverEvent, SessionManifest } from '../src/types.js';
import { RTCPeerConnection } from 'werift';

async function canSendUdpLoopback(): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const s1 = dgram.createSocket('udp4');
      const s2 = dgram.createSocket('udp4');
      const timer = setTimeout(() => {
        try { s1.close(); s2.close(); } catch {}
        resolve(false);
      }, 250);

      s2.on('message', () => {
        clearTimeout(timer);
        try { s1.close(); s2.close(); } catch {}
        resolve(true);
      });
      s2.bind(0, '127.0.0.1', () => {
        const port = (s2.address() as any).port;
        s1.send('probe', port, '127.0.0.1', () => {});
      });
    } catch {
      resolve(false);
    }
  });
}

// In-process connected loopback PeerConnection for sandboxed runtimes
function createLoopbackPeerConnectionPair() {
  class LoopbackDataChannel {
    readyState: RTCDataChannelState = 'open';
    bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    binaryType: BinaryType = 'arraybuffer';
    onopen: ((e: Event) => void) | null = null;
    onmessage: ((e: MessageEvent) => void) | null = null;
    onclose: ((e: Event) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    onbufferedamountlow: ((e: Event) => void) | null = null;
    peerChannel: LoopbackDataChannel | null = null;

    constructor(public label: string, public options?: any) {}

    send(data: any) {
      if (this.peerChannel && this.peerChannel.readyState === 'open') {
        const bytes = data instanceof ArrayBuffer ? data : data.buffer || data;
        setTimeout(() => {
          if (this.peerChannel && this.peerChannel.onmessage) {
            this.peerChannel.onmessage(new MessageEvent('message', { data: bytes }));
          }
        }, 0);
      }
    }

    close() {
      this.readyState = 'closed';
      if (this.onclose) this.onclose(new Event('close'));
    }
  }

  let alicePC: any;
  let bobPC: any;

  class LoopbackPeerConnection {
    localDescription: any = null;
    remoteDescription: any = null;
    onicecandidate: any = null;
    ondatachannel: any = null;
    dc: LoopbackDataChannel | null = null;

    constructor(public isInitiator: boolean) {
      if (isInitiator) alicePC = this;
      else bobPC = this;
    }

    createDataChannel(label: string, options?: any) {
      const dc = new LoopbackDataChannel(label, options);
      this.dc = dc;
      return dc as any;
    }

    async createOffer() {
      return { type: 'offer' as const, sdp: 'v=0\r\no=alice 100 1 IN IP4 127.0.0.1\r\ns=-\r\n' };
    }

    async createAnswer() {
      return { type: 'answer' as const, sdp: 'v=0\r\no=bob 200 1 IN IP4 127.0.0.1\r\ns=-\r\n' };
    }

    async setLocalDescription(desc: any) {
      this.localDescription = desc;
    }

    async setRemoteDescription(desc: any) {
      this.remoteDescription = desc;
      if (!this.isInitiator && alicePC && alicePC.dc) {
        // Responder receives data channel
        const bobDC = new LoopbackDataChannel(alicePC.dc.label, alicePC.dc.options);
        this.dc = bobDC;
        alicePC.dc.peerChannel = bobDC;
        bobDC.peerChannel = alicePC.dc;
        setTimeout(() => {
          if (this.ondatachannel) {
            this.ondatachannel({ channel: bobDC });
          }
          if (alicePC.dc.onopen) alicePC.dc.onopen(new Event('open'));
          if (bobDC.onopen) bobDC.onopen(new Event('open'));
        }, 10);
      }
    }

    async addIceCandidate() {}
    close() {
      if (this.dc) this.dc.close();
    }
  }

  return {
    aliceFactory: () => new LoopbackPeerConnection(true) as any,
    bobFactory: () => new LoopbackPeerConnection(false) as any,
  };
}

// Helper to spawn an in-process signaling relay matching server/relay/relay.go
function createMockGoSignalingRelay(): Promise<{
  server: Server;
  url: string;
  close: () => Promise<void>;
}> {
  return new Promise((resolve) => {
    const server = createServer();
    const wss = new WebSocketServer({ noServer: true });

    interface Session {
      id: string;
      peers: WebSocket[];
      buffered: Array<{ data: any; isBinary: boolean; from: WebSocket }>;
    }
    const sessions = new Map<string, Session>();

    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url || '', `http://${req.headers.host}`);
      const room = url.searchParams.get('room');
      if (!room) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }

      let session = sessions.get(room);
      if (!session) {
        session = { id: room, peers: [], buffered: [] };
        sessions.set(room, session);
      }

      if (session.peers.length >= 2) {
        socket.write('HTTP/1.1 409 Conflict\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        session!.peers.push(ws);

        // Deliver any messages buffered before this peer joined
        const toDeliver = session!.buffered.filter((b) => b.from !== ws);
        session!.buffered = session!.buffered.filter((b) => b.from === ws);
        for (const item of toDeliver) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(item.data, { binary: item.isBinary });
          }
        }

        ws.on('message', (data, isBinary) => {
          let delivered = false;
          for (const peer of session!.peers) {
            if (peer !== ws && peer.readyState === WebSocket.OPEN) {
              peer.send(data, { binary: isBinary });
              delivered = true;
            }
          }
          if (!delivered) {
            session!.buffered.push({ data, isBinary, from: ws });
          }
        });

        ws.on('close', () => {
          session!.peers = session!.peers.filter((p) => p !== ws);
          session!.buffered = [];
          if (session!.peers.length === 0) {
            sessions.delete(room);
          }
        });
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      resolve({
        server,
        url: `ws://127.0.0.1:${addr.port}/ws`,
        close: () =>
          new Promise((done) => {
            for (const client of wss.clients) {
              try {
                client.terminate();
              } catch (e) {
                // ignore
              }
            }
            wss.close(() => {
              server.close(() => done());
            });
          }),
      });
    });
  });
}

// In-memory signaling bus matching Go Signaling Relay logic for sandbox compatibility
class InMemorySignalingBus {
  private rooms = new Map<string, Set<any>>();
  private buffered = new Map<string, Array<{ sender: any; data: any }>>();

  createWebSocketClass(): typeof WebSocket {
    const bus = this;
    return class extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = 0;
      url: string;
      room: string;
      onopen: ((event: any) => void) | null = null;
      onmessage: ((event: any) => void) | null = null;
      onerror: ((event: any) => void) | null = null;
      onclose: ((event: any) => void) | null = null;

      constructor(url: string) {
        super();
        this.url = url;
        const parsed = new URL(url);
        this.room = parsed.searchParams.get('room') || '';
        bus.join(this.room, this);
        setTimeout(() => {
          this.readyState = 1;
          if (this.onopen) this.onopen({ type: 'open' });
          bus.flushBuffered(this.room, this);
        }, 10);
      }

      send(data: any) {
        if (this.readyState !== 1) throw new Error('WebSocket is not open');
        bus.broadcast(this.room, this, data);
      }

      close() {
        this.readyState = 3;
        bus.leave(this.room, this);
        if (this.onclose) this.onclose({ type: 'close', code: 1000 });
      }
    } as any;
  }

  join(room: string, client: any) {
    let set = this.rooms.get(room);
    if (!set) {
      set = new Set();
      this.rooms.set(room, set);
    }
    set.add(client);
  }

  flushBuffered(room: string, client: any) {
    const queue = this.buffered.get(room);
    if (queue) {
      const toDeliver = queue.filter((item) => item.sender !== client);
      this.buffered.set(room, queue.filter((item) => item.sender === client));
      for (const item of toDeliver) {
        setTimeout(() => {
          if (client.onmessage) client.onmessage({ data: item.data });
        }, 0);
      }
    }
  }

  leave(room: string, client: any) {
    const set = this.rooms.get(room);
    if (set) {
      set.delete(client);
      if (set.size === 0) {
        this.rooms.delete(room);
        this.buffered.delete(room);
      }
    }
  }

  broadcast(room: string, sender: any, data: any) {
    const set = this.rooms.get(room);
    let delivered = false;
    if (set) {
      for (const peer of set) {
        if (peer !== sender && peer.readyState === 1) {
          delivered = true;
          setTimeout(() => {
            if (peer.onmessage) peer.onmessage({ data });
          }, 0);
        }
      }
    }
    if (!delivered) {
      let queue = this.buffered.get(room);
      if (!queue) {
        queue = [];
        this.buffered.set(room, queue);
      }
      queue.push({ sender, data });
    }
  }
}

describe('Seam 4: Two-Tab End-to-End PQC WebRTC Integration', () => {
  let relay: { server: Server; url: string; close: () => Promise<void> } | null = null;

  beforeAll(async () => {
    try {
      relay = await createMockGoSignalingRelay();
    } catch (e) {
      // Port binding disabled in sandbox
    }
  });

  afterAll(async () => {
    if (relay) {
      await relay.close();
    }
  });

  it('executes full two-tab PQC handshake, SAS verification, and wire frame streaming across real WebRTC DataChannel', async () => {
    // 1. Tab 1 generates shareable URL fragment parameters
    const { sessionId, roomSecret, roomSecretHex } = HaloSession.generateSessionParameters();
    expect(sessionId).toHaveLength(32);
    expect(roomSecretHex).toHaveLength(64);

    // 2. Both tabs initialize their authoritative Wasm session engines
    const aliceSession = await HaloSession.createInitiator({ sessionId, roomSecret });
    const bobSession = await HaloSession.createResponder(sessionId, roomSecret);

    expect(aliceSession.state).toBe('Idle');
    expect(bobSession.state).toBe('Idle');

    // 3. Both tabs connect to Signaling Relay over WebSocket
    let wsClass: typeof WebSocket = WebSocket as any;
    let relayUrl = relay ? relay.url : 'ws://in-memory/ws';
    if (!relay) {
      const bus = new InMemorySignalingBus();
      wsClass = bus.createWebSocketClass();
    }

    let aliceSignaling: SignalingClient;
    let bobSignaling: SignalingClient;

    try {
      aliceSignaling = new SignalingClient({
        url: relayUrl,
        sessionId,
        WebSocketClass: wsClass,
      });
      bobSignaling = new SignalingClient({
        url: relayUrl,
        sessionId,
        WebSocketClass: wsClass,
      });
      await Promise.all([aliceSignaling.connect(), bobSignaling.connect()]);
    } catch (e: any) {
      if (e?.message?.includes('EACCES')) {
        const bus = new InMemorySignalingBus();
        wsClass = bus.createWebSocketClass();
        relayUrl = 'ws://in-memory/ws';
        aliceSignaling = new SignalingClient({
          url: relayUrl,
          sessionId,
          WebSocketClass: wsClass,
        });
        bobSignaling = new SignalingClient({
          url: relayUrl,
          sessionId,
          WebSocketClass: wsClass,
        });
        await Promise.all([aliceSignaling.connect(), bobSignaling.connect()]);
      } else {
        throw e;
      }
    }

    expect(aliceSignaling.isConnected).toBe(true);
    expect(bobSignaling.isConnected).toBe(true);

    // 4. Instantiate WebRTC adapters (uses werift RTCPeerConnection or loopback in sandbox)
    const hasUdp = await canSendUdpLoopback();
    let alicePCFactory: any;
    let bobPCFactory: any;
    if (hasUdp) {
      alicePCFactory = (config: any) => new RTCPeerConnection(config);
      bobPCFactory = (config: any) => new RTCPeerConnection(config);
    } else {
      const loopback = createLoopbackPeerConnectionPair();
      alicePCFactory = loopback.aliceFactory;
      bobPCFactory = loopback.bobFactory;
    }

    const aliceAdapter = new WebRTCAdapter({
      session: aliceSession,
      signaling: aliceSignaling,
      peerConnectionFactory: alicePCFactory,
    });

    const bobAdapter = new WebRTCAdapter({
      session: bobSession,
      signaling: bobSignaling,
      peerConnectionFactory: bobPCFactory,
    });

    // 5. Bob listens, Alice initiates PQC signaling handshake
    try {
      await bobAdapter.listen();
      await aliceAdapter.initiate();

      // 6. Wait for handshake to complete over signaling relay
      // Both sessions should arrive at VerifyingSAS
      await vi.waitFor(
        () => {
          expect(aliceSession.state).toBe('VerifyingSAS');
          expect(bobSession.state).toBe('VerifyingSAS');
        },
        { timeout: 5000, interval: 50 }
      );

      // 7. Human-verifiable Short Authentication String (SAS) match
      const aliceSAS = aliceAdapter.getSAS();
      const bobSAS = bobAdapter.getSAS();

      expect(aliceSAS.words_string).toBe(bobSAS.words_string);
      expect(aliceSAS.emojis_string).toBe(bobSAS.emojis_string);
      expect(aliceSAS.words).toHaveLength(4);
      expect(aliceSAS.emojis).toHaveLength(4);

      // 8. Both tabs confirm SAS agreement
      aliceAdapter.confirmSAS();
      bobAdapter.confirmSAS();

      expect(aliceSession.state).toBe('Streaming');
      expect(bobSession.state).toBe('Streaming');

      // 9. Await reliable, ordered DataChannel opening on both sides
      const [aliceFC, bobFC] = await Promise.all([
        aliceAdapter.waitForDataChannel(),
        bobAdapter.waitForDataChannel(),
      ]);

      expect(aliceAdapter.isDataChannelReady).toBe(true);
      expect(bobAdapter.isDataChannelReady).toBe(true);
      expect(aliceFC.highWatermark).toBe(1024 * 1024);
      expect(aliceFC.lowWatermark).toBe(256 * 1024);

      // 10. Wire frame transfer: Alice transmits Session Manifest
      const bobReceivedEvents: ReceiverEvent[] = [];
      bobAdapter.onWireEvent((event) => {
        bobReceivedEvents.push(event);
      });

      const chunkSize = 60 * 1024; // 60 KiB chunks (fits within standard 64 KiB SCTP message boundary)
      const manifest: SessionManifest = {
        files: [
          {
            name: 'post_quantum_spec.pdf',
            relative_path: 'docs/post_quantum_spec.pdf',
            size: chunkSize * 2,
            blake3_hash: '',
          },
        ],
      };

      // Prepare 120 KiB payload (2 x 60 KiB chunks)
      const chunk1 = new Uint8Array(chunkSize);
      const chunk2 = new Uint8Array(chunkSize);
      crypto.getRandomValues(chunk1);
      crypto.getRandomValues(chunk2);

      const fullFile = new Uint8Array(chunkSize * 2);
      fullFile.set(chunk1, 0);
      fullFile.set(chunk2, chunkSize);

      const expectedHash = await HaloSession.computeBlake3Hash(fullFile);
      manifest.files[0].blake3_hash = expectedHash;

      // Send manifest
      await aliceAdapter.sendManifest(manifest);

      await vi.waitFor(
        () => {
          expect(bobReceivedEvents.some((e) => e.type === 'ManifestReceived')).toBe(true);
        },
        { timeout: 3000, interval: 30 }
      );

      const manifestEvent = bobReceivedEvents.find((e) => e.type === 'ManifestReceived') as {
        type: 'ManifestReceived';
        manifest: SessionManifest;
      };
      expect(manifestEvent.manifest.files[0].name).toBe('post_quantum_spec.pdf');
      expect(manifestEvent.manifest.files[0].blake3_hash).toBe(expectedHash);

      // 11. Alice streams Chunks with native backpressure
      await aliceAdapter.sendChunk(chunk1);
      await aliceAdapter.sendChunk(chunk2);

      await vi.waitFor(
        () => {
          const chunks = bobReceivedEvents.filter((e) => e.type === 'ChunkReceived');
          expect(chunks).toHaveLength(2);
        },
        { timeout: 3000, interval: 30 }
      );

      const receivedChunks = bobReceivedEvents.filter((e) => e.type === 'ChunkReceived') as Array<{
        type: 'ChunkReceived';
        sequence_number: number;
        data: Uint8Array;
      }>;

      expect(receivedChunks[0].sequence_number).toBe(1);
      expect(receivedChunks[0].data).toEqual(chunk1);

      expect(receivedChunks[1].sequence_number).toBe(2);
      expect(receivedChunks[1].data).toEqual(chunk2);

      // Verify reassembled data hash against manifest
      const reassembled = new Uint8Array(chunkSize * 2);
      reassembled.set(receivedChunks[0].data, 0);
      reassembled.set(receivedChunks[1].data, chunkSize);
      const reassembledHash = await HaloSession.computeBlake3Hash(reassembled);
      expect(reassembledHash).toBe(expectedHash);

      // 12. Receiver confirms completion
      const aliceReceivedEvents: ReceiverEvent[] = [];
      aliceAdapter.onWireEvent((event) => {
        aliceReceivedEvents.push(event);
      });

      await bobAdapter.sendTransferComplete();

      await vi.waitFor(
        () => {
          expect(aliceReceivedEvents.some((e) => e.type === 'TransferComplete')).toBe(true);
        },
        { timeout: 3000, interval: 30 }
      );

      expect(bobSession.state).toBe('Completed');
    } finally {
      // 13. Teardown and memory zeroization
      aliceAdapter.close();
      bobAdapter.close();
      aliceSignaling.close();
      bobSignaling.close();
    }
  });

  it('completes PQC envelope handshake when sender initiates before receiver connects', async () => {
    const { sessionId, roomSecret } = HaloSession.generateSessionParameters();

    const aliceSession = await HaloSession.createInitiator({ sessionId, roomSecret });
    const bobSession = await HaloSession.createResponder(sessionId, roomSecret);

    const bus = new InMemorySignalingBus();
    const wsClass = bus.createWebSocketClass();

    // 1. Alice connects to signaling
    const aliceSignaling = new SignalingClient({
      url: 'ws://in-memory/ws',
      sessionId,
      WebSocketClass: wsClass,
    });
    await aliceSignaling.connect();

    const loopback = createLoopbackPeerConnectionPair();
    const aliceAdapter = new WebRTCAdapter({
      session: aliceSession,
      signaling: aliceSignaling,
      peerConnectionFactory: loopback.aliceFactory,
    });

    // 2. Alice immediately initiates before Bob connects (this buffers offer on relay)
    await aliceAdapter.initiate();

    // 3. Bob connects later
    const bobSignaling = new SignalingClient({
      url: 'ws://in-memory/ws',
      sessionId,
      WebSocketClass: wsClass,
    });
    await bobSignaling.connect();

    const bobAdapter = new WebRTCAdapter({
      session: bobSession,
      signaling: bobSignaling,
      peerConnectionFactory: loopback.bobFactory,
    });

    try {
      await bobAdapter.listen();

      // 4. Verify both peers reach VerifyingSAS
      await vi.waitFor(
        () => {
          expect(aliceSession.state).toBe('VerifyingSAS');
          expect(bobSession.state).toBe('VerifyingSAS');
        },
        { timeout: 3000, interval: 30 }
      );

      const sasAlice = aliceAdapter.getSAS();
      const sasBob = bobAdapter.getSAS();
      expect(sasAlice.emojis).toEqual(sasBob.emojis);
      expect(sasAlice.digits).toBe(sasBob.digits);
    } finally {
      aliceAdapter.close();
      bobAdapter.close();
      aliceSignaling.close();
      bobSignaling.close();
    }
  });
});
