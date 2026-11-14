"use client";

import React, { useRef, useState } from "react";
import { StagedFile } from "../lib/use-halo-transfer";

export interface FileDropzoneProps {
  stagedFiles: StagedFile[];
  totalBatchSize: number;
  onFilesSelected: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  onStartTransfer: () => void;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

export function FileDropzone({
  stagedFiles,
  totalBatchSize,
  onFilesSelected,
  onRemoveFile,
  onStartTransfer,
}: FileDropzoneProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFilesSelected(Array.from(e.dataTransfer.files));
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onFilesSelected(Array.from(e.target.files));
      e.target.value = "";
    }
  };

  return (
    <div className="w-full max-w-xl mx-auto space-y-6">
      {/* Drop Area */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`relative border-2 border-dashed rounded-2xl p-8 sm:p-12 text-center cursor-pointer transition-all duration-200 ${
          isDragging
            ? "border-emerald-500 bg-emerald-500/10 scale-[1.01]"
            : "border-zinc-700 hover:border-zinc-500 bg-zinc-900/50 hover:bg-zinc-900/80"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={handleInputChange}
          className="hidden"
        />

        <div className="flex flex-col items-center justify-center space-y-3">
          <div className="p-4 rounded-full bg-zinc-800 text-emerald-400">
            <svg
              className="w-8 h-8"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
              />
            </svg>
          </div>
          <div>
            <p className="text-base font-semibold text-zinc-200">
              Drop files here or <span className="text-emerald-400">browse</span>
            </p>
            <p className="text-xs text-zinc-500 mt-1">
              Multi-gigabyte files supported via Direct-to-Disk streaming
            </p>
          </div>
        </div>
      </div>

      {/* Staged Files List */}
      {stagedFiles.length > 0 && (
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between text-xs font-semibold text-zinc-400 pb-2 border-b border-zinc-800">
            <span>Staged Files ({stagedFiles.length})</span>
            <span>Total: {formatBytes(totalBatchSize)}</span>
          </div>

          <ul className="divide-y divide-zinc-800/60 max-h-56 overflow-y-auto pr-1">
            {stagedFiles.map((staged, idx) => (
              <li
                key={`${staged.name}-${idx}`}
                className="py-2 flex items-center justify-between text-sm group"
              >
                <div className="flex items-center gap-2 truncate pr-4">
                  <span className="text-zinc-400 font-mono text-xs">📄</span>
                  <span className="text-zinc-200 truncate font-medium">
                    {staged.name}
                  </span>
                  <span className="text-zinc-500 text-xs shrink-0 font-mono">
                    ({formatBytes(staged.size)})
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Remove"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveFile(idx);
                  }}
                  className="text-zinc-500 hover:text-red-400 p-1 rounded transition-colors text-xs"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>

          <div className="pt-2">
            <button
              type="button"
              onClick={onStartTransfer}
              className="w-full py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold transition-all shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2"
            >
              <span className="h-2 w-2 rounded-full bg-zinc-950 animate-ping" />
              Start Quantum Transfer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
