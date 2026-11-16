# Halo Deployment & Public Hosting Guide

This guide walks through making Halo publicly accessible using:
1. **Go Signaling Relay (`server/relay`)** on a free container service (**Render**, **Railway**, or **Fly.io**).
2. **Next.js Web Frontend (`apps/web`)** on **Vercel**.

---

## Step 1: Deploy the Go Signaling Relay

The Go signaling relay is lightweight, purely in-memory, and requires a persistent WebSocket endpoint (`/ws`).

### Option A: Render (Easiest - Free Web Service)
1. Push your repository to GitHub.
2. Sign in to [Render](https://dashboard.render.com/).
3. Click **New +** -> **Blueprint**, and connect your Halo repository.
4. Render will automatically detect [`render.yaml`](../render.yaml) and configure:
   - **Environment:** Docker (`server/relay/Dockerfile`)
   - **Plan:** Free
   - **Health Check Path:** `/healthz`
5. Once deployed, Render provides an HTTPS URL such as `https://halo-signaling-relay.onrender.com`.
6. Your public WebSocket relay address is:
   ```text
   wss://halo-signaling-relay.onrender.com/ws
   ```

*(Alternatively, create a **New Web Service** manually on Render pointing to Root Directory `server/relay`, Runtime `Docker`).*

### Option B: Railway
1. Sign in to [Railway](https://railway.app/).
2. Click **New Project** -> **Deploy from GitHub repo**.
3. Select the repository and choose the `server/relay` subfolder (or Root with Dockerfile path `server/relay/Dockerfile`).
4. In **Settings** -> **Networking**, click **Generate Domain**.
5. Your public WebSocket relay address is:
   ```text
   wss://<your-service>.up.railway.app/ws
   ```

### Option C: Fly.io
1. Install `flyctl` and run in `server/relay`:
   ```bash
   cd server/relay
   fly launch --config fly.toml
   fly deploy
   ```
2. Your public WebSocket relay address is:
   ```text
   wss://<your-app>.fly.dev/ws
   ```

---

## Step 2: Deploy the Next.js Frontend to Vercel

1. Sign in to [Vercel](https://vercel.com/) and click **Add New...** -> **Project**.
2. Import your Halo GitHub repository.
3. In the project configuration:
   - **Framework Preset:** Next.js
   - **Root Directory:** `./` (or leave default root, [`vercel.json`](../vercel.json) orchestrates the build)
4. Under **Environment Variables**, add:
   - **Key:** `NEXT_PUBLIC_RELAY_URL`
   - **Value:** Your relay WebSocket URL from Step 1 (e.g., `wss://halo-signaling-relay.onrender.com/ws`)
5. Click **Deploy**.

Vercel will build the Next.js web application and deploy it with global CDN and automated HTTPS.

---

## Step 3: Verify Public End-to-End Transfer

1. Open your public Vercel URL (e.g., `https://halo.vercel.app`) on **Device A / Browser 1**.
2. Drag and drop any file to stage it and click **Generate Secure Link**.
3. Copy the generated link (which contains `#room=<SessionID>&key=<RoomSecret>`).
4. Open the link on **Device B / Browser 2** (different network or mobile phone).
5. Verify that:
   - Both screens connect to the public relay and display matching **Short Authentication Strings (SAS)**.
   - Upon confirming SAS, the receiver prompts for save location via `showSaveFilePicker` (or memory fallback on mobile).
   - The file streams directly peer-to-peer over WebRTC with full cryptographic BLAKE3 verification.
