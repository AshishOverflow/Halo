"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IncrementalFileHasher = exports.HaloSession = void 0;
const wasm_loader_js_1 = require("./wasm-loader.js");
function bytesToHex(bytes) {
    return Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}
const STATE_MAP = {
    0: 'Idle',
    1: 'Handshaking',
    2: 'VerifyingSAS',
    3: 'Streaming',
    4: 'Completed',
    5: 'Failed',
};
class HaloSession {
    ptr;
    wasm;
    currentState;
    sessionRole;
    listeners = new Set();
    constructor(ptr, role, wasm) {
        this.ptr = ptr;
        this.sessionRole = role;
        this.wasm = wasm;
        this.currentState = 'Idle';
    }
    /**
     * Generates cryptographically secure session parameters (Session ID and Room Secret).
     */
    static generateSessionParameters() {
        const rawSessionId = new Uint8Array(16);
        crypto.getRandomValues(rawSessionId);
        const sessionId = bytesToHex(rawSessionId);
        const roomSecret = new Uint8Array(32);
        crypto.getRandomValues(roomSecret);
        const roomSecretHex = bytesToHex(roomSecret);
        return {
            sessionId,
            roomSecret,
            roomSecretHex,
        };
    }
    /**
     * Computes the 256-bit BLAKE3 whole-file verification digest for a given data slice.
     */
    static async computeBlake3Hash(data) {
        const wasm = await (0, wasm_loader_js_1.initHaloWasm)();
        const dataBuf = (0, wasm_loader_js_1.writeBytes)(wasm, data);
        try {
            const hashBytes = (0, wasm_loader_js_1.invokeWasmWithOutput)(wasm, (outPtr, outLen) => wasm.halo_blake3_hash(dataBuf.ptr, dataBuf.len, outPtr, outLen));
            return new TextDecoder().decode(hashBytes);
        }
        finally {
            dataBuf.free();
        }
    }
    /**
     * Creates an incremental streaming BLAKE3 hasher for O(1) memory hashing of multi-gigabyte streams.
     */
    static async createIncrementalHasher() {
        return IncrementalFileHasher.create();
    }
    /**
     * Instantiates an Initiator (Sender) transfer session.
     */
    static async createInitiator(options) {
        const wasm = await (0, wasm_loader_js_1.initHaloWasm)();
        const sessionId = options?.sessionId || HaloSession.generateSessionParameters().sessionId;
        const roomSecret = options?.roomSecret || HaloSession.generateSessionParameters().roomSecret;
        const idBuf = (0, wasm_loader_js_1.writeString)(wasm, sessionId);
        const secretBuf = (0, wasm_loader_js_1.writeBytes)(wasm, roomSecret);
        try {
            const ptr = wasm.halo_session_new_initiator(idBuf.ptr, idBuf.len, secretBuf.ptr, secretBuf.len);
            if (ptr === 0) {
                throw new Error(`Failed to create initiator session: ${(0, wasm_loader_js_1.getLastError)(wasm)}`);
            }
            return new HaloSession(ptr, 'Initiator', wasm);
        }
        finally {
            idBuf.free();
            secretBuf.free();
        }
    }
    /**
     * Instantiates a Responder (Receiver) transfer session.
     */
    static async createResponder(sessionId, roomSecret) {
        const wasm = await (0, wasm_loader_js_1.initHaloWasm)();
        const idBuf = (0, wasm_loader_js_1.writeString)(wasm, sessionId);
        const secretBuf = (0, wasm_loader_js_1.writeBytes)(wasm, roomSecret);
        try {
            const ptr = wasm.halo_session_new_responder(idBuf.ptr, idBuf.len, secretBuf.ptr, secretBuf.len);
            if (ptr === 0) {
                throw new Error(`Failed to create responder session: ${(0, wasm_loader_js_1.getLastError)(wasm)}`);
            }
            return new HaloSession(ptr, 'Responder', wasm);
        }
        finally {
            idBuf.free();
            secretBuf.free();
        }
    }
    get state() {
        this.refreshState();
        return this.currentState;
    }
    get role() {
        return this.sessionRole;
    }
    /**
     * Registers a reactive listener notified upon state transitions.
     */
    onStateChange(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    refreshState() {
        if (this.ptr === 0)
            return;
        const stateNum = this.wasm.halo_session_state(this.ptr);
        const newState = STATE_MAP[stateNum] || 'Failed';
        if (newState !== this.currentState) {
            const oldState = this.currentState;
            this.currentState = newState;
            for (const listener of this.listeners) {
                try {
                    listener(newState, oldState);
                }
                catch (e) {
                    console.error('Error in onStateChange listener:', e);
                }
            }
        }
    }
    ensureAlive() {
        if (this.ptr === 0) {
            throw new Error('Session has been closed or terminated.');
        }
    }
    /**
     * Initiator: Generates ephemeral ML-KEM/ML-DSA keys, signs SDP transcript, and transitions to Handshaking.
     */
    createOffer(sdp) {
        this.ensureAlive();
        const sdpBuf = (0, wasm_loader_js_1.writeString)(this.wasm, sdp);
        try {
            const offerBytes = (0, wasm_loader_js_1.invokeWasmWithOutput)(this.wasm, (outPtr, outLen) => this.wasm.halo_session_create_offer(this.ptr, sdpBuf.ptr, sdpBuf.len, outPtr, outLen));
            this.refreshState();
            return JSON.parse(new TextDecoder().decode(offerBytes));
        }
        finally {
            sdpBuf.free();
        }
    }
    /**
     * Initiator: Accepts responder's answer, decapsulates shared secret, derives session key, and transitions to VerifyingSAS.
     */
    acceptAnswer(answer) {
        this.ensureAlive();
        const jsonStr = JSON.stringify(answer);
        const answerBuf = (0, wasm_loader_js_1.writeString)(this.wasm, jsonStr);
        try {
            const code = this.wasm.halo_session_accept_answer(this.ptr, answerBuf.ptr, answerBuf.len);
            if (code !== 0) {
                throw new Error(`acceptAnswer failed: ${(0, wasm_loader_js_1.getLastError)(this.wasm)}`);
            }
            this.refreshState();
        }
        finally {
            answerBuf.free();
        }
    }
    /**
     * Responder: Accepts sender's offer, encapsulates shared secret, signs answer transcript, and transitions to VerifyingSAS.
     */
    acceptOfferAndRespond(offer, sdp) {
        this.ensureAlive();
        const offerBuf = (0, wasm_loader_js_1.writeString)(this.wasm, JSON.stringify(offer));
        const sdpBuf = (0, wasm_loader_js_1.writeString)(this.wasm, sdp);
        try {
            const answerBytes = (0, wasm_loader_js_1.invokeWasmWithOutput)(this.wasm, (outPtr, outLen) => this.wasm.halo_session_accept_offer_and_respond(this.ptr, offerBuf.ptr, offerBuf.len, sdpBuf.ptr, sdpBuf.len, outPtr, outLen));
            this.refreshState();
            return JSON.parse(new TextDecoder().decode(answerBytes));
        }
        finally {
            offerBuf.free();
            sdpBuf.free();
        }
    }
    /**
     * Retrieves the post-quantum Short Authentication String (SAS) for peer comparison.
     */
    getSAS() {
        this.ensureAlive();
        const bytes = (0, wasm_loader_js_1.invokeWasmWithOutput)(this.wasm, (outPtr, outLen) => this.wasm.halo_session_get_sas(this.ptr, outPtr, outLen));
        return JSON.parse(new TextDecoder().decode(bytes));
    }
    /**
     * Confirms SAS match and transitions to Streaming state.
     */
    confirmSAS() {
        this.ensureAlive();
        const code = this.wasm.halo_session_confirm_sas(this.ptr);
        if (code !== 0) {
            throw new Error(`confirmSAS failed: ${(0, wasm_loader_js_1.getLastError)(this.wasm)}`);
        }
        this.refreshState();
    }
    /**
     * Sender: Encrypts Session Manifest into an authenticated Wire Frame.
     */
    encryptManifest(manifest) {
        this.ensureAlive();
        const manifestBuf = (0, wasm_loader_js_1.writeString)(this.wasm, JSON.stringify(manifest));
        try {
            return (0, wasm_loader_js_1.invokeWasmWithOutput)(this.wasm, (outPtr, outLen) => this.wasm.halo_session_encrypt_manifest(this.ptr, manifestBuf.ptr, manifestBuf.len, outPtr, outLen));
        }
        finally {
            manifestBuf.free();
        }
    }
    /**
     * Sender: Slices and encrypts a bounded 64 KiB chunk into an authenticated Wire Frame.
     */
    encryptChunk(chunkData) {
        this.ensureAlive();
        const chunkBuf = (0, wasm_loader_js_1.writeBytes)(this.wasm, chunkData);
        try {
            return (0, wasm_loader_js_1.invokeWasmWithOutput)(this.wasm, (outPtr, outLen) => this.wasm.halo_session_encrypt_chunk(this.ptr, chunkBuf.ptr, chunkBuf.len, outPtr, outLen));
        }
        finally {
            chunkBuf.free();
        }
    }
    /**
     * Decodes and decrypts an incoming Wire Frame from the peer.
     * Directly extracts raw binary chunks with zero base64 serialization overhead.
     */
    processIncomingFrame(frameBytes) {
        this.ensureAlive();
        const frameBuf = (0, wasm_loader_js_1.writeBytes)(this.wasm, frameBytes);
        try {
            const eventBytes = (0, wasm_loader_js_1.invokeWasmWithOutput)(this.wasm, (outPtr, outLen) => this.wasm.halo_session_process_incoming_frame(this.ptr, frameBuf.ptr, frameBuf.len, outPtr, outLen));
            this.refreshState();
            const tag = eventBytes[0];
            if (tag === 0x01) {
                const manifest = JSON.parse(new TextDecoder().decode(eventBytes.subarray(1)));
                return { type: 'ManifestReceived', manifest };
            }
            else if (tag === 0x02) {
                const view = new DataView(eventBytes.buffer, eventBytes.byteOffset, eventBytes.byteLength);
                const sequence_number = view.getUint32(1, false);
                const data = eventBytes.slice(5);
                return {
                    type: 'ChunkReceived',
                    sequence_number,
                    data,
                };
            }
            else if (tag === 0x03) {
                const view = new DataView(eventBytes.buffer, eventBytes.byteOffset, eventBytes.byteLength);
                const sequence_number = view.getUint32(1, false);
                return { type: 'CheckpointAck', sequence_number };
            }
            else if (tag === 0x04) {
                return { type: 'TransferComplete' };
            }
            else if (tag === 0x05) {
                return { type: 'Cancelled' };
            }
            else {
                throw new Error(`Unknown incoming frame tag: 0x${tag.toString(16)}`);
            }
        }
        finally {
            frameBuf.free();
        }
    }
    /**
     * Receiver: Creates an authenticated CheckpointAck Wire Frame.
     */
    createCheckpointAck(sequenceNumber) {
        this.ensureAlive();
        return (0, wasm_loader_js_1.invokeWasmWithOutput)(this.wasm, (outPtr, outLen) => this.wasm.halo_session_create_checkpoint_ack(this.ptr, sequenceNumber, outPtr, outLen));
    }
    /**
     * Receiver: Emits TransferComplete Wire Frame and transitions to Completed.
     */
    createTransferComplete() {
        this.ensureAlive();
        const bytes = (0, wasm_loader_js_1.invokeWasmWithOutput)(this.wasm, (outPtr, outLen) => this.wasm.halo_session_create_transfer_complete(this.ptr, outPtr, outLen));
        this.refreshState();
        return bytes;
    }
    /**
     * Aborts transfer, emits Cancel Wire Frame, zeroizes memory, and transitions to Failed.
     */
    cancel() {
        if (this.ptr === 0)
            return new Uint8Array(0);
        const bytes = (0, wasm_loader_js_1.invokeWasmWithOutput)(this.wasm, (outPtr, outLen) => this.wasm.halo_session_cancel(this.ptr, outPtr, outLen));
        this.refreshState();
        return bytes;
    }
    /**
     * Explicitly closes the session, notifies state listeners, and scrubs all cryptographic material.
     */
    close() {
        if (this.ptr !== 0) {
            this.wasm.halo_session_free(this.ptr);
            this.ptr = 0;
            if (this.currentState !== 'Completed' && this.currentState !== 'Failed') {
                const oldState = this.currentState;
                this.currentState = 'Failed';
                for (const listener of this.listeners) {
                    try {
                        listener('Failed', oldState);
                    }
                    catch (e) {
                        console.error('Error in onStateChange listener:', e);
                    }
                }
            }
        }
    }
}
exports.HaloSession = HaloSession;
/**
 * Incremental BLAKE3 whole-file streaming hasher for O(1) memory verification.
 */
class IncrementalFileHasher {
    ptr;
    wasm;
    constructor(ptr, wasm) {
        this.ptr = ptr;
        this.wasm = wasm;
    }
    static async create() {
        const wasm = await (0, wasm_loader_js_1.initHaloWasm)();
        const ptr = wasm.halo_hasher_new();
        if (ptr === 0) {
            throw new Error('Failed to allocate native BLAKE3 hasher');
        }
        return new IncrementalFileHasher(ptr, wasm);
    }
    update(chunk) {
        if (this.ptr === 0)
            throw new Error('Hasher already finalized or freed');
        const buf = (0, wasm_loader_js_1.writeBytes)(this.wasm, chunk);
        try {
            this.wasm.halo_hasher_update(this.ptr, buf.ptr, buf.len);
        }
        finally {
            buf.free();
        }
    }
    finalize() {
        if (this.ptr === 0)
            throw new Error('Hasher already finalized or freed');
        try {
            const hashBytes = (0, wasm_loader_js_1.invokeWasmWithOutput)(this.wasm, (outPtr, outLen) => this.wasm.halo_hasher_finalize(this.ptr, outPtr, outLen));
            return new TextDecoder().decode(hashBytes);
        }
        finally {
            this.free();
        }
    }
    free() {
        if (this.ptr !== 0) {
            this.wasm.halo_hasher_free(this.ptr);
            this.ptr = 0;
        }
    }
}
exports.IncrementalFileHasher = IncrementalFileHasher;
//# sourceMappingURL=session.js.map