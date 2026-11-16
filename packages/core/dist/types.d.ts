/**
 * Authoritative Session State Machine states per ADR-0004.
 */
export type SessionState = 'Idle' | 'Handshaking' | 'VerifyingSAS' | 'Streaming' | 'Completed' | 'Failed';
export type SessionRole = 'Initiator' | 'Responder';
export interface ManifestFileEntry {
    name: string;
    relative_path: string;
    size: number;
    blake3_hash: string;
}
export interface SessionManifest {
    files: ManifestFileEntry[];
}
export interface ShortAuthenticationString {
    words: string[];
    emojis: string[];
    words_string: string;
    emojis_string: string;
}
export interface HandshakeOffer {
    session_id: string;
    sender_kem_pk: string;
    sender_dsa_pk: string;
    sdp: string;
    signature: string;
}
export interface HandshakeAnswer {
    session_id: string;
    ciphertext: string;
    receiver_kem_pk: string;
    receiver_dsa_pk: string;
    sdp: string;
    signature: string;
}
export type ReceiverEvent = {
    type: 'ManifestReceived';
    manifest: SessionManifest;
} | {
    type: 'ChunkReceived';
    sequence_number: number;
    data: Uint8Array;
} | {
    type: 'CheckpointAck';
    sequence_number: number;
} | {
    type: 'TransferComplete';
} | {
    type: 'Cancelled';
};
export type StateChangeListener = (newState: SessionState, oldState: SessionState) => void;
export interface SessionParameters {
    sessionId: string;
    roomSecret: Uint8Array;
    roomSecretHex: string;
}
//# sourceMappingURL=types.d.ts.map