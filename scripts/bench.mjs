#!/usr/bin/env node

/**
 * Halo engine benchmark.
 *
 * Measures the Rust/WebAssembly core through its TypeScript bindings
 * (@halo/core), in Node. No network is involved: this is the cost of the
 * protocol itself, not of WebRTC or the relay.
 *
 *   1. Post-quantum handshake latency (ML-KEM-768 + ML-DSA-65 + HKDF + SAS)
 *   2. Handshake bytes sent over the signaling relay
 *   3. Encrypted chunk pipeline throughput (encrypt -> decrypt -> BLAKE3)
 *   4. Memory while streaming a large transfer through the pipeline
 *   5. Wasm binary size
 *
 * Run with:
 *   pnpm bench                       (defaults)
 *   node --expose-gc scripts/bench.mjs --handshakes 200 --stream-mib 2048
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { HaloSession } from '../packages/core/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

function argValue(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? Number(process.argv[i + 1]) : fallback;
}

const HANDSHAKES = argValue('handshakes', 100);
const THROUGHPUT_MIB = argValue('throughput-mib', 256);
const STREAM_MIB = argValue('stream-mib', 1024);
const APP_CHUNK = 32 * 1024; // chunk size used by apps/web/lib/use-halo-transfer.ts
const CHUNK_SIZES = [16 * 1024, APP_CHUNK, 64 * 1024];

const MiB = 1024 * 1024;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const pick = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return { median: pick(0.5), p95: pick(0.95), mean, min: s[0], max: s[s.length - 1] };
}

const ms = (x) => `${x.toFixed(2)} ms`;
const mib = (bytes) => `${(bytes / MiB).toFixed(1)} MiB`;
const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`;

function fillPattern(buf, seed) {
  for (let i = 0; i < buf.length; i++) buf[i] = (i * 31 + seed) & 0xff;
  return buf;
}

async function connectedPair() {
  const { sessionId, roomSecret } = HaloSession.generateSessionParameters();
  const alice = await HaloSession.createInitiator({ sessionId, roomSecret });
  const bob = await HaloSession.createResponder(sessionId, roomSecret);
  const offer = alice.createOffer('v=0\r\n');
  const answer = bob.acceptOfferAndRespond(offer, 'v=0\r\n');
  alice.acceptAnswer(answer);
  alice.confirmSAS();
  bob.confirmSAS();
  return { alice, bob };
}

function gc() {
  if (typeof globalThis.gc === 'function') globalThis.gc();
}

// ---------------------------------------------------------------------------
// 1 + 2. Handshake
// ---------------------------------------------------------------------------

async function benchHandshake() {
  // Warm up: compile/instantiate Wasm and JIT the bindings.
  for (let i = 0; i < 5; i++) {
    const { alice, bob } = await connectedPair();
    alice.close();
    bob.close();
  }

  const phases = { keygen: [], offer: [], answer: [], finish: [], total: [] };
  let offerBytes = 0;
  let answerBytes = 0;

  for (let i = 0; i < HANDSHAKES; i++) {
    const { sessionId, roomSecret } = HaloSession.generateSessionParameters();

    const t0 = performance.now();
    const alice = await HaloSession.createInitiator({ sessionId, roomSecret });
    const bob = await HaloSession.createResponder(sessionId, roomSecret);
    const t1 = performance.now();
    const offer = alice.createOffer('v=0\r\n');
    const t2 = performance.now();
    const answer = bob.acceptOfferAndRespond(offer, 'v=0\r\n');
    const t3 = performance.now();
    alice.acceptAnswer(answer);
    const sasA = alice.getSAS();
    const sasB = bob.getSAS();
    const t4 = performance.now();

    if (sasA.words_string !== sasB.words_string) throw new Error('SAS mismatch');

    phases.keygen.push(t1 - t0);
    phases.offer.push(t2 - t1);
    phases.answer.push(t3 - t2);
    phases.finish.push(t4 - t3);
    phases.total.push(t4 - t0);

    // Signaling payloads minus the placeholder SDP, as they travel through the relay.
    offerBytes = JSON.stringify({ ...offer, sdp: '' }).length;
    answerBytes = JSON.stringify({ ...answer, sdp: '' }).length;

    alice.close();
    bob.close();
  }

  return {
    keygen: stats(phases.keygen),
    offer: stats(phases.offer),
    answer: stats(phases.answer),
    finish: stats(phases.finish),
    total: stats(phases.total),
    offerBytes,
    answerBytes,
  };
}

// ---------------------------------------------------------------------------
// 3. Chunk pipeline throughput
// ---------------------------------------------------------------------------

async function benchThroughput(chunkSize) {
  const { alice, bob } = await connectedPair();
  const chunk = fillPattern(new Uint8Array(chunkSize), 17);
  const chunks = Math.ceil((THROUGHPUT_MIB * MiB) / chunkSize);
  const total = chunks * chunkSize;

  // Encrypt only (sender side)
  const frames = new Array(Math.min(chunks, 64));
  let t0 = performance.now();
  for (let i = 0; i < chunks; i++) frames[i % frames.length] = alice.encryptChunk(chunk);
  const encryptSec = (performance.now() - t0) / 1000;
  const frameOverhead = frames[0].byteLength - chunkSize;

  // Full pipeline: encrypt -> decrypt + tag check -> incremental BLAKE3 (receiver side)
  const { alice: a2, bob: b2 } = await connectedPair();
  const hasher = await HaloSession.createIncrementalHasher();
  t0 = performance.now();
  for (let i = 0; i < chunks; i++) {
    const ev = b2.processIncomingFrame(a2.encryptChunk(chunk));
    if (ev.type !== 'ChunkReceived') throw new Error(`unexpected event ${ev.type}`);
    hasher.update(ev.data);
  }
  hasher.finalize();
  const pipelineSec = (performance.now() - t0) / 1000;

  for (const s of [alice, bob, a2, b2]) s.close();

  return {
    chunkSize,
    encryptMiBs: total / MiB / encryptSec,
    pipelineMiBs: total / MiB / pipelineSec,
    frameOverhead,
    overheadPct: (frameOverhead / chunkSize) * 100,
  };
}

async function benchBlake3() {
  const hasher = await HaloSession.createIncrementalHasher();
  const chunk = fillPattern(new Uint8Array(APP_CHUNK), 3);
  const chunks = Math.ceil((THROUGHPUT_MIB * MiB) / APP_CHUNK);
  const t0 = performance.now();
  for (let i = 0; i < chunks; i++) hasher.update(chunk);
  hasher.finalize();
  return (chunks * APP_CHUNK) / MiB / ((performance.now() - t0) / 1000);
}

// ---------------------------------------------------------------------------
// 4. Memory during a long transfer
// ---------------------------------------------------------------------------

async function benchStreamingMemory() {
  gc();
  const { alice, bob } = await connectedPair();
  const hasher = await HaloSession.createIncrementalHasher();
  const chunk = new Uint8Array(APP_CHUNK);
  const chunks = Math.ceil((STREAM_MIB * MiB) / APP_CHUNK);
  const sampleEvery = Math.max(1, Math.floor(chunks / 200));

  // Warm the pipeline so the baseline includes the Wasm heap it settles at.
  for (let i = 0; i < 64; i++) bob.processIncomingFrame(alice.encryptChunk(chunk));
  gc();
  const baseline = process.memoryUsage().rss;
  let peak = baseline;
  let rssAtHalf = baseline;

  const t0 = performance.now();
  for (let i = 0; i < chunks; i++) {
    // Vary the bytes a little so this is not a constant-input loop.
    chunk[i % APP_CHUNK] = i & 0xff;
    const ev = bob.processIncomingFrame(alice.encryptChunk(chunk));
    hasher.update(ev.data);
    if (i % sampleEvery === 0) {
      const rss = process.memoryUsage().rss;
      if (rss > peak) peak = rss;
      if (i <= chunks / 2) rssAtHalf = rss;
    }
  }
  hasher.finalize();
  const sec = (performance.now() - t0) / 1000;
  const end = process.memoryUsage().rss;
  if (end > peak) peak = end;

  alice.close();
  bob.close();

  return { streamed: chunks * APP_CHUNK, baseline, peak, rssAtHalf, end, sec };
}

// ---------------------------------------------------------------------------
// 5. Wasm size
// ---------------------------------------------------------------------------

function wasmSize() {
  const file = path.join(rootDir, 'packages/core/wasm/halo_core.wasm');
  const bytes = fs.readFileSync(file);
  return {
    raw: bytes.length,
    gzip: zlib.gzipSync(bytes, { level: 9 }).length,
    brotli: zlib.brotliCompressSync(bytes).length,
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const cpu = os.cpus()[0]?.model.trim() ?? 'unknown CPU';
  console.log('Halo engine benchmark');
  console.log(`  ${cpu} | ${os.cpus().length} threads | Node ${process.version} | ${os.platform()} ${os.arch()}`);
  if (typeof globalThis.gc !== 'function') {
    console.log('  (run with --expose-gc for steadier memory numbers)');
  }

  console.log(`\n[1] Post-quantum handshake, ${HANDSHAKES} runs (both peers, one process)`);
  const hs = await benchHandshake();
  const row = (label, s) =>
    console.log(`  ${label.padEnd(36)} median ${ms(s.median).padStart(9)}   p95 ${ms(s.p95).padStart(9)}`);
  row('Keygen (2x ML-KEM-768 + 2x ML-DSA-65)', hs.keygen);
  row('Offer (sign)', hs.offer);
  row('Answer (verify + encaps + sign)', hs.answer);
  row('Finish (verify + decaps + HKDF + SAS)', hs.finish);
  row('Total handshake', hs.total);

  console.log('\n[2] Signaling bytes through the relay (excluding SDP)');
  console.log(`  Offer  envelope: ${hs.offerBytes.toLocaleString()} B`);
  console.log(`  Answer envelope: ${hs.answerBytes.toLocaleString()} B`);

  console.log(`\n[3] Chunk pipeline throughput, ${THROUGHPUT_MIB} MiB per run`);
  const tp = [];
  for (const size of CHUNK_SIZES) {
    const r = await benchThroughput(size);
    tp.push(r);
    const tag = size === APP_CHUNK ? ' (app default)' : '';
    console.log(
      `  ${kib(size).padStart(8)} chunks${tag.padEnd(15)} encrypt ${r.encryptMiBs.toFixed(0).padStart(5)} MiB/s   ` +
        `encrypt+decrypt+BLAKE3 ${r.pipelineMiBs.toFixed(0).padStart(5)} MiB/s   ` +
        `overhead ${r.frameOverhead} B/frame (${r.overheadPct.toFixed(2)}%)`
    );
  }
  const b3 = await benchBlake3();
  console.log(`  BLAKE3 alone (32 KiB updates): ${b3.toFixed(0)} MiB/s`);

  console.log(`\n[4] Memory while streaming ${STREAM_MIB} MiB through the full pipeline (32 KiB chunks)`);
  const mem = await benchStreamingMemory();
  console.log(`  Streamed ${mib(mem.streamed)} in ${mem.sec.toFixed(1)} s`);
  console.log(`  RSS baseline ${mib(mem.baseline)}  ->  halfway ${mib(mem.rssAtHalf)}  ->  end ${mib(mem.end)}`);
  console.log(`  Peak growth over baseline: ${mib(mem.peak - mem.baseline)}`);

  console.log('\n[5] Wasm binary');
  const w = wasmSize();
  console.log(`  raw ${kib(w.raw)} | gzip ${kib(w.gzip)} | brotli ${kib(w.brotli)}`);

  if (process.argv.includes('--json')) {
    const out = { cpu, node: process.version, handshake: hs, throughput: tp, blake3MiBs: b3, memory: mem, wasm: w };
    console.log('\n' + JSON.stringify(out, null, 2));
  }
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
