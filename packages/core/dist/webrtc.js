"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebRTCAdapter = void 0;
const flow_control_js_1 = require("./flow-control.js");
/**
 * Default STUN/TURN configuration for peer-to-peer NAT traversal.
 */
const DEFAULT_RTC_CONFIG = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:global.stun.twilio.com:3478' },
    ],
};
/**
 * WebRTC DataChannel & Signaling Adapter bridging the Go Signaling Relay
 * with browser WebRTC DataChannels, establishing a reliable ordered SCTP
 * connection wrapping the Wasm PQC handshake.
 */
class WebRTCAdapter {
    session;
    signaling;
    rtcConfig;
    pcFactory;
    pc = null;
    dc = null;
    flowController = null;
    pendingIceCandidates = [];
    pendingWireFrames = [];
    unsubscribeSignaling = null;
    wireEventListeners = new Set();
    errorListeners = new Set();
    isClosedIntentionally = false;
    dcOpenResolvers = [];
    dcOpenRejecters = [];
    disconnectTimer = null;
    constructor(options) {
        this.session = options.session;
        this.signaling = options.signaling;
        this.rtcConfig = options.rtcConfig || DEFAULT_RTC_CONFIG;
        this.pcFactory =
            options.peerConnectionFactory ||
                ((config) => {
                    const PCClass = typeof RTCPeerConnection !== 'undefined'
                        ? RTCPeerConnection
                        : globalThis.RTCPeerConnection;
                    if (!PCClass) {
                        throw new Error('RTCPeerConnection is not available in the current environment.');
                    }
                    return new PCClass(config);
                });
    }
    get peerConnection() {
        return this.pc;
    }
    get dataChannel() {
        return this.dc;
    }
    get isDataChannelReady() {
        return this.dc !== null && this.dc.readyState === 'open';
    }
    getFlowController() {
        if (!this.flowController || !this.isDataChannelReady) {
            throw new Error('DataChannel is not open.');
        }
        return this.flowController;
    }
    /**
     * Initiator: Creates RTCPeerConnection and reliable ordered RTCDataChannel,
     * generates signed PQC SDP offer, and transmits it via SignalingClient.
     */
    async initiate() {
        const pc = this.createPeerConnection();
        // Create reliable, ordered DataChannel per ADR-0003: omit maxRetransmits/maxPacketLifeTime
        // (passing maxRetransmits: null coerces to 0 in WebIDL, disabling retransmissions)
        const dc = pc.createDataChannel('halo-transfer', {
            ordered: true,
        });
        this.setupDataChannel(dc);
        // Subscribe to signaling envelopes
        this.setupSignalingSubscription();
        // Create SDP Offer
        const offerDesc = await pc.createOffer();
        await pc.setLocalDescription(offerDesc);
        // Sign SDP offer using ephemeral ML-KEM-768 and ML-DSA-65 keys in Wasm
        const handshakeOffer = this.session.createOffer(offerDesc.sdp || '');
        // Transmit signed offer over Go Signaling Relay
        this.signaling.send({
            type: 'offer',
            payload: handshakeOffer,
        });
    }
    /**
     * Responder: Listens for incoming signed offer on SignalingClient,
     * accepts offer in Wasm, creates signed answer, and establishes DataChannel.
     */
    async listen() {
        this.setupSignalingSubscription();
    }
    createPeerConnection() {
        if (this.pc)
            return this.pc;
        const pc = this.pcFactory(this.rtcConfig);
        this.pc = pc;
        // Trickle ICE candidates to peer via signaling relay
        pc.onicecandidate = (event) => {
            if (event.candidate) {
                try {
                    const candidateInit = typeof event.candidate.toJSON === 'function'
                        ? event.candidate.toJSON()
                        : {
                            candidate: event.candidate.candidate,
                            sdpMid: event.candidate.sdpMid,
                            sdpMLineIndex: event.candidate.sdpMLineIndex,
                        };
                    this.signaling.send({
                        type: 'candidate',
                        payload: candidateInit,
                    });
                }
                catch (e) {
                    console.error('Failed to send ICE candidate over signaling:', e);
                }
            }
        };
        // Responder incoming DataChannel handler
        pc.ondatachannel = (event) => {
            this.setupDataChannel(event.channel);
        };
        const clearDisconnectTimer = () => {
            if (this.disconnectTimer !== null) {
                clearTimeout(this.disconnectTimer);
                this.disconnectTimer = null;
            }
        };
        const handleConnectionFailure = (state, source) => {
            if (this.isClosedIntentionally)
                return;
            if (state === 'failed' || state === 'closed') {
                clearDisconnectTimer();
                this.emitError(new Error(`WebRTC ${source} ${state}`));
            }
            else if (state === 'disconnected') {
                if (this.disconnectTimer === null) {
                    this.disconnectTimer = setTimeout(() => {
                        this.disconnectTimer = null;
                        if (!this.isClosedIntentionally) {
                            this.emitError(new Error(`WebRTC ${source} disconnected and did not recover`));
                        }
                    }, 15_000);
                }
            }
            else if (state === 'connected' || state === 'completed') {
                clearDisconnectTimer();
            }
        };
        pc.onconnectionstatechange = () => {
            handleConnectionFailure(pc.connectionState, 'connection');
        };
        pc.oniceconnectionstatechange = () => {
            handleConnectionFailure(pc.iceConnectionState, 'ICE connection');
        };
        return pc;
    }
    setupDataChannel(dc) {
        this.dc = dc;
        dc.binaryType = 'arraybuffer';
        this.flowController = new flow_control_js_1.DataChannelFlowController(dc);
        dc.onopen = () => {
            const fc = this.flowController;
            const resolvers = [...this.dcOpenResolvers];
            this.dcOpenResolvers = [];
            this.dcOpenRejecters = [];
            for (const resolve of resolvers) {
                resolve(fc);
            }
        };
        dc.onerror = (err) => {
            const error = new Error(`RTCDataChannel error: ${err}`);
            const rejecters = [...this.dcOpenRejecters];
            this.dcOpenResolvers = [];
            this.dcOpenRejecters = [];
            for (const reject of rejecters) {
                reject(error);
            }
            if (!this.isClosedIntentionally && rejecters.length === 0) {
                this.emitError(error);
            }
        };
        dc.onclose = () => {
            const rejecters = [...this.dcOpenRejecters];
            this.dcOpenResolvers = [];
            this.dcOpenRejecters = [];
            for (const reject of rejecters) {
                reject(new Error('RTCDataChannel closed before opening'));
            }
            if (!this.isClosedIntentionally && rejecters.length === 0) {
                this.emitError(new Error('RTCDataChannel closed unexpectedly during transfer'));
            }
        };
        dc.onmessage = (event) => {
            try {
                const rawData = event.data instanceof ArrayBuffer
                    ? new Uint8Array(event.data)
                    : new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
                this.processFrameOrBuffer(rawData);
            }
            catch (err) {
                console.error('Failed to handle incoming DataChannel message:', err);
            }
        };
    }
    processFrameOrBuffer(rawData) {
        if (this.session.state === 'VerifyingSAS') {
            // Buffer wire frames arriving before local user confirms SAS
            this.pendingWireFrames.push(rawData);
            return;
        }
        try {
            // Process incoming wire frame through Rust/Wasm decryption engine
            const receiverEvent = this.session.processIncomingFrame(rawData);
            for (const listener of this.wireEventListeners) {
                try {
                    listener(receiverEvent);
                }
                catch (e) {
                    console.error('Error in wire event listener:', e);
                }
            }
        }
        catch (err) {
            console.error('Failed to process incoming wire frame:', err);
            this.emitError(err instanceof Error ? err : new Error(String(err)));
        }
    }
    setupSignalingSubscription() {
        if (this.unsubscribeSignaling)
            return;
        this.unsubscribeSignaling = this.signaling.onEnvelope((envelope) => {
            this.handleIncomingEnvelope(envelope).catch((err) => {
                console.error('Error handling incoming signaling envelope:', err);
                this.cancel().catch(() => { });
            });
        });
    }
    async handleIncomingEnvelope(envelope) {
        if (envelope.type === 'offer') {
            await this.handleOffer(envelope.payload);
        }
        else if (envelope.type === 'answer') {
            await this.handleAnswer(envelope.payload);
        }
        else if (envelope.type === 'candidate') {
            await this.handleCandidate(envelope.payload);
        }
        else if (envelope.type === 'bye') {
            this.close();
        }
    }
    async handleOffer(offer) {
        const pc = this.createPeerConnection();
        // 1. Set Remote Description from Sender SDP
        await pc.setRemoteDescription({
            type: 'offer',
            sdp: offer.sdp,
        });
        // 2. Drain any queued trickle ICE candidates
        await this.drainPendingIceCandidates();
        // 3. Create Answer SDP
        const answerDesc = await pc.createAnswer();
        await pc.setLocalDescription(answerDesc);
        // 4. Accept offer in Wasm: verify ML-DSA signature, encapsulate ML-KEM secret, sign answer transcript
        const handshakeAnswer = this.session.acceptOfferAndRespond(offer, answerDesc.sdp || '');
        // 5. Send signed answer back to initiator
        this.signaling.send({
            type: 'answer',
            payload: handshakeAnswer,
        });
    }
    async handleAnswer(answer) {
        if (!this.pc) {
            throw new Error('Received answer but RTCPeerConnection does not exist.');
        }
        // 1. Accept answer in Wasm first: verify ML-DSA signature and decapsulate before loading remote SDP
        this.session.acceptAnswer(answer);
        // 2. Set Remote Description from Receiver SDP
        await this.pc.setRemoteDescription({
            type: 'answer',
            sdp: answer.sdp,
        });
        // 3. Drain any queued trickle ICE candidates
        await this.drainPendingIceCandidates();
    }
    async handleCandidate(candidateInit) {
        if (this.pc && this.pc.remoteDescription) {
            try {
                await this.pc.addIceCandidate(candidateInit);
            }
            catch (e) {
                console.error('Failed to add ICE candidate:', e);
            }
        }
        else {
            this.pendingIceCandidates.push(candidateInit);
        }
    }
    async drainPendingIceCandidates() {
        if (!this.pc || !this.pc.remoteDescription)
            return;
        const candidates = [...this.pendingIceCandidates];
        this.pendingIceCandidates = [];
        for (const cand of candidates) {
            try {
                await this.pc.addIceCandidate(cand);
            }
            catch (e) {
                console.error('Failed to add queued ICE candidate:', e);
            }
        }
    }
    /**
     * Retrieves the human-readable Short Authentication String (SAS).
     */
    getSAS() {
        return this.session.getSAS();
    }
    /**
     * Confirms SAS match and transitions state machine to Streaming.
     * Drains any wire frames that arrived while verifying SAS.
     */
    confirmSAS() {
        this.session.confirmSAS();
        this.drainPendingWireFrames();
    }
    drainPendingWireFrames() {
        if (this.session.state !== 'Streaming')
            return;
        const frames = [...this.pendingWireFrames];
        this.pendingWireFrames = [];
        for (const frame of frames) {
            this.processFrameOrBuffer(frame);
        }
    }
    /**
     * Awaits until the underlying DataChannel transitions to 'open'.
     */
    waitForDataChannel() {
        if (this.isDataChannelReady && this.flowController) {
            return Promise.resolve(this.flowController);
        }
        return new Promise((resolve, reject) => {
            this.dcOpenResolvers.push(resolve);
            this.dcOpenRejecters.push(reject);
        });
    }
    /**
     * Registers a listener for decrypted wire frame events received on the DataChannel.
     */
    onWireEvent(listener) {
        this.wireEventListeners.add(listener);
        return () => this.wireEventListeners.delete(listener);
    }
    /**
     * Registers a listener for unexpected connection, DataChannel, or frame decryption errors.
     */
    onError(listener) {
        this.errorListeners.add(listener);
        return () => this.errorListeners.delete(listener);
    }
    emitError(err) {
        for (const listener of this.errorListeners) {
            try {
                listener(err);
            }
            catch (e) {
                console.error('Error in WebRTC error listener:', e);
            }
        }
    }
    /**
     * Sender: Encrypts and sends Session Manifest over the flow-controlled DataChannel.
     */
    async sendManifest(manifest) {
        const fc = this.getFlowController();
        const frame = this.session.encryptManifest(manifest);
        await fc.send(frame);
    }
    /**
     * Sender: Encrypts and transmits a single chunk over the flow-controlled DataChannel.
     */
    async sendChunk(chunkData) {
        const fc = this.getFlowController();
        const frame = this.session.encryptChunk(chunkData);
        await fc.send(frame);
    }
    /**
     * Flow-controlled sender pipeline pausing chunk reads when dataChannel.bufferedAmount >= 1 MiB
     * and resuming on bufferedamountlow (threshold 256 KiB).
     */
    async streamChunks(chunks) {
        const fc = this.getFlowController();
        if ('getReader' in chunks && typeof chunks.getReader === 'function') {
            const reader = chunks.getReader();
            try {
                while (true) {
                    // Pause read if buffer is backpressured before reading next slice from disk/stream
                    await fc.waitForDrain();
                    const { done, value } = await reader.read();
                    if (done)
                        break;
                    if (value && value.byteLength > 0) {
                        await this.sendChunk(value);
                    }
                }
            }
            finally {
                reader.releaseLock();
            }
        }
        else {
            for await (const chunk of chunks) {
                await fc.waitForDrain();
                if (chunk && chunk.byteLength > 0) {
                    await this.sendChunk(chunk);
                }
            }
        }
    }
    /**
     * Receiver: Creates and sends an authenticated CheckpointAck Wire Frame.
     */
    async sendCheckpointAck(sequenceNumber) {
        const fc = this.getFlowController();
        const frame = this.session.createCheckpointAck(sequenceNumber);
        await fc.send(frame);
    }
    /**
     * Receiver: Creates and transmits a TransferComplete Wire Frame.
     */
    async sendTransferComplete() {
        const fc = this.getFlowController();
        const frame = this.session.createTransferComplete();
        await fc.send(frame);
    }
    /**
     * Immediately aborts transfer, emits Cancel Wire Frame, and zeroizes memory.
     */
    async cancel() {
        if (this.flowController && this.isDataChannelReady) {
            try {
                const frame = this.session.cancel();
                if (frame.length > 0) {
                    await this.flowController.send(frame);
                }
            }
            catch (e) {
                // ignore
            }
        }
        else {
            this.session.cancel();
        }
        this.close();
    }
    /**
     * Closes DataChannel, RTCPeerConnection, signaling listeners, and zeroizes Wasm session.
     */
    close() {
        this.isClosedIntentionally = true;
        if (this.disconnectTimer !== null) {
            clearTimeout(this.disconnectTimer);
            this.disconnectTimer = null;
        }
        if (this.unsubscribeSignaling) {
            this.unsubscribeSignaling();
            this.unsubscribeSignaling = null;
        }
        if (this.dc) {
            try {
                this.dc.close();
            }
            catch (e) {
                // ignore
            }
            this.dc = null;
        }
        if (this.pc) {
            try {
                this.pc.close();
            }
            catch (e) {
                // ignore
            }
            this.pc = null;
        }
        this.flowController = null;
        this.pendingWireFrames = [];
        this.session.close();
    }
}
exports.WebRTCAdapter = WebRTCAdapter;
//# sourceMappingURL=webrtc.js.map