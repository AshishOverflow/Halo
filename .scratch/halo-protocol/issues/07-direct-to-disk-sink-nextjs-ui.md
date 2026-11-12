# 07: Direct-to-Disk Sink & Next.js Transfer Interface

**What to build:** The complete user-facing Next.js 15 web application enabling users to drag and drop files, generate shareable links with URL fragment Room Secrets, scrub the URL fragment immediately after receipt, verify the Short Authentication String (SAS), stream decrypted chunks directly to local disk via the File System Access API, and monitor live progress and metrics.

**Blocked by:** 06 (Browser WebRTC DataChannel & Signaling Adapter)

**Status:** ready-for-agent

- [ ] Next.js 15 App Router landing page with drag-and-drop file staging, displaying selected files, individual sizes, and aggregate batch size.
- [ ] Shareable URL generation with `#room=<id>&key=<secret>` fragment and one-click copy and QR code modal.
- [ ] Receiver URL fragment extraction and immediate `window.history.replaceState` URL scrubbing to prevent credential leakage.
- [ ] SAS comparison modal presenting the human-readable Short Authentication String, requiring user confirmation before initiating chunk transmission.
- [ ] Direct-to-disk receiver pipeline streaming decrypted chunks directly into a local file via `showSaveFilePicker` and `FileSystemWritableFileStream` (with memory fallback).
- [ ] Real-time transfer dashboard rendering progress percentage, transfer speed (MB/s), time remaining, and completion confirmation with memory zeroization.
- [ ] End-to-end user journey test verifying file selection, link exchange, SAS approval, and file arrival on disk.
