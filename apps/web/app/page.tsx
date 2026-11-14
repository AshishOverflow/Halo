"use client";

import React, { useEffect, useState, useRef } from "react";
import { useHaloTransfer } from "../lib/use-halo-transfer";
import {
  parseRoomCredentials,
  scrubRoomCredentialsFromUrl,
} from "../lib/url-secret";
import { FileDropzone } from "../components/FileDropzone";
import { ShareModal } from "../components/ShareModal";
import { SASModal } from "../components/SASModal";
import { TransferDashboard } from "../components/TransferDashboard";
import { CompletionView } from "../components/CompletionView";

export default function Home() {
  const [initialCredsLoaded, setInitialCredsLoaded] = useState(false);
  const transfer = useHaloTransfer();
  const receiverInitializedRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined" || receiverInitializedRef.current) return;

    if (window.location.hash) {
      const creds = parseRoomCredentials(window.location.hash);
      // Immediately scrub the fragment from window history to prevent leakage
      scrubRoomCredentialsFromUrl();

      if (creds) {
        receiverInitializedRef.current = true;
        transfer.initReceiver(creds).catch((e) => {
          console.error("Failed to initialize receiver:", e);
        });
      }
    }
    setInitialCredsLoaded(true);
  }, [transfer]);

  const handleReset = () => {
    window.location.href = window.location.pathname;
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-between p-6 sm:p-12 text-center bg-zinc-950 text-zinc-100 font-sans selection:bg-emerald-500 selection:text-zinc-950">
      {/* Background radial gradient glow */}
      <div className="fixed inset-0 pointer-events-none bg-[radial-gradient(circle_at_top,_var(--tw-gradient-stops))] from-emerald-950/20 via-zinc-950 to-zinc-950 -z-10" />

      {/* Header */}
      <header className="max-w-2xl space-y-4 pt-4 sm:pt-8">
        <div className="inline-flex items-center gap-2 px-3 py-1 text-xs font-semibold rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 shadow-sm shadow-emerald-500/10">
          <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
          Post-Quantum Security Envelope Active
        </div>
        <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight bg-gradient-to-r from-white via-zinc-200 to-zinc-400 bg-clip-text text-transparent">
          Halo
        </h1>
        <p className="text-sm sm:text-base text-zinc-400 max-w-lg mx-auto">
          Direct browser-to-browser P2P file transfers secured with ML-KEM-768 & ML-DSA-65.
          Zero storage, streaming direct to local disk.
        </p>
      </header>

      {/* Interactive Main Body */}
      <section className="w-full max-w-xl py-8 my-auto">
        {/* Error or Cancelled Notification */}
        {(transfer.status === "failed" || transfer.status === "cancelled") && (
          <div className="mb-6 p-4 rounded-xl bg-red-950/40 border border-red-800/60 text-red-300 text-xs text-left flex items-start justify-between">
            <div>
              <p className="font-bold text-red-200">
                {transfer.status === "cancelled" ? "Transfer Cancelled" : "Transfer Failed"}
              </p>
              <p className="mt-0.5 text-red-300/80">
                {transfer.error || "The transfer session was terminated and all keys were wiped."}
              </p>
            </div>
            <button
              type="button"
              onClick={handleReset}
              className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold shrink-0 ml-3"
            >
              Reset
            </button>
          </div>
        )}

        {/* 1. Staging / Idle: File Dropzone (Sender) */}
        {(transfer.status === "idle" || transfer.status === "staging") && (
          <FileDropzone
            stagedFiles={transfer.stagedFiles}
            totalBatchSize={transfer.totalBatchSize}
            onFilesSelected={transfer.stageFiles}
            onRemoveFile={transfer.removeStagedFile}
            onStartTransfer={() => transfer.startTransfer()}
          />
        )}

        {/* Connecting state */}
        {transfer.status === "connecting" && (
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-8 space-y-4">
            <div className="w-10 h-10 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto" />
            <h3 className="text-base font-semibold text-zinc-200">
              Establishing Post-Quantum Envelope...
            </h3>
            <p className="text-xs text-zinc-400">
              Connecting to Go Signaling Relay and generating ML-KEM-768 keypairs.
            </p>
          </div>
        )}

        {/* 2. Sharing Modal (Sender) */}
        {transfer.status === "sharing" && (
          <ShareModal
            shareableUrl={transfer.shareableUrl}
            onCancel={transfer.cancel}
          />
        )}

        {/* 3. SAS Verification Modal (Both Peers) */}
        {transfer.status === "verifying_sas" && transfer.sas && (
          <SASModal
            sas={transfer.sas}
            onConfirm={transfer.confirmSAS}
            onReject={transfer.rejectSAS}
          />
        )}

        {/* 4. Streaming Transfer Dashboard */}
        {transfer.status === "streaming" && (
          <TransferDashboard
            metrics={transfer.metrics}
            role={transfer.role}
            currentFileName={
              transfer.stagedFiles[0]?.name ||
              transfer.completedResult?.filename ||
              "Streaming Payload"
            }
            onCancel={transfer.cancel}
          />
        )}

        {/* 5. Completion View */}
        {transfer.status === "completed" && (
          <CompletionView
            role={transfer.role}
            fileName={
              transfer.completedResult?.filename ||
              transfer.stagedFiles[0]?.name ||
              "Transfer Complete"
            }
            totalBytes={transfer.completedResult?.bytesWritten || transfer.metrics.totalBytes}
            saveMode={transfer.completedResult?.mode || "disk"}
            blob={transfer.completedResult?.blob}
            verifiedBlake3Hash={transfer.completedResult?.verifiedBlake3Hash}
            onReset={handleReset}
          />
        )}
      </section>

      {/* Footer */}
      <footer className="w-full max-w-2xl text-xs text-zinc-500 flex flex-col sm:flex-row items-center justify-between gap-2 border-t border-zinc-900 pt-6">
        <div>Halo Protocol v0.1.0 • FIPS 203 & 204 Compliant</div>
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5 text-zinc-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Direct-to-Disk Sink
          </span>
          <span>Zero Knowledge</span>
        </div>
      </footer>
    </main>
  );
}
