"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.initHaloWasm = initHaloWasm;
exports.getHaloWasm = getHaloWasm;
exports.writeBytes = writeBytes;
exports.writeString = writeString;
exports.readBytes = readBytes;
exports.readString = readString;
exports.getLastError = getLastError;
exports.invokeWasmWithOutput = invokeWasmWithOutput;
const wasm_embedded_js_1 = require("./wasm-embedded.js");
let activeWasmInstance = null;
let initPromise = null;
async function initHaloWasm(wasmSource) {
    if (activeWasmInstance && !wasmSource) {
        return activeWasmInstance;
    }
    if (initPromise && !wasmSource) {
        return initPromise;
    }
    initPromise = (async () => {
        let memoryReference = null;
        const importObject = {
            env: {
                halo_crypto_getrandom: (ptr, len) => {
                    if (!memoryReference) {
                        throw new Error('WebAssembly memory not initialized during CSPRNG call');
                    }
                    const view = new Uint8Array(memoryReference.buffer, ptr, len);
                    crypto.getRandomValues(view);
                    return 0;
                },
            },
        };
        let instance;
        if (wasmSource instanceof WebAssembly.Module) {
            instance = await WebAssembly.instantiate(wasmSource, importObject);
        }
        else {
            const bytes = wasmSource || (0, wasm_embedded_js_1.getEmbeddedWasmBytes)();
            const result = await WebAssembly.instantiate(bytes, importObject);
            if (result && typeof result === 'object' && 'instance' in result) {
                instance = result.instance;
            }
            else {
                instance = result;
            }
        }
        const exports = instance.exports;
        memoryReference = exports.memory;
        activeWasmInstance = exports;
        return exports;
    })();
    return initPromise;
}
function getHaloWasm() {
    if (!activeWasmInstance) {
        throw new Error('Halo Wasm module not initialized. Call await initHaloWasm() first.');
    }
    return activeWasmInstance;
}
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
function writeBytes(wasm, data) {
    const len = data.length;
    const ptr = wasm.halo_alloc(len);
    new Uint8Array(wasm.memory.buffer, ptr, len).set(data);
    return {
        ptr,
        len,
        free: () => wasm.halo_free(ptr, len),
    };
}
function writeString(wasm, str) {
    const encoded = textEncoder.encode(str);
    return writeBytes(wasm, encoded);
}
function readBytes(wasm, ptr, len, freeAfter = true) {
    const copied = new Uint8Array(new Uint8Array(wasm.memory.buffer, ptr, len));
    if (freeAfter && len > 0) {
        wasm.halo_free(ptr, len);
    }
    return copied;
}
function readString(wasm, ptr, len, freeAfter = true) {
    const bytes = readBytes(wasm, ptr, len, freeAfter);
    return textDecoder.decode(bytes);
}
function getLastError(wasm) {
    const scratchPtr = wasm.halo_alloc(8); // 4 bytes for out_ptr, 4 bytes for out_len
    const outPtrPtr = scratchPtr;
    const outLenPtr = scratchPtr + 4;
    wasm.halo_get_last_error(outPtrPtr, outLenPtr);
    const view = new DataView(wasm.memory.buffer);
    const errPtr = view.getUint32(outPtrPtr, true);
    const errLen = view.getUint32(outLenPtr, true);
    wasm.halo_free(scratchPtr, 8);
    if (errLen === 0)
        return 'Unknown error';
    return readString(wasm, errPtr, errLen, true);
}
function invokeWasmWithOutput(wasm, call) {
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
//# sourceMappingURL=wasm-loader.js.map