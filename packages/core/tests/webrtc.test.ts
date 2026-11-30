import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HaloSession } from '../src/session.js';
import { SignalingClient, type SignalingEnvelope } from '../src/signaling.js';
import { WebRTCAdapter, type WebRTCAdapterOptions } from '../src/webrtc.js';
import type { ReceiverEvent, SessionManifest } from '../src/types.js';

// Mock RTCPeerConnection and RTCDataChannel for Seam 3 tests
class MockRTCPeerConnection {
  static instances: MockRTCPeerConnection[] = [];
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  iceConnectionState: RTCIceConnectionState = 'new';
  connectionState: RTCPeerConnectionState = 'new';
  signalingState: RTCSignalingState = 'stable';
  onicecandidate: ((event: any) => void) | null = null;
  ondatachannel: ((event: any) => void) | null = null;
  dataChannels: MockRTCDataChannelInternal[] = [];
  addedIceCandidates: any[] = [];
  closed = false;

  constructor(public configuration?: RTCConfiguration) {
    MockRTCPeerConnection.instances.push(this);
  }

  createDataChannel(label: string, dataChannelDict?: RTCDataChannelInit) {
    const dc = new MockRTCDataChannelInternal(label, dataChannelDict);
    this.dataChannels.push(dc);
    return dc as any;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: 'v=0\r\no=mock-initiator 1 1 IN IP4 127.0.0.1\r\ns=-\r\n' };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: 'v=0\r\no=mock-responder 2 2 IN IP4 127.0.0.1\r\ns=-\r\n' };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc;
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
  }

  async addIceCandidate(candidate: any): Promise<void> {
    this.addedIceCandidates.push(candidate);
  }

  close() {
    this.closed = true;
  }
}

