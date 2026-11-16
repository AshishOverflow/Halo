"use client";

import React, { useState, useEffect } from "react";
import QRCode from "qrcode";

export interface ShareModalProps {
  shareableUrl: string;
  onCancel: () => void;
}

export function ShareModal({ shareableUrl, onCancel }: ShareModalProps) {
  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");

  useEffect(() => {
    if (!shareableUrl) return;
    let isMounted = true;
    QRCode.toDataURL(shareableUrl, {
      width: 220,
      margin: 1,
      color: {
        dark: "#000000",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (isMounted) setQrDataUrl(url);
      })
      .catch((err) => {
        console.warn("Failed to generate QR code:", err);
      });

    return () => {
      isMounted = false;
    };
  }, [shareableUrl]);

  const handleCopy = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(shareableUrl);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      console.warn("Clipboard copy failed:", e);
    }
  };

  return (
    <div className="w-full max-w-md mx-auto bg-zinc-900 border border-zinc-800 rounded-2xl p-6 text-center space-y-6 shadow-2xl">
      <div className="space-y-1">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
          Rendezvous Ready
        </div>
        <h2 className="text-xl font-bold text-zinc-100">Share Transfer Link</h2>
        <p className="text-xs text-zinc-400">
          Send this one-time link or have your peer scan the QR code. The secret in
          the URL hash will never touch the relay.
        </p>
      </div>

      {/* QR Code */}
      <div className="flex justify-center p-3 bg-white rounded-xl w-fit mx-auto shadow-inner">
        {qrDataUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={qrDataUrl}
            alt="Scan QR code for direct P2P transfer"
            className="w-48 h-48 block"
          />
        ) : (
          <div className="w-48 h-48 flex items-center justify-center text-zinc-400 text-xs">
            Generating QR...
          </div>
        )}
      </div>

      {/* URL Copy Input */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <input
            type="text"
            readOnly
            value={shareableUrl}
            className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-300 focus:outline-none focus:border-emerald-500"
          />
          <button
            type="button"
            onClick={handleCopy}
            className={`px-3 py-2 text-xs font-semibold rounded-lg shrink-0 transition-colors ${
              copied
                ? "bg-emerald-600 text-white"
                : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
            }`}
          >
            {copied ? "Copied!" : "Copy Link"}
          </button>
        </div>
      </div>

      {/* Pulse Status */}
      <div className="flex items-center justify-center gap-2 text-xs text-zinc-400">
        <span className="h-2 w-2 rounded-full bg-amber-400 animate-ping" />
        <span>Waiting for peer to connect...</span>
      </div>

      <div>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs text-zinc-500 hover:text-red-400 transition-colors"
        >
          Cancel Transfer
        </button>
      </div>
    </div>
  );
}
