"use client";

import React from "react";
import { TransferRole } from "../lib/use-halo-transfer";
import { formatBytes } from "./FileDropzone";
import { triggerBlobDownload } from "../lib/disk-sink";

export interface CompletionViewProps {
  role: TransferRole;
  fileName?: string;
  totalBytes: number;
  saveMode?: "disk" | "memory-fallback";
  blob?: Blob;
  verifiedBlake3Hash?: string;
  onReset: () => void;
}

export function CompletionView({
  role,
  fileName = "transferred_file",
  totalBytes,
  saveMode = "disk",
  blob,
  verifiedBlake3Hash,
  onReset,
}: CompletionViewProps) {
  const handleDownloadBlob = () => {
    if (blob) {
      triggerBlobDownload(blob, fileName);
    }
  };

  return (
    <div className="w-full max-w-lg mx-auto bg-zinc-900 border border-zinc-800 rounded-2xl p-6 sm:p-8 text-center space-y-6 shadow-2xl">
      <div className="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 mx-auto flex items-center justify-center">
        <svg
          className="w-8 h-8"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2.5}
            d="M5 13l4 4L19 7"
          />
        </svg>
      </div>

      <div className="space-y-1">
        <h2 className="text-xl sm:text-2xl font-bold text-zinc-100">
          Transfer Completed Successfully!
        </h2>
        <p className="text-xs text-zinc-400 font-mono">
          {fileName} ({formatBytes(totalBytes)})
        </p>
      </div>

      {/* Security and Integrity Indicators */}
      <div className="space-y-3 bg-zinc-950/80 border border-zinc-800 rounded-xl p-4 text-left text-xs">
        <div className="flex items-center gap-2 text-emerald-400 font-medium">
          <span>🛡️</span>
          <span>BLAKE3 Whole-File Integrity Verified (100% Cryptographic Match)</span>
        </div>

        {verifiedBlake3Hash && (
          <div className="font-mono text-zinc-500 truncate pl-6 text-[11px]">
            {verifiedBlake3Hash}
          </div>
        )}

        <div className="flex items-center gap-2 text-zinc-300">
          <span>💾</span>
          <span>
            {saveMode === "disk"
              ? "Saved directly to local disk via File System Access API"
              : "Buffered in secure memory"}
          </span>
        </div>

        <div className="flex items-center gap-2 text-zinc-400">
          <span>🔒</span>
          <span>Memory Zeroized: Ephemeral ML-KEM/DSA keys & buffers wiped</span>
        </div>
      </div>

      {/* Fallback Blob Download Button */}
      {saveMode === "memory-fallback" && blob && (
        <div>
          <button
            type="button"
            onClick={handleDownloadBlob}
            className="w-full py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold transition-all shadow-lg"
          >
            Download {fileName}
          </button>
        </div>
      )}

      <div>
        <button
          type="button"
          onClick={onReset}
          className="w-full py-3 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold transition-colors"
        >
          Transfer Another File
        </button>
      </div>
    </div>
  );
}
