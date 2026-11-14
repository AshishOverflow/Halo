# 07: Direct-to-Disk Sink & Next.js Transfer Interface

**What to build:** The complete user-facing Next.js 15 web application enabling users to drag and drop files, generate shareable links with URL fragment Room Secrets, scrub the URL fragment immediately after receipt, verify the Short Authentication String (SAS), stream decrypted chunks directly to local disk via the File System Access API, and monitor live progress and metrics.

**Blocked by:** 06 (Browser WebRTC DataChannel & Signaling Adapter)

**Status:** closed

- [x] Next.js 15 App Router landing page with drag-and-drop file staging, displaying selected files, individual sizes, and aggregate batch size.
- [x] Shareable URL generation with `#room=<id>&key=<secret>` fragment and one-click copy and QR code modal.
- [x] Receiver URL fragment extraction and immediate `window.history.replaceState` URL scrubbing to prevent credential leakage.
- [x] SAS comparison modal presenting the human-readable Short Authentication String, requiring user confirmation before initiating chunk transmission.
- [x] Direct-to-disk receiver pipeline streaming decrypted chunks directly into a local file via `showSaveFilePicker` and `FileSystemWritableFileStream` (with memory fallback).
- [x] Real-time transfer dashboard rendering progress percentage, transfer speed (MB/s), time remaining, and completion confirmation with memory zeroization.
- [x] End-to-end user journey test verifying file selection, link exchange, SAS approval, and file arrival on disk.

## Implementation Details

- `apps/web/lib/url-secret.ts`: URL fragment generation and parsing for `#room=<id>&key=<secret>`, plus immediate `window.history.replaceState` scrubbing on mount to prevent leakage.
- `apps/web/lib/disk-sink.ts`: Streaming direct-to-disk sink via `showSaveFilePicker` and `FileSystemWritableFileStream`, with memory fallback for unsupported environments, incremental whole-file BLAKE3 verification, and memory buffer zeroization.
- `apps/web/lib/use-halo-transfer.ts`: Reactive orchestrator managing sender and receiver workflows, signaling, WebRTC negotiation, SAS verification barrier, chunk backpressure streaming, live metrics (speed MB/s, ETA, progress %), and teardown zeroization.
- `apps/web/components/`:
  - `FileDropzone.tsx`: Drag-and-drop staging with multi-file management and batch size summary.
  - `ShareModal.tsx`: Copyable share link with tooltip feedback and scannable QR code display.
  - `SASModal.tsx`: Visual Short Authentication String presentation (words + emojis) requiring explicit user confirmation before chunk streaming begins.
  - `TransferDashboard.tsx`: Live progress percentage, transfer speed (MB/s), estimated time remaining, and abort controls.
  - `CompletionView.tsx`: Whole-file BLAKE3 verification badge, local disk confirmation, and memory zeroization indicator.
- `apps/web/app/page.tsx`: Unified Next.js 15 App Router interface integrating all components and handling hash fragment rendezvous.
- Unit and end-to-end tests across 6 test files (`lib/url-secret.test.ts`, `lib/disk-sink.test.ts`, `lib/use-halo-transfer.test.ts`, `components/components.test.tsx`, `app/page.test.tsx`, `tests/e2e-transfer-journey.test.ts`).
