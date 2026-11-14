import { getEmbeddedWasmBytes } from './wasm-embedded.js';

export interface HaloWasmExports {
  memory: WebAssembly.Memory;
  halo_alloc(size: number): number;
  halo_free(ptr: number, size: number): void;
  halo_get_last_error(out_ptr: number, out_len: number): number;
  halo_session_new_initiator(
    session_id_ptr: number,
    session_id_len: number,
    room_secret_ptr: number,
    room_secret_len: number
  ): number;
  halo_session_new_responder(
    session_id_ptr: number,
    session_id_len: number,
    room_secret_ptr: number,
    room_secret_len: number
  ): number;
  halo_session_state(session_ptr: number): number;
  halo_session_role(session_ptr: number): number;
  halo_session_create_offer(
    session_ptr: number,
    sdp_ptr: number,
    sdp_len: number,
    out_ptr: number,
    out_len: number
  ): number;
  halo_session_accept_answer(
    session_ptr: number,
    answer_json_ptr: number,
    answer_json_len: number
  ): number;
  halo_session_accept_offer_and_respond(
    session_ptr: number,
    offer_json_ptr: number,
    offer_json_len: number,
    sdp_ptr: number,
    sdp_len: number,
    out_ptr: number,
    out_len: number
  ): number;
  halo_session_confirm_sas(session_ptr: number): number;
  halo_session_get_sas(session_ptr: number, out_ptr: number, out_len: number): number;
  halo_session_encrypt_manifest(
    session_ptr: number,
    manifest_json_ptr: number,
    manifest_json_len: number,
    out_ptr: number,
    out_len: number
  ): number;
  halo_session_encrypt_chunk(
    session_ptr: number,
    chunk_ptr: number,
    chunk_len: number,
    out_ptr: number,
    out_len: number
  ): number;
  halo_session_process_incoming_frame(
    session_ptr: number,
    frame_ptr: number,
    frame_len: number,
    out_ptr: number,
    out_len: number
  ): number;
  halo_session_create_checkpoint_ack(
    session_ptr: number,
    acked_seq: number,
    out_ptr: number,
    out_len: number
  ): number;
  halo_session_create_transfer_complete(
    session_ptr: number,
    out_ptr: number,
    out_len: number
  ): number;
  halo_session_cancel(session_ptr: number, out_ptr: number, out_len: number): number;
  halo_session_free(session_ptr: number): void;
  halo_blake3_hash(data_ptr: number, data_len: number, out_ptr: number, out_len: number): number;
  halo_hasher_new(): number;
  halo_hasher_update(hasher_ptr: number, data_ptr: number, data_len: number): number;
  halo_hasher_finalize(hasher_ptr: number, out_ptr: number, out_len: number): number;
  halo_hasher_free(hasher_ptr: number): void;
}

let activeWasmInstance: HaloWasmExports | null = null;
let initPromise: Promise<HaloWasmExports> | null = null;

export async function initHaloWasm(
  wasmSource?: BufferSource | WebAssembly.Module
): Promise<HaloWasmExports> {
  if (activeWasmInstance && !wasmSource) {
    return activeWasmInstance;
  }

  if (initPromise && !wasmSource) {
    return initPromise;
  }

  initPromise = (async () => {
    let memoryReference: WebAssembly.Memory | null = null;

    const importObject = {
      env: {
        halo_crypto_getrandom: (ptr: number, len: number): number => {
          if (!memoryReference) {
            throw new Error('WebAssembly memory not initialized during CSPRNG call');
          }
          const view = new Uint8Array(memoryReference.buffer, ptr, len);
          crypto.getRandomValues(view);
          return 0;
        },
      },
    };

    let instance: WebAssembly.Instance;
    if (wasmSource instanceof WebAssembly.Module) {
      instance = await WebAssembly.instantiate(wasmSource, importObject);
    } else {
      const bytes = wasmSource || getEmbeddedWasmBytes();
      const result: unknown = await WebAssembly.instantiate(bytes, importObject);
      if (result && typeof result === 'object' && 'instance' in result) {
        instance = (result as { instance: WebAssembly.Instance }).instance;
      } else {
        instance = result as WebAssembly.Instance;
      }
    }

    const exports = instance.exports as unknown as HaloWasmExports;
    memoryReference = exports.memory;
    activeWasmInstance = exports;
    return exports;
  })();

  return initPromise;
}

export function getHaloWasm(): HaloWasmExports {
  if (!activeWasmInstance) {
    throw new Error('Halo Wasm module not initialized. Call await initHaloWasm() first.');
  }
  return activeWasmInstance;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function writeBytes(
  wasm: HaloWasmExports,
  data: Uint8Array
): { ptr: number; len: number; free: () => void } {
  const len = data.length;
  const ptr = wasm.halo_alloc(len);
  new Uint8Array(wasm.memory.buffer, ptr, len).set(data);
  return {
    ptr,
    len,
    free: () => wasm.halo_free(ptr, len),
  };
}

export function writeString(
  wasm: HaloWasmExports,
  str: string
): { ptr: number; len: number; free: () => void } {
  const encoded = textEncoder.encode(str);
  return writeBytes(wasm, encoded);
}

export function readBytes(
  wasm: HaloWasmExports,
  ptr: number,
  len: number,
  freeAfter = true
): Uint8Array {
  const copied = new Uint8Array(new Uint8Array(wasm.memory.buffer, ptr, len));
  if (freeAfter && len > 0) {
    wasm.halo_free(ptr, len);
  }
  return copied;
}

export function readString(
  wasm: HaloWasmExports,
  ptr: number,
  len: number,
  freeAfter = true
): string {
  const bytes = readBytes(wasm, ptr, len, freeAfter);
  return textDecoder.decode(bytes);
}

export function getLastError(wasm: HaloWasmExports): string {
  const scratchPtr = wasm.halo_alloc(8); // 4 bytes for out_ptr, 4 bytes for out_len
  const outPtrPtr = scratchPtr;
  const outLenPtr = scratchPtr + 4;

  wasm.halo_get_last_error(outPtrPtr, outLenPtr);

  const view = new DataView(wasm.memory.buffer);
  const errPtr = view.getUint32(outPtrPtr, true);
  const errLen = view.getUint32(outLenPtr, true);
  wasm.halo_free(scratchPtr, 8);

  if (errLen === 0) return 'Unknown error';
  return readString(wasm, errPtr, errLen, true);
}

export function invokeWasmWithOutput(
  wasm: HaloWasmExports,
  call: (outPtrPtr: number, outLenPtr: number) => number
): Uint8Array {
  const scratchPtr = wasm.halo_alloc(8);
  const outPtrPtr = scratchPtr;
  const outLenPtr = scratchPtr + 4;

  const code = call(outPtrPtr, outLenPtr);

  const view = new DataView(wasm.memory.buffer);
  const resultPtr = view.getUint32(outPtrPtr, true);
  const resultLen = view.getUint32(outLenPtr, true);
  wasm.halo_free(scratchPtr, 8);

  if (code !== 0) {
    const err = getLastError(wasm);
    throw new Error(`Wasm call failed (code ${code}): ${err}`);
  }

  return readBytes(wasm, resultPtr, resultLen, true);
}
