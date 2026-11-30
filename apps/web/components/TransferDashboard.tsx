"use client";

import React from "react";
import { TransferMetrics, TransferRole } from "../lib/use-halo-transfer";
import { formatBytes } from "./FileDropzone";

export interface TransferDashboardProps {
  metrics: TransferMetrics;
  role: TransferRole;
  currentFileName?: string;
  onCancel: () => void;
}

export function TransferDashboard({
  metrics,
  role,
  currentFileName,
  onCancel,
}: TransferDashboardProps) {
  const percentage = Math.min(100, Math.max(0, metrics.percentage));

  return (
    <div className="w-full max-w-lg mx-auto bg-zinc-900 border border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-6 shadow-2xl">
      <div className="flex items-center justify-between">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
          <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
          Direct WebRTC SCTP Stream
        </div>
        <span className="text-xs uppercase tracking-wider font-mono text-zinc-500">
          {role}
        </span>
      </div>

      {currentFileName && (
        <div className="text-left">
          <p className="text-xs text-zinc-500">Current File</p>
          <p className="text-sm font-medium text-zinc-200 truncate">
            {currentFileName}
          </p>
        </div>
      )}

      {/* Progress Bar & Percentage */}
      <div className="space-y-2">
        <div className="flex justify-between items-baseline">
          <span className="text-3xl font-extrabold text-zinc-100 font-mono">
            {percentage}%
          </span>
          <span className="text-xs font-mono text-zinc-400">
            {formatBytes(metrics.bytesTransferred)} / {formatBytes(metrics.totalBytes)}
          </span>
        </div>

        <div className="w-full h-3 bg-zinc-950 rounded-full overflow-hidden border border-zinc-800">
          <div
            className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300 rounded-full"
            style={{ width: `${percentage}%` }}
          />
        </div>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 gap-4 py-2 border-y border-zinc-800/80">
        <div className="text-left">
          <p className="text-xs text-zinc-500 font-medium">Transfer Speed</p>
          <p className="text-base font-bold text-zinc-200 font-mono">
            {metrics.speedMBs.toFixed(2)} MB/s
          </p>
        </div>
        <div className="text-left">
          <p className="text-xs text-zinc-500 font-medium">Estimated Time</p>
          <p className="text-base font-bold text-zinc-200 font-mono">
            {metrics.isStalled ? (
              <span className="text-amber-400">Stalled — waiting for peer...</span>
            ) : metrics.timeRemainingSec > 0 ? (
              `${metrics.timeRemainingSec}s remaining`
            ) : (
              "Calculating..."
            )}
          </p>
        </div>
      </div>

      {/* Cancel button */}
      <div className="pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="w-full py-2.5 px-4 rounded-xl border border-zinc-800 hover:border-red-900/50 hover:bg-red-950/20 text-zinc-400 hover:text-red-400 text-xs font-medium transition-colors"
        >
          Abort Transfer
        </button>
      </div>
    </div>
  );
}
