export interface HaloWasmExports {
    memory: WebAssembly.Memory;
    halo_alloc(size: number): number;
    halo_free(ptr: number, size: number): void;
    halo_get_last_error(out_ptr: number, out_len: number): number;
    halo_session_new_initiator(session_id_ptr: number, session_id_len: number, room_secret_ptr: number, room_secret_len: number): number;
    halo_session_new_responder(session_id_ptr: number, session_id_len: number, room_secret_ptr: number, room_secret_len: number): number;
    halo_session_state(session_ptr: number): number;
    halo_session_role(session_ptr: number): number;
    halo_session_create_offer(session_ptr: number, sdp_ptr: number, sdp_len: number, out_ptr: number, out_len: number): number;
    halo_session_accept_answer(session_ptr: number, answer_json_ptr: number, answer_json_len: number): number;
    halo_session_accept_offer_and_respond(session_ptr: number, offer_json_ptr: number, offer_json_len: number, sdp_ptr: number, sdp_len: number, out_ptr: number, out_len: number): number;
    halo_session_confirm_sas(session_ptr: number): number;
    halo_session_get_sas(session_ptr: number, out_ptr: number, out_len: number): number;
    halo_session_encrypt_manifest(session_ptr: number, manifest_json_ptr: number, manifest_json_len: number, out_ptr: number, out_len: number): number;
    halo_session_encrypt_chunk(session_ptr: number, chunk_ptr: number, chunk_len: number, out_ptr: number, out_len: number): number;
    halo_session_process_incoming_frame(session_ptr: number, frame_ptr: number, frame_len: number, out_ptr: number, out_len: number): number;
    halo_session_create_checkpoint_ack(session_ptr: number, acked_seq: number, out_ptr: number, out_len: number): number;
    halo_session_create_transfer_complete(session_ptr: number, out_ptr: number, out_len: number): number;
    halo_session_cancel(session_ptr: number, out_ptr: number, out_len: number): number;
    halo_session_free(session_ptr: number): void;
    halo_blake3_hash(data_ptr: number, data_len: number, out_ptr: number, out_len: number): number;
    halo_hasher_new(): number;
    halo_hasher_update(hasher_ptr: number, data_ptr: number, data_len: number): number;
    halo_hasher_finalize(hasher_ptr: number, out_ptr: number, out_len: number): number;
    halo_hasher_free(hasher_ptr: number): void;
}
export declare function initHaloWasm(wasmSource?: BufferSource | WebAssembly.Module): Promise<HaloWasmExports>;
export declare function getHaloWasm(): HaloWasmExports;
export declare function writeBytes(wasm: HaloWasmExports, data: Uint8Array): {
    ptr: number;
    len: number;
    free: () => void;
};
export declare function writeString(wasm: HaloWasmExports, str: string): {
    ptr: number;
    len: number;
    free: () => void;
};
export declare function readBytes(wasm: HaloWasmExports, ptr: number, len: number, freeAfter?: boolean): Uint8Array;
export declare function readString(wasm: HaloWasmExports, ptr: number, len: number, freeAfter?: boolean): string;
export declare function getLastError(wasm: HaloWasmExports): string;
export declare function invokeWasmWithOutput(wasm: HaloWasmExports, call: (outPtrPtr: number, outLenPtr: number) => number): Uint8Array;
//# sourceMappingURL=wasm-loader.d.ts.map