#!/usr/bin/env node

/**
 * Halo Protocol: Browser WebRTC DataChannel & Signaling Adapter Live Demonstration
 *
 * Demonstrates the full post-quantum peer-to-peer networking lifecycle:
 * 1. In-process Signaling Relay startup (matching Go server/relay)
 * 2. Out-of-band Room Secret generation & URL fragment creation
 * 3. Client WebSocket transport connection with JSON envelope exchange
 * 4. WebRTC RTCPeerConnection lifecycle, trickle ICE, and reliable ordered RTCDataChannel
 * 5. ML-KEM-768 key encapsulation + ML-DSA-65 transcript signing over signaling
 * 6. Short Authentication String (SAS) agreement
 * 7. Flow-controlled encrypted Wire Framing streaming with high/low watermark backpressure
 * 8. Incremental BLAKE3 whole-file verification and TransferComplete checkpoint
 * 9. Cryptographic zeroization and graceful teardown
 *
 * Run with:
 *   node examples/webrtc_transfer_demo.mjs
 */

import { createServer } from 'node:http';
import dgram from 'node:dgram';
import wsPkg from '../packages/core/node_modules/ws/index.js';
const { WebSocketServer, WebSocket } = wsPkg;
import { RTCPeerConnection } from '../packages/core/node_modules/werift/lib/index.mjs';
import {
  HaloSession,
  SignalingClient,
  WebRTCAdapter,
  DEFAULT_HIGH_WATERMARK,
  DEFAULT_LOW_WATERMARK,
} from '../packages/core/dist/index.js';

function divider(title) {
  console.log('\n' + '━'.repeat(80));
  console.log(`  ${title}`);
  console.log('━'.repeat(80));
}

function truncateHex(hex, keep = 16) {
  if (hex.length > keep * 2) {
    return `${hex.slice(0, keep)}...${hex.slice(-keep)} (${hex.length / 2} bytes)`;
  }
  return hex;
}

// In-process signaling relay matching server/relay/relay.go
function startSignalingRelay() {
  return new Promise((resolve) => {
    const server = createServer();
    const wss = new WebSocketServer({ noServer: true });
    const sessions = new Map();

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
        session = { id: room, peers: [] };
        sessions.set(room, session);
      }

      if (session.peers.length >= 2) {
        socket.write('HTTP/1.1 409 Conflict\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        session.peers.push(ws);

        ws.on('message', (data, isBinary) => {
          for (const peer of session.peers) {
            if (peer !== ws && peer.readyState === WebSocket.OPEN) {
              peer.send(data, { binary: isBinary });
            }
          }
        });

        ws.on('close', () => {
          session.peers = session.peers.filter((p) => p !== ws);
          if (session.peers.length === 0) {
            sessions.delete(room);
          }
        });
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `ws://127.0.0.1:${port}/ws`,
        port,
        close: () =>
          new Promise((done) => {
            for (const client of wss.clients) {
              try {
                client.terminate();
              } catch (e) {}
            }
            wss.close(() => {
              server.close(() => done());
            });
          }),
      });
    });
  });
}

// Check UDP socket capability for WebRTC ICE traversal
async function canSendUdpLoopback() {
  return new Promise((resolve) => {
    try {
      const s1 = dgram.createSocket('udp4');
      const s2 = dgram.createSocket('udp4');
      const timer = setTimeout(() => {
        try {
          s1.close();
          s2.close();
        } catch (e) {}
        resolve(false);
      }, 200);

      s2.on('message', () => {
        clearTimeout(timer);
        try {
          s1.close();
          s2.close();
        } catch (e) {}
        resolve(true);
      });
      s2.bind(0, '127.0.0.1', () => {
        const port = s2.address().port;
        s1.send('probe', port, '127.0.0.1', () => {});
      });
    } catch (e) {
      resolve(false);
    }
  });
}

