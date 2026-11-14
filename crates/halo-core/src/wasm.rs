//! WebAssembly C-ABI interface for the Halo protocol engine.
//!
//! Provides memory-safe pointers and JSON-serialized bridge boundaries between
//! WebAssembly and JavaScript/TypeScript runtimes.

use std::cell::RefCell;
use std::slice;

use serde::Serialize;

use crate::handshake::{HandshakeAnswer, HandshakeOffer};
use crate::hasher::FileHasher;
use crate::manifest::SessionManifest;
use crate::pipeline::ReceiverEvent;
use crate::session::{SessionRole, SessionState, SessionStateMachine};

thread_local! {
    static LAST_ERROR: RefCell<String> = const { RefCell::new(String::new()) };
}

fn set_last_error(err: &str) {
    LAST_ERROR.with(|e| {
        *e.borrow_mut() = err.to_string();
    });
}

#[no_mangle]
pub extern "C" fn halo_alloc(size: usize) -> *mut u8 {
    let mut buf = Vec::with_capacity(size);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[no_mangle]
pub unsafe extern "C" fn halo_free(ptr: *mut u8, size: usize) {
    if !ptr.is_null() && size > 0 {
        drop(Vec::from_raw_parts(ptr, 0, size));
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_get_last_error(out_ptr: *mut *mut u8, out_len: *mut usize) -> i32 {
    let err_str = LAST_ERROR.with(|e| e.borrow().clone());
    set_output_bytes(err_str.into_bytes(), out_ptr, out_len);
    0
}

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    fn halo_crypto_getrandom(dest: *mut u8, len: usize) -> i32;
}

#[cfg(target_arch = "wasm32")]
fn halo_custom_getrandom(buf: &mut [u8]) -> Result<(), getrandom::Error> {
    let ret = unsafe { halo_crypto_getrandom(buf.as_mut_ptr(), buf.len()) };
    if ret == 0 {
        Ok(())
    } else {
        Err(getrandom::Error::UNSUPPORTED)
    }
}

#[cfg(target_arch = "wasm32")]
getrandom::register_custom_getrandom!(halo_custom_getrandom);

// Helper to return allocated bytes to JS
unsafe fn set_output_bytes(bytes: Vec<u8>, out_ptr: *mut *mut u8, out_len: *mut usize) {
    let len = bytes.len();
    let mut boxed = bytes.into_boxed_slice();
    let ptr = boxed.as_mut_ptr();
    std::mem::forget(boxed);

    *out_ptr = ptr;
    *out_len = len;
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_new_initiator(
    session_id_ptr: *const u8,
    session_id_len: usize,
    room_secret_ptr: *const u8,
    room_secret_len: usize,
) -> *mut SessionStateMachine {
    let session_id_slice = slice::from_raw_parts(session_id_ptr, session_id_len);
    let session_id = match String::from_utf8(session_id_slice.to_vec()) {
        Ok(s) => s,
        Err(e) => {
            set_last_error(&format!("Invalid UTF-8 in session_id: {e}"));
            return std::ptr::null_mut();
        }
    };

    let room_secret = slice::from_raw_parts(room_secret_ptr, room_secret_len).to_vec();

    match SessionStateMachine::new_initiator(session_id, room_secret) {
        Ok(session) => Box::into_raw(Box::new(session)),
        Err(e) => {
            set_last_error(&format!("Failed to create initiator session: {e}"));
            std::ptr::null_mut()
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_new_responder(
    session_id_ptr: *const u8,
    session_id_len: usize,
    room_secret_ptr: *const u8,
    room_secret_len: usize,
) -> *mut SessionStateMachine {
    let session_id_slice = slice::from_raw_parts(session_id_ptr, session_id_len);
    let session_id = match String::from_utf8(session_id_slice.to_vec()) {
        Ok(s) => s,
        Err(e) => {
            set_last_error(&format!("Invalid UTF-8 in session_id: {e}"));
            return std::ptr::null_mut();
        }
    };

    let room_secret = slice::from_raw_parts(room_secret_ptr, room_secret_len).to_vec();

    match SessionStateMachine::new_responder(session_id, room_secret) {
        Ok(session) => Box::into_raw(Box::new(session)),
        Err(e) => {
            set_last_error(&format!("Failed to create responder session: {e}"));
            std::ptr::null_mut()
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_state(session_ptr: *const SessionStateMachine) -> i32 {
    if session_ptr.is_null() {
        return -1;
    }
    match (*session_ptr).state() {
        SessionState::Idle => 0,
        SessionState::Handshaking => 1,
        SessionState::VerifyingSAS => 2,
        SessionState::Streaming => 3,
        SessionState::Completed => 4,
        SessionState::Failed => 5,
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_role(session_ptr: *const SessionStateMachine) -> i32 {
    if session_ptr.is_null() {
        return -1;
    }
    match (*session_ptr).role() {
        SessionRole::Initiator => 0,
        SessionRole::Responder => 1,
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_create_offer(
    session_ptr: *mut SessionStateMachine,
    sdp_ptr: *const u8,
    sdp_len: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    let sdp_slice = slice::from_raw_parts(sdp_ptr, sdp_len);
    let sdp = match std::str::from_utf8(sdp_slice) {
        Ok(s) => s,
        Err(e) => {
            set_last_error(&format!("Invalid UTF-8 in SDP: {e}"));
            return -2;
        }
    };

    match (*session_ptr).create_offer(sdp) {
        Ok(offer) => match serde_json::to_vec(&offer) {
            Ok(json_bytes) => {
                set_output_bytes(json_bytes, out_ptr, out_len);
                0
            }
            Err(e) => {
                set_last_error(&format!("Offer serialization error: {e}"));
                -3
            }
        },
        Err(e) => {
            set_last_error(&format!("create_offer error: {e}"));
            -4
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_accept_answer(
    session_ptr: *mut SessionStateMachine,
    answer_json_ptr: *const u8,
    answer_json_len: usize,
) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    let answer_slice = slice::from_raw_parts(answer_json_ptr, answer_json_len);
    let answer: HandshakeAnswer = match serde_json::from_slice(answer_slice) {
        Ok(a) => a,
        Err(e) => {
            set_last_error(&format!("Answer JSON parse error: {e}"));
            return -2;
        }
    };

    match (*session_ptr).accept_answer(&answer) {
        Ok(_) => 0,
        Err(e) => {
            set_last_error(&format!("accept_answer error: {e}"));
            -3
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_accept_offer_and_respond(
    session_ptr: *mut SessionStateMachine,
    offer_json_ptr: *const u8,
    offer_json_len: usize,
    sdp_ptr: *const u8,
    sdp_len: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    let offer_slice = slice::from_raw_parts(offer_json_ptr, offer_json_len);
    let offer: HandshakeOffer = match serde_json::from_slice(offer_slice) {
        Ok(o) => o,
        Err(e) => {
            set_last_error(&format!("Offer JSON parse error: {e}"));
            return -2;
        }
    };

    let sdp_slice = slice::from_raw_parts(sdp_ptr, sdp_len);
    let sdp = match std::str::from_utf8(sdp_slice) {
        Ok(s) => s,
        Err(e) => {
            set_last_error(&format!("Invalid UTF-8 in SDP: {e}"));
            return -3;
        }
    };

    match (*session_ptr).accept_offer_and_respond(&offer, sdp) {
        Ok(answer) => match serde_json::to_vec(&answer) {
            Ok(json_bytes) => {
                set_output_bytes(json_bytes, out_ptr, out_len);
                0
            }
            Err(e) => {
                set_last_error(&format!("Answer serialization error: {e}"));
                -4
            }
        },
        Err(e) => {
            set_last_error(&format!("accept_offer_and_respond error: {e}"));
            -5
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_confirm_sas(session_ptr: *mut SessionStateMachine) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    match (*session_ptr).confirm_sas() {
        Ok(_) => 0,
        Err(e) => {
            set_last_error(&format!("confirm_sas error: {e}"));
            -2
        }
    }
}

#[derive(Serialize)]
struct SasJsonDto {
    words: Vec<String>,
    emojis: Vec<String>,
    words_string: String,
    emojis_string: String,
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_get_sas(
    session_ptr: *const SessionStateMachine,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    match (*session_ptr).get_sas() {
        Some(sas) => {
            let dto = SasJsonDto {
                words: sas.words().iter().map(|s| s.to_string()).collect(),
                emojis: sas.emojis().iter().map(|s| s.to_string()).collect(),
                words_string: sas.words_string(),
                emojis_string: sas.emojis_string(),
            };
            match serde_json::to_vec(&dto) {
                Ok(bytes) => {
                    set_output_bytes(bytes, out_ptr, out_len);
                    0
                }
                Err(e) => {
                    set_last_error(&format!("SAS serialization error: {e}"));
                    -2
                }
            }
        }
        None => {
            set_last_error("SAS is not available in current state");
            -3
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_encrypt_manifest(
    session_ptr: *mut SessionStateMachine,
    manifest_json_ptr: *const u8,
    manifest_json_len: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    let manifest_slice = slice::from_raw_parts(manifest_json_ptr, manifest_json_len);
    let manifest: SessionManifest = match serde_json::from_slice(manifest_slice) {
        Ok(m) => m,
        Err(e) => {
            set_last_error(&format!("Manifest JSON parse error: {e}"));
            return -2;
        }
    };

    match (*session_ptr).encrypt_manifest(&manifest) {
        Ok(frame_bytes) => {
            set_output_bytes(frame_bytes, out_ptr, out_len);
            0
        }
        Err(e) => {
            set_last_error(&format!("encrypt_manifest error: {e}"));
            -3
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_encrypt_chunk(
    session_ptr: *mut SessionStateMachine,
    chunk_ptr: *const u8,
    chunk_len: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    let chunk_slice = slice::from_raw_parts(chunk_ptr, chunk_len);

    match (*session_ptr).encrypt_chunk(chunk_slice) {
        Ok(frame_bytes) => {
            set_output_bytes(frame_bytes, out_ptr, out_len);
            0
        }
        Err(e) => {
            set_last_error(&format!("encrypt_chunk error: {e}"));
            -2
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_process_incoming_frame(
    session_ptr: *mut SessionStateMachine,
    frame_ptr: *const u8,
    frame_len: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    let frame_slice = slice::from_raw_parts(frame_ptr, frame_len);

    match (*session_ptr).process_incoming_frame(frame_slice) {
        Ok(event) => {
            match event {
                ReceiverEvent::ManifestReceived(manifest) => match serde_json::to_vec(&manifest) {
                    Ok(json) => {
                        let mut out = Vec::with_capacity(1 + json.len());
                        out.push(0x01);
                        out.extend_from_slice(&json);
                        set_output_bytes(out, out_ptr, out_len);
                        0
                    }
                    Err(e) => {
                        set_last_error(&format!("Manifest serialization error: {e}"));
                        -2
                    }
                },
                ReceiverEvent::ChunkReceived {
                    sequence_number,
                    plaintext,
                } => {
                    let mut out = Vec::with_capacity(1 + 4 + plaintext.len());
                    out.push(0x02);
                    out.extend_from_slice(&sequence_number.to_be_bytes());
                    out.extend_from_slice(&plaintext);
                    set_output_bytes(out, out_ptr, out_len);
                    0
                }
                ReceiverEvent::CheckpointAck { sequence_number } => {
                    let mut out = Vec::with_capacity(5);
                    out.push(0x03);
                    out.extend_from_slice(&sequence_number.to_be_bytes());
                    set_output_bytes(out, out_ptr, out_len);
                    0
                }
                ReceiverEvent::TransferComplete => {
                    set_output_bytes(vec![0x04], out_ptr, out_len);
                    0
                }
                ReceiverEvent::Cancelled => {
                    set_output_bytes(vec![0x05], out_ptr, out_len);
                    0
                }
            }
        }
        Err(e) => {
            set_last_error(&format!("process_incoming_frame error: {e}"));
            -3
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_create_checkpoint_ack(
    session_ptr: *mut SessionStateMachine,
    acked_seq: u32,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    match (*session_ptr).create_checkpoint_ack(acked_seq) {
        Ok(bytes) => {
            set_output_bytes(bytes, out_ptr, out_len);
            0
        }
        Err(e) => {
            set_last_error(&format!("create_checkpoint_ack error: {e}"));
            -2
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_create_transfer_complete(
    session_ptr: *mut SessionStateMachine,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    match (*session_ptr).create_transfer_complete() {
        Ok(bytes) => {
            set_output_bytes(bytes, out_ptr, out_len);
            0
        }
        Err(e) => {
            set_last_error(&format!("create_transfer_complete error: {e}"));
            -2
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_cancel(
    session_ptr: *mut SessionStateMachine,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if session_ptr.is_null() {
        set_last_error("Null session pointer");
        return -1;
    }
    match (*session_ptr).cancel() {
        Ok(bytes) => {
            set_output_bytes(bytes, out_ptr, out_len);
            0
        }
        Err(e) => {
            set_last_error(&format!("cancel error: {e}"));
            -2
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_session_free(session_ptr: *mut SessionStateMachine) {
    if !session_ptr.is_null() {
        let mut session = Box::from_raw(session_ptr);
        session.zeroize_secrets();
        drop(session);
    }
}

#[no_mangle]
pub unsafe extern "C" fn halo_blake3_hash(
    data_ptr: *const u8,
    data_len: usize,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    let slice = slice::from_raw_parts(data_ptr, data_len);
    let mut hasher = FileHasher::new();
    hasher.update(slice);
    let hex = hasher.finalize().to_hex();
    let bytes = hex.into_bytes();
    set_output_bytes(bytes, out_ptr, out_len);
    0
}

#[no_mangle]
pub unsafe extern "C" fn halo_hasher_new() -> *mut FileHasher {
    Box::into_raw(Box::new(FileHasher::new()))
}

#[no_mangle]
pub unsafe extern "C" fn halo_hasher_update(
    hasher_ptr: *mut FileHasher,
    data_ptr: *const u8,
    data_len: usize,
) -> i32 {
    if hasher_ptr.is_null() {
        return -1;
    }
    let slice = slice::from_raw_parts(data_ptr, data_len);
    (*hasher_ptr).update(slice);
    0
}

#[no_mangle]
pub unsafe extern "C" fn halo_hasher_finalize(
    hasher_ptr: *mut FileHasher,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if hasher_ptr.is_null() {
        return -1;
    }
    let hex = (*hasher_ptr).finalize().to_hex();
    let bytes = hex.into_bytes();
    set_output_bytes(bytes, out_ptr, out_len);
    0
}

#[no_mangle]
pub unsafe extern "C" fn halo_hasher_free(hasher_ptr: *mut FileHasher) {
    if !hasher_ptr.is_null() {
        let _ = Box::from_raw(hasher_ptr);
    }
}
