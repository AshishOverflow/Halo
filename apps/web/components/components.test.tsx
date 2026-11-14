import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FileDropzone } from "./FileDropzone";
import { ShareModal } from "./ShareModal";
import { SASModal } from "./SASModal";
import { TransferDashboard } from "./TransferDashboard";
import { CompletionView } from "./CompletionView";

describe("Seam 4: Next.js UI Components & Modals", () => {
  describe("FileDropzone", () => {
    it("renders staging area, displays staged files with sizes, and handles removal", () => {
      const mockRemove = vi.fn();
      const mockStart = vi.fn();
      const dummyFile = new File(["test data"], "halo_paper.pdf", {
        type: "application/pdf",
      });

      render(
        <FileDropzone
          stagedFiles={[
            {
              file: dummyFile,
              name: "halo_paper.pdf",
              size: 1048576, // 1 MiB
            },
          ]}
          totalBatchSize={1048576}
          onFilesSelected={vi.fn()}
          onRemoveFile={mockRemove}
          onStartTransfer={mockStart}
        />
      );

      expect(screen.getByText("halo_paper.pdf")).toBeDefined();
      expect(screen.getAllByText(/1 MB/i).length).toBeGreaterThan(0);

      const removeBtn = screen.getByRole("button", { name: /remove/i });
      fireEvent.click(removeBtn);
      expect(mockRemove).toHaveBeenCalledWith(0);

      const startBtn = screen.getByRole("button", { name: /start quantum transfer/i });
      fireEvent.click(startBtn);
      expect(mockStart).toHaveBeenCalledTimes(1);
    });
  });

  describe("ShareModal", () => {
    it("renders shareable URL, copy button, and waiting status", () => {
      const mockCancel = vi.fn();
      const url = "https://halo.app/#room=abc&key=123";

      render(<ShareModal shareableUrl={url} onCancel={mockCancel} />);

      expect(screen.getByDisplayValue(url)).toBeDefined();
      expect(screen.getByRole("button", { name: /copy link/i })).toBeDefined();
      expect(
        screen.getByText(/waiting for peer to connect/i)
      ).toBeDefined();

      const cancelBtn = screen.getByRole("button", { name: /cancel transfer/i });
      fireEvent.click(cancelBtn);
      expect(mockCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe("SASModal", () => {
    it("displays SAS human-readable words and emojis and triggers authorization", () => {
      const mockConfirm = vi.fn();
      const mockReject = vi.fn();
      const sas = {
        words: ["quantum", "falcon", "orbit", "cipher"],
        words_string: "quantum-falcon-orbit-cipher",
        emojis: ["🚀", "🛡️", "💎", "⚡"],
        emojis_string: "🚀 🛡️ 💎 ⚡",
      };

      render(
        <SASModal sas={sas} onConfirm={mockConfirm} onReject={mockReject} />
      );

      expect(screen.getByText("quantum-falcon-orbit-cipher")).toBeDefined();
      expect(screen.getByText("🚀 🛡️ 💎 ⚡")).toBeDefined();

      const confirmBtn = screen.getByRole("button", { name: /confirm & authorize/i });
      fireEvent.click(confirmBtn);
      expect(mockConfirm).toHaveBeenCalledTimes(1);

      const rejectBtn = screen.getByRole("button", { name: /reject & abort/i });
      fireEvent.click(rejectBtn);
      expect(mockReject).toHaveBeenCalledTimes(1);
    });
  });

  describe("TransferDashboard", () => {
    it("renders progress, speed, ETA and cancel action", () => {
      const mockCancel = vi.fn();
      const metrics = {
        bytesTransferred: 5242880, // 5 MB
        totalBytes: 10485760, // 10 MB
        percentage: 50,
        speedMBs: 4.5,
        timeRemainingSec: 2,
      };

      render(
        <TransferDashboard
          metrics={metrics}
          role="sender"
          currentFileName="halo_paper.pdf"
          onCancel={mockCancel}
        />
      );

      expect(screen.getByText(/50%/i)).toBeDefined();
      expect(screen.getByText(/4.50 MB\/s/i)).toBeDefined();
      expect(screen.getByText(/2s/i)).toBeDefined();
      expect(screen.getByText(/halo_paper.pdf/i)).toBeDefined();

      const cancelBtn = screen.getByRole("button", { name: /abort/i });
      fireEvent.click(cancelBtn);
      expect(mockCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe("CompletionView", () => {
    it("displays cryptographic verification badge and memory zeroization confirmation", () => {
      const mockReset = vi.fn();

      render(
        <CompletionView
          role="receiver"
          fileName="halo_paper.pdf"
          totalBytes={1048576}
          saveMode="disk"
          verifiedBlake3Hash="a0b1c2d3e4f5"
          onReset={mockReset}
        />
      );

      expect(screen.getByText(/transfer completed successfully/i)).toBeDefined();
      expect(screen.getByText(/BLAKE3 Whole-File Integrity Verified/i)).toBeDefined();
      expect(screen.getByText(/Saved directly to local disk/i)).toBeDefined();
      expect(screen.getByText(/Memory Zeroized/i)).toBeDefined();

      const resetBtn = screen.getByRole("button", { name: /transfer another file/i });
      fireEvent.click(resetBtn);
      expect(mockReset).toHaveBeenCalledTimes(1);
    });
  });
});