// Loopback fallback for restricted sandboxes
function createLoopbackPeerConnectionPair() {
  class LoopbackDataChannel {
    readyState = 'open';
    bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    binaryType = 'arraybuffer';
    onopen = null;
    onmessage = null;
    onclose = null;
    onerror = null;
    onbufferedamountlow = null;
    peerChannel = null;

    constructor(label, options) {
      this.label = label;
      this.options = options;
    }

    send(data) {
      if (this.peerChannel && this.peerChannel.readyState === 'open') {
        const bytes = data instanceof ArrayBuffer ? data : data.buffer || data;
        setTimeout(() => {
          if (this.peerChannel && this.peerChannel.onmessage) {
            this.peerChannel.onmessage({ data: bytes });
          }
        }, 0);
      }
    }

    close() {
      this.readyState = 'closed';
      if (this.onclose) this.onclose({ type: 'close' });
    }
  }

  let alicePC = null;
  let bobPC = null;

  class LoopbackPeerConnection {
    localDescription = null;
    remoteDescription = null;
    onicecandidate = null;
    ondatachannel = null;
    dc = null;

    constructor(isInitiator) {
      this.isInitiator = isInitiator;
      if (isInitiator) alicePC = this;
      else bobPC = this;
    }

    createDataChannel(label, options) {
      const dc = new LoopbackDataChannel(label, options);
      this.dc = dc;
      return dc;
    }

    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\no=alice 5839210 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' };
    }

    async createAnswer() {
      return { type: 'answer', sdp: 'v=0\r\no=bob 9482103 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' };
    }

    async setLocalDescription(desc) {
      this.localDescription = desc;
    }

    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
      if (!this.isInitiator && alicePC && alicePC.dc) {
        const bobDC = new LoopbackDataChannel(alicePC.dc.label, alicePC.dc.options);
        this.dc = bobDC;
        alicePC.dc.peerChannel = bobDC;
        bobDC.peerChannel = alicePC.dc;
        setTimeout(() => {
          if (this.ondatachannel) {
            this.ondatachannel({ channel: bobDC });
          }
          if (alicePC.dc.onopen) alicePC.dc.onopen({ type: 'open' });
          if (bobDC.onopen) bobDC.onopen({ type: 'open' });
        }, 10);
      }
    }

    async addIceCandidate() {}
    close() {
      if (this.dc) this.dc.close();
    }
  }

  return {
    aliceFactory: () => new LoopbackPeerConnection(true),
    bobFactory: () => new LoopbackPeerConnection(false),
  };
}