class MockRTCDataChannelInternal {
  readyState: RTCDataChannelState = 'connecting';
  bufferedAmount: number = 0;
  bufferedAmountLowThreshold: number = 0;
  binaryType: BinaryType = 'blob';
  sentData: (ArrayBuffer | ArrayBufferView)[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onbufferedamountlow: ((event: Event) => void) | null = null;

  constructor(public label: string, public options?: RTCDataChannelInit) {}

  send(data: any) {
    this.sentData.push(data);
  }

  simulateOpen() {
    this.readyState = 'open';
    if (this.onopen) this.onopen(new Event('open'));
  }

  simulateMessage(data: any) {
    if (this.onmessage) this.onmessage(new MessageEvent('message', { data }));
  }

  close() {
    this.readyState = 'closed';
    if (this.onclose) this.onclose(new Event('close'));
  }
}

describe('Seam 3: WebRTCAdapter Lifecycle & Handshake Integration', () => {
  beforeEach(() => {
    MockRTCPeerConnection.instances = [];
  });

  it('orchestrates initiator and responder signaling, PQC handshake, and SAS agreement', async () => {
    const { sessionId, roomSecret } = HaloSession.generateSessionParameters();

    // In-memory signaling bus simulating untrusted Go relay
    const initiatorSent: SignalingEnvelope[] = [];
    const responderSent: SignalingEnvelope[] = [];

    const mockInitiatorSignaling = {
      isConnected: true,
      send: (env: SignalingEnvelope) => {
        initiatorSent.push(env);
      },
      onEnvelope: (handler: (env: SignalingEnvelope) => void) => {
        mockInitiatorSignaling.handler = handler;
        return () => {};
      },
      handler: null as any,
      close: () => {},
    } as unknown as SignalingClient;

    const mockResponderSignaling = {
      isConnected: true,
      send: (env: SignalingEnvelope) => {
        responderSent.push(env);
      },
      onEnvelope: (handler: (env: SignalingEnvelope) => void) => {
        mockResponderSignaling.handler = handler;
        return () => {};
      },
      handler: null as any,
      close: () => {},
    } as unknown as SignalingClient;

    const initiatorSession = await HaloSession.createInitiator({ sessionId, roomSecret });
    const responderSession = await HaloSession.createResponder(sessionId, roomSecret);

    const initiatorAdapter = new WebRTCAdapter({
      session: initiatorSession,
      signaling: mockInitiatorSignaling,
      peerConnectionFactory: (config) => new MockRTCPeerConnection(config) as any,
    });

    const responderAdapter = new WebRTCAdapter({
      session: responderSession,
      signaling: mockResponderSignaling,
      peerConnectionFactory: (config) => new MockRTCPeerConnection(config) as any,
    });

    // 1. Initiator initiates connection
    await initiatorAdapter.initiate();

    expect(MockRTCPeerConnection.instances).toHaveLength(1);
    const initiatorPC = MockRTCPeerConnection.instances[0];

    // Verify reliable ordered DataChannel creation per ADR-0003
    expect(initiatorPC.dataChannels).toHaveLength(1);
    const initiatorDC = initiatorPC.dataChannels[0];
    expect(initiatorDC.label).toBe('halo-transfer');
    expect(initiatorDC.options).toEqual({ ordered: true });
    expect(initiatorDC.binaryType).toBe('arraybuffer');

    // Verify offer envelope was sent to signaling
    expect(initiatorSent).toHaveLength(1);
    const offerEnvelope = initiatorSent[0];
    expect(offerEnvelope.type).toBe('offer');
    expect(initiatorSession.state).toBe('Handshaking');

    // 2. Relay forwards offer to Responder
    await responderAdapter.listen();
    (mockResponderSignaling as any).handler(offerEnvelope);

    // Wait microtask tick for async signaling processing
    await new Promise((r) => setTimeout(r, 10));

    expect(MockRTCPeerConnection.instances).toHaveLength(2);
    const responderPC = MockRTCPeerConnection.instances[1];
    expect(responderPC.remoteDescription?.type).toBe('offer');
    expect(responderSession.state).toBe('VerifyingSAS');

    // Verify answer envelope sent by Responder
    expect(responderSent).toHaveLength(1);
    const answerEnvelope = responderSent[0];
    expect(answerEnvelope.type).toBe('answer');

    // 3. Relay forwards answer to Initiator
    (mockInitiatorSignaling as any).handler(answerEnvelope);
    await new Promise((r) => setTimeout(r, 10));

    expect(initiatorPC.remoteDescription?.type).toBe('answer');
    expect(initiatorSession.state).toBe('VerifyingSAS');

    // 4. Verify SAS agreement on both ends
    const initiatorSAS = initiatorAdapter.getSAS();
    const responderSAS = responderAdapter.getSAS();

    expect(initiatorSAS.words_string).toBe(responderSAS.words_string);
    expect(initiatorSAS.emojis_string).toBe(responderSAS.emojis_string);
    expect(initiatorSAS.words).toHaveLength(4);
    expect(initiatorSAS.emojis).toHaveLength(4);

    // 5. Confirm SAS
    initiatorAdapter.confirmSAS();
    responderAdapter.confirmSAS();

    expect(initiatorSession.state).toBe('Streaming');
    expect(responderSession.state).toBe('Streaming');

    // 6. DataChannel opens
    const responderDC = new MockRTCDataChannelInternal('halo-transfer', { ordered: true });
    if (responderPC.ondatachannel) {
      responderPC.ondatachannel({ channel: responderDC } as any);
    }
    responderDC.simulateOpen();
    initiatorDC.simulateOpen();

    expect(initiatorAdapter.isDataChannelReady).toBe(true);
    expect(responderAdapter.isDataChannelReady).toBe(true);

    // 7. Wire frame transmission (Manifest & Chunk)
    const receivedEvents: ReceiverEvent[] = [];
    responderAdapter.onWireEvent((event) => {
      receivedEvents.push(event);
    });

    // Wire mock data channel dispatch from initiator to responder
    initiatorDC.send = (data: any) => {
      responderDC.simulateMessage(data);
    };

    const manifest: SessionManifest = {
      files: [
        {
          name: 'quantum_doc.pdf',
          relative_path: 'quantum_doc.pdf',
          size: 1024,
          blake3_hash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        },
      ],
    };

    await initiatorAdapter.sendManifest(manifest);
    expect(receivedEvents).toHaveLength(1);
    expect(receivedEvents[0].type).toBe('ManifestReceived');
    if (receivedEvents[0].type === 'ManifestReceived') {
      expect(receivedEvents[0].manifest.files[0].name).toBe('quantum_doc.pdf');
    }

    const chunkData = new TextEncoder().encode('Halo Post-Quantum WebRTC Chunk Payload');
    await initiatorAdapter.sendChunk(chunkData);
    expect(receivedEvents).toHaveLength(2);
    expect(receivedEvents[1].type).toBe('ChunkReceived');
    if (receivedEvents[1].type === 'ChunkReceived') {
      expect(receivedEvents[1].sequence_number).toBe(1);
      expect(new TextDecoder().decode(receivedEvents[1].data)).toBe(
        'Halo Post-Quantum WebRTC Chunk Payload'
      );
    }

    // 8. Cleanup
    initiatorAdapter.close();
    responderAdapter.close();
  });

  it('trickles ICE candidates and queues them until remote description is available', async () => {
    const { sessionId, roomSecret } = HaloSession.generateSessionParameters();

    const sentEnvelopes: SignalingEnvelope[] = [];
    const mockSignaling = {
      isConnected: true,
      send: (env: SignalingEnvelope) => sentEnvelopes.push(env),
      onEnvelope: (handler: any) => {
        mockSignaling.handler = handler;
        return () => {};
      },
      handler: null as any,
      close: () => {},
    } as unknown as SignalingClient;

    const session = await HaloSession.createResponder(sessionId, roomSecret);
    const adapter = new WebRTCAdapter({
      session,
      signaling: mockSignaling,
      peerConnectionFactory: (config) => new MockRTCPeerConnection(config) as any,
    });

    await adapter.listen();

    // Receive ICE candidate BEFORE offer/remote description
    (mockSignaling as any).handler({
      type: 'candidate',
      payload: { candidate: 'candidate:early', sdpMid: '0', sdpMLineIndex: 0 },
    });

    // Peer connection not created yet or remote description not set
    expect(MockRTCPeerConnection.instances).toHaveLength(0);

    // Now offer arrives
    const initiator = await HaloSession.createInitiator({ sessionId, roomSecret });
    const offer = initiator.createOffer('v=0\r\no=alice 1 1 IN IP4 127.0.0.1\r\n');

    (mockSignaling as any).handler({
      type: 'offer',
      payload: offer,
    });

    await new Promise((r) => setTimeout(r, 10));

    expect(MockRTCPeerConnection.instances).toHaveLength(1);
    const pc = MockRTCPeerConnection.instances[0];

    // Queued ICE candidate should now have been applied
    expect(pc.addedIceCandidates).toHaveLength(1);
    expect(pc.addedIceCandidates[0].candidate).toBe('candidate:early');

    // Receive candidate AFTER remote description is set
    (mockSignaling as any).handler({
      type: 'candidate',
      payload: { candidate: 'candidate:late', sdpMid: '0', sdpMLineIndex: 0 },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(pc.addedIceCandidates).toHaveLength(2);
    expect(pc.addedIceCandidates[1].candidate).toBe('candidate:late');

    adapter.close();
  });

  it('emits an error if ICE/connection remains disconnected past the grace period', async () => {
    vi.useFakeTimers();
    try {
      const sessionId = 'dc-grace-test';
      const roomSecret = new Uint8Array(32).fill(0x55);
      const initiatorSession = await HaloSession.createInitiator({ sessionId, roomSecret });
      const mockSignaling = {
        onEnvelope: () => () => {},
        send: () => {},
        close: () => {},
      } as unknown as SignalingClient;

      const adapter = new WebRTCAdapter({
        session: initiatorSession,
        signaling: mockSignaling,
        peerConnectionFactory: () => new MockRTCPeerConnection() as unknown as RTCPeerConnection,
      });

      const errors: Error[] = [];
      adapter.onError((err) => errors.push(err));

      await adapter.initiate();
      const pc = MockRTCPeerConnection.instances[0] as any;
      pc.connectionState = 'disconnected';
      pc.onconnectionstatechange?.();

      // Should not fail immediately on transient disconnect
      await vi.advanceTimersByTimeAsync(5_000);
      expect(errors).toHaveLength(0);

      // Should fail after 15s grace window
      await vi.advanceTimersByTimeAsync(10_000);
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toContain('disconnected');

      adapter.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
