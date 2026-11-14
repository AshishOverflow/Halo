"use client";

import React from "react";
import { ShortAuthenticationString } from "@halo/core";

export interface SASModalProps {
  sas: ShortAuthenticationString;
  onConfirm: () => void;
  onReject: () => void;
}

export function SASModal({ sas, onConfirm, onReject }: SASModalProps) {
  return (
    <div className="w-full max-w-lg mx-auto bg-zinc-900 border border-zinc-800 rounded-2xl p-6 sm:p-8 text-center space-y-6 shadow-2xl">
      <div className="space-y-2">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
          Quantum Security Envelope Verified
        </div>
        <h2 className="text-xl sm:text-2xl font-bold text-zinc-100">
          Verify Short Authentication String
        </h2>
        <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mx-auto">
          Compare this code out-of-band with your peer. If both screens match,
          authorize chunk transmission.
        </p>
      </div>

      {/* SAS Display Box */}
      <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-5 space-y-4">
        {/* Visual Emojis */}
        <div className="text-3xl sm:text-4xl tracking-widest py-1 select-all font-mono">
          {sas.emojis_string}
        </div>

        {/* Human-Readable Words */}
        <div className="px-3 py-2 bg-zinc-900 rounded-lg text-emerald-400 font-mono text-sm sm:text-base font-bold tracking-wider select-all border border-emerald-500/20">
          {sas.words_string}
        </div>
      </div>

      <div className="text-xs text-zinc-500">
        Derived from ML-KEM-768 shared secret and out-of-band Room Secret.
      </div>

      {/* Actions */}
      <div className="flex flex-col sm:flex-row gap-3 pt-2">
        <button
          type="button"
          onClick={onConfirm}
          className="flex-1 py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold transition-all shadow-lg shadow-emerald-500/20"
        >
          Confirm & Authorize
        </button>
        <button
          type="button"
          onClick={onReject}
          className="py-3 px-4 rounded-xl bg-zinc-800 hover:bg-red-950/60 hover:text-red-400 text-zinc-300 font-medium transition-colors"
        >
          Reject & Abort
        </button>
      </div>
    </div>
  );
}