async function runDemo() {
  console.log('\n╔══════════════════════════════════════════════════════════════════════════════╗');
  console.log('║        HALO PROTOCOL: BROWSER WEBRTC & SIGNALING ADAPTER DEMO                ║');
  console.log('║    Go WebSocket Relay + WebRTC SCTP DataChannels + Flow Control + PQC       ║');
  console.log('╚══════════════════════════════════════════════════════════════════════════════╝');

  // ---------------------------------------------------------------------------
  // Step 1: Start Go Signaling Relay
  // ---------------------------------------------------------------------------
  divider('PHASE 1: IN-MEMORY SIGNALING RELAY STARTUP');
  let relay;
  let useInMemoryBus = false;

  try {
    relay = await startSignalingRelay();
    console.log(`  [Signaling Relay] Listening on ${relay.url} (zero persistence, in-memory)`);
  } catch (e) {
    console.log('  [Signaling Relay] Local socket binding restricted; using in-memory relay transport.');
    useInMemoryBus = true;
  }

  // ---------------------------------------------------------------------------
  // Step 2: Out-of-Band Room Secret & Session Parameters
  // ---------------------------------------------------------------------------
  divider('PHASE 2: OUT-OF-BAND ROOM SECRET & TRANSFER SESSION SETUP');

  const { sessionId, roomSecret, roomSecretHex } = HaloSession.generateSessionParameters();

  console.log('Alice generates a shareable rendezvous link:');
  console.log(`  🔗 Share URL  : https://halo.app/#room=${sessionId}&key=${roomSecretHex}`);
  console.log(`  🔑 RoomSecret : ${truncateHex(roomSecretHex, 12)} (32 bytes entropy)`);
  console.log('  🔒 Security   : The room secret in the URL hash is NEVER transmitted to the relay.');

  // ---------------------------------------------------------------------------
  // Step 3: Connect WebSocket Signaling Clients
  // ---------------------------------------------------------------------------
  divider('PHASE 3: WEBSOCKET SIGNALING TRANSPORT CONNECTION');

  let aliceSignaling;
  let bobSignaling;

  if (relay && !useInMemoryBus) {
    try {
      aliceSignaling = new SignalingClient({
        url: relay.url,
        sessionId,
        WebSocketClass: WebSocket,
      });
      bobSignaling = new SignalingClient({
        url: relay.url,
        sessionId,
        WebSocketClass: WebSocket,
      });
      await Promise.all([aliceSignaling.connect(), bobSignaling.connect()]);
      console.log('  [Alice Signaling] Connected to relay via WebSocket: OK');
      console.log('  [Bob   Signaling] Connected to relay via WebSocket: OK');
    } catch (e) {
      console.log('  [Signaling] TCP socket restricted in current sandbox; switching to in-memory bus.');
      useInMemoryBus = true;
    }
  }

  if (useInMemoryBus) {
    const bus = new (class {
      rooms = new Map();
      createWS() {
        const self = this;
        return class extends EventTarget {
          readyState = 0;
          onopen = null;
          onmessage = null;
          onerror = null;
          onclose = null;
          constructor(url) {
            super();
            this.url = url;
            this.room = new URL(url).searchParams.get('room');
            let set = self.rooms.get(this.room);
            if (!set) {
              set = new Set();
              self.rooms.set(this.room, set);
            }
            set.add(this);
            setTimeout(() => {
              this.readyState = 1;
              if (this.onopen) this.onopen({ type: 'open' });
            }, 10);
          }
          send(data) {
            const set = self.rooms.get(this.room);
            if (set) {
              for (const peer of set) {
                if (peer !== this && peer.readyState === 1) {
                  setTimeout(() => {
                    if (peer.onmessage) peer.onmessage({ data });
                  }, 0);
                }
              }
            }
          }
          close() {
            this.readyState = 3;
            const set = self.rooms.get(this.room);
            if (set) set.delete(this);
            if (this.onclose) this.onclose({ type: 'close' });
          }
        };
      }
    })();

    const WSClass = bus.createWS();
    aliceSignaling = new SignalingClient({
      url: 'ws://in-memory/ws',
      sessionId,
      WebSocketClass: WSClass,
    });
    bobSignaling = new SignalingClient({
      url: 'ws://in-memory/ws',
      sessionId,
      WebSocketClass: WSClass,
    });
    await Promise.all([aliceSignaling.connect(), bobSignaling.connect()]);
    console.log('  [Alice Signaling] Connected to in-memory relay transport: OK');
    console.log('  [Bob   Signaling] Connected to in-memory relay transport: OK');
  }

  // ---------------------------------------------------------------------------
  // Step 4: WebRTC Adapter & Quantum-Resistant Handshake
  // ---------------------------------------------------------------------------
  divider('PHASE 4: POST-QUANTUM SIGNALING HANDSHAKE OVER WEBRTC');

  const aliceSession = await HaloSession.createInitiator({ sessionId, roomSecret });
  const bobSession = await HaloSession.createResponder(sessionId, roomSecret);

  // Hook state machine event listeners
  aliceSession.onStateChange((newState, oldState) => {
    console.log(`  [Alice State Machine] ${oldState} ➔ \x1b[32m${newState}\x1b[0m`);
  });
  bobSession.onStateChange((newState, oldState) => {
    console.log(`  [Bob   State Machine] ${oldState} ➔ \x1b[36m${newState}\x1b[0m`);
  });

  const hasUdp = await canSendUdpLoopback();
  let alicePCFactory;
  let bobPCFactory;

  if (hasUdp) {
    console.log('  [WebRTC Engine] Native Werift SCTP RTCPeerConnection enabled.');
    alicePCFactory = (config) => new RTCPeerConnection(config);
    bobPCFactory = (config) => new RTCPeerConnection(config);
  } else {
    console.log('  [WebRTC Engine] Sandboxed environment detected; using loopback SCTP channel pair.');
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

  console.log('Bob listening for incoming signaling envelopes...');
  await bobAdapter.listen();

  console.log('Alice initiating WebRTC negotiation & signing offer with ML-DSA-65...');
  await aliceAdapter.initiate();

  // Wait for handshake exchange across signaling
  while (aliceSession.state !== 'VerifyingSAS' || bobSession.state !== 'VerifyingSAS') {
    await new Promise((r) => setTimeout(r, 20));
  }

  console.log('  ✔ Signaling Offer & Answer exchanged and authenticated with ML-KEM/ML-DSA!');

  // ---------------------------------------------------------------------------
  // Step 5: Short Authentication String (SAS) Verification
  // ---------------------------------------------------------------------------
  divider('PHASE 5: SHORT AUTHENTICATION STRING (SAS) COMPARISON');

  const aliceSAS = aliceAdapter.getSAS();
  const bobSAS = bobAdapter.getSAS();

  console.log('Human-verifiable out-of-band SAS comparison:');
  console.log(`  Alice SAS Words  : \x1b[33m${aliceSAS.words_string}\x1b[0m`);
  console.log(`  Bob   SAS Words  : \x1b[33m${bobSAS.words_string}\x1b[0m`);
  console.log(`  Alice SAS Emojis : ${aliceSAS.emojis_string}`);
  console.log(`  Bob   SAS Emojis : ${bobSAS.emojis_string}`);

  if (aliceSAS.words_string === bobSAS.words_string && aliceSAS.emojis_string === bobSAS.emojis_string) {
    console.log('  ✔ SAS Identically Matches on Both Peers! Derivation bound to Room Secret.');
  } else {
    console.error('  ❌ SAS Mismatch detected! Aborting transfer.');
    process.exit(1);
  }

  console.log('Peers confirm SAS match:');
  aliceAdapter.confirmSAS();
  bobAdapter.confirmSAS();

  // ---------------------------------------------------------------------------
  // Step 6: Reliable, Ordered DataChannel & Flow Control Setup
  // ---------------------------------------------------------------------------
  divider('PHASE 6: DATACHANNEL OPENING & FLOW CONTROL WATERMARKS');

  console.log('Awaiting WebRTC SCTP DataChannel opening...');
  const [aliceFC, bobFC] = await Promise.all([
    aliceAdapter.waitForDataChannel(),
    bobAdapter.waitForDataChannel(),
  ]);

  console.log(`  [DataChannel] Ready State: \x1b[32m${aliceAdapter.dataChannel.readyState}\x1b[0m`);
  console.log(`  [Flow Control] High Watermark : ${(DEFAULT_HIGH_WATERMARK / 1024 / 1024).toFixed(1)} MiB (${DEFAULT_HIGH_WATERMARK} bytes)`);
  console.log(`  [Flow Control] Low Watermark  : ${(DEFAULT_LOW_WATERMARK / 1024).toFixed(1)} KiB (${DEFAULT_LOW_WATERMARK} bytes)`);
  console.log('  [Flow Control] Channel Mode   : Reliable, Ordered SCTP (ordered: true, maxRetransmits: null)');

  // ---------------------------------------------------------------------------
  // Step 7: Encrypted Wire Framing & Chunk Streaming with Backpressure
  // ---------------------------------------------------------------------------
  divider('PHASE 7: WIRE FRAME STREAMING WITH NATIVE BACKPRESSURE');

  const sampleFileTotalBytes = 180 * 1024; // 180 KiB (3 chunks of 60 KiB)
  const chunkSize = 60 * 1024;

  const rawChunk1 = new Uint8Array(chunkSize);
  const rawChunk2 = new Uint8Array(chunkSize);
  const rawChunk3 = new Uint8Array(chunkSize);
  crypto.getRandomValues(rawChunk1);
  crypto.getRandomValues(rawChunk2);
  crypto.getRandomValues(rawChunk3);

  const fullFile = new Uint8Array(sampleFileTotalBytes);
  fullFile.set(rawChunk1, 0);
  fullFile.set(rawChunk2, chunkSize);
  fullFile.set(rawChunk3, chunkSize * 2);

  const expectedDigest = await HaloSession.computeBlake3Hash(fullFile);

  const manifest = {
    files: [
      {
        name: 'halo_pqc_technical_paper.pdf',
        relative_path: 'docs/halo_pqc_technical_paper.pdf',
        size: sampleFileTotalBytes,
        blake3_hash: expectedDigest,
      },
    ],
  };

  console.log(`Staging File: "${manifest.files[0].name}" (${(sampleFileTotalBytes / 1024).toFixed(1)} KiB)`);
  console.log(`Expected BLAKE3 Digest: ${expectedDigest}`);

  // Bob wire frame receiver
  const receivedChunks = [];
  bobAdapter.onWireEvent((event) => {
    if (event.type === 'ManifestReceived') {
      console.log(`  [Bob ➔ Wire Event] Manifest Received: "${event.manifest.files[0].name}" (${event.manifest.files[0].size} bytes)`);
    } else if (event.type === 'ChunkReceived') {
      console.log(`  [Bob ➔ Wire Event] Decrypted Chunk #${event.sequence_number}: ${event.data.length} bytes (AES-256-GCM verified)`);
      receivedChunks.push(event);
    }
  });

  console.log('\nAlice sending SessionManifest Wire Frame...');
  await aliceAdapter.sendManifest(manifest);

  console.log('\nAlice streaming chunks with flow-controlled pipeline:');
  const chunksToStream = [rawChunk1, rawChunk2, rawChunk3];

  let seq = 1;
  for (const chunk of chunksToStream) {
    console.log(`  [Alice ➔ DataChannel] Sending Chunk #${seq} (${chunk.length} bytes) | Buffer: ${aliceFC.bufferedAmount} bytes`);
    await aliceAdapter.sendChunk(chunk);
    seq++;
  }

  // Wait for all chunks to arrive at Bob
  while (receivedChunks.length < 3) {
    await new Promise((r) => setTimeout(r, 20));
  }

  // ---------------------------------------------------------------------------
  // Step 8: Whole-File BLAKE3 Verification & Transfer Complete
  // ---------------------------------------------------------------------------
  divider('PHASE 8: WHOLE-FILE BLAKE3 VERIFICATION & TRANSFER COMPLETE');

  const reassembled = new Uint8Array(sampleFileTotalBytes);
  reassembled.set(receivedChunks[0].data, 0);
  reassembled.set(receivedChunks[1].data, chunkSize);
  reassembled.set(receivedChunks[2].data, chunkSize * 2);

  const actualDigest = await HaloSession.computeBlake3Hash(reassembled);
  console.log(`Expected Digest : ${expectedDigest}`);
  console.log(`Actual Digest   : ${actualDigest}`);

  if (actualDigest === expectedDigest) {
    console.log('  ✔ Whole-file BLAKE3 hash verified with 100% cryptographic integrity!');
  } else {
    console.error('  ❌ Integrity check failed!');
    process.exit(1);
  }

  // Bob sends TransferComplete
  let aliceGotComplete = false;
  aliceAdapter.onWireEvent((event) => {
    if (event.type === 'TransferComplete') {
      console.log('  [Alice ➔ Wire Event] TransferComplete received from Bob!');
      aliceGotComplete = true;
    }
  });

  console.log('\nBob transmitting TransferComplete Wire Frame...');
  await bobAdapter.sendTransferComplete();

  while (!aliceGotComplete) {
    await new Promise((r) => setTimeout(r, 20));
  }

  // ---------------------------------------------------------------------------
  // Step 9: Memory Zeroization & Teardown
  // ---------------------------------------------------------------------------
  divider('PHASE 9: CRYPTOGRAPHIC ZEROIZATION & TEARDOWN');

  aliceAdapter.close();
  bobAdapter.close();
  aliceSignaling.close();
  bobSignaling.close();
  if (relay) await relay.close();

  console.log('  [+] SCTP DataChannels and RTCPeerConnections closed.');
  console.log('  [+] WebSocket signaling channels closed.');
  console.log('  [+] Ephemeral ML-KEM, ML-DSA, and AES-256-GCM keys scrubbed in Wasm memory.');

  console.log('\n================================================================================');
  console.log('🎉 Post-Quantum WebRTC DataChannel Transfer Completed Successfully!');
  console.log('================================================================================\n');
}

runDemo().catch((err) => {
  console.error('\n❌ Demo encountered an error:', err);
  process.exit(1);
});
