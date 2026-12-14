# Auralia — Personal Audiobook Web App

A mobile-first, dark-cinema Progressive Web App (PWA) built exclusively for listening to a single ~20-hour (~1 GB) private audiobook stored in Google Drive, paired with HTTP `206 Partial Content` streaming, Media Session lock-screen controls, local playback resume, and Spotify-inspired synchronized transcript reading.

---

## Architecture Overview

1. **Client SPA & PWA (`src/`)**:
   - **Authentication**: Firebase Authentication (`GoogleAuthProvider`) requests the minimum read-only Google Drive scope (`https://www.googleapis.com/auth/drive.readonly`). The OAuth access token is kept strictly in JavaScript memory (never in `localStorage` or `sessionStorage`).
   - **Streaming Session Handshake**: After Google Sign-In, the frontend calls `POST /api/auth/stream-session` with an `Authorization: Bearer <token>` header. The backend verifies the token with Google Drive and issues an `HttpOnly; Secure; SameSite=None; Partitioned` cookie (`auralia_stream_sid`) tied to an in-memory server session. This allows the browser's native `<audio>` element (`preload="metadata"`) to send `Range` requests directly to `/api/drive/stream/:fileId` without ever exposing tokens in URL query strings or local storage.
   - **Playback Persistence**: Position, speed (`0.75x`–`2x`), and volume are debounced and saved locally per file ID in `localStorage`, restoring your exact timestamp upon refresh or reopening.
   - **Service Worker Policy**: `vite-plugin-pwa` precaches the app shell (`HTML/JS/CSS/icons`) and explicitly marks `/api/*` as `NetworkOnly` so the ~1 GB audio stream is **never** cached or downloaded into browser storage.

2. **Express Streaming & PDF Proxy (`server.ts`)**:
   - **`GET/HEAD /api/drive/stream/:fileId`**: Streams byte ranges directly from `https://www.googleapis.com/drive/v3/files/:fileId?alt=media` using Node streams (`Readable.fromWeb`) with `AbortController` cleanup when the listener seeks or pauses. Forwards `206 Partial Content`, `Content-Range`, `Accept-Ranges`, and `Content-Length` without buffering the 1 GB file in server memory.
   - **`GET /api/drive/range-check/:fileId`**: Probes `Range: bytes=0-1023` to verify `206 Partial Content` support before playback.
   - **`GET /api/drive/pdf/:fileId`**: Extracts text from your private companion PDF via `pdfjs-dist`, normalizes Devanagari/Latin Unicode, and detects chapter boundaries (`Chapter`, `अध्याय`, `भाग`, etc.).
   - **`GET /api/drive/alignment/:fileId`**: Parses real `.json` or `.vtt` alignment files for progressive, windowed word-by-word synchronized reading (`O(log N)` binary search).

---

## Why Direct Google Drive URLs Do Not Work

- Public/share URLs like `https://drive.google.com/file/d/.../view` return an HTML viewer page, not audio bytes.
- Download URLs like `https://drive.google.com/uc?export=download&id=...` **fail on ~1 GB files** because Google Drive serves an HTML virus-scan confirmation page for files over ~100 MB, and private files reject unauthenticated `<audio src>` requests.
- **Solution**: Our Express proxy authenticates using your OAuth token and proxies `drive/v3/files/{id}?alt=media` with `Range` headers.
- **Object-Storage Fallback**: If Google Drive temporarily throttles download quota (`403 downloadQuotaExceeded`) or refuses byte ranges during heavy seeking, upload the audio file to a private **Google Cloud Storage** bucket and supply a signed URL in `GCS_SIGNED_AUDIO_URL` (or in the in-app Drive Setup drawer).

---

## Configuration Placeholders

You can configure these either in `.env` (see `.env.example`), in `src/config/audiobookConfig.ts`, or directly inside the in-app **Drive Setup** drawer:

- `AUDIOBOOK_LANGUAGE`: `[AUDIOBOOK_LANGUAGE]` (e.g., `Hindi (hi)` or `English (en)`)
- `TARGET_DEVICE`: `[DEVICE]` (e.g., `Android / Mobile PWA`)
- `ACCESS_MODE`: `[PRIVATE_OR_PUBLIC]` (default: `Private`)
- `GOOGLE_DRIVE_FOLDER_ID`: `1-le8NzKYdjbS4Z3TTfuR6RPVU0wZ6JBh`
- `GOOGLE_DRIVE_AUDIO_FILE_ID`: `[GOOGLE_DRIVE_AUDIO_FILE_ID]`
- `GOOGLE_DRIVE_PDF_FILE_ID`: `[GOOGLE_DRIVE_PDF_FILE_ID]`

---

## Google Cloud & Firebase Setup Instructions

1. **Google Cloud Console**:
   - Open the provisioned Firebase/GCP project (`firebase-applet-config.json` -> `projectId`).
   - Enable the **Google Drive API** (`drive.googleapis.com`).
   - Under **APIs & Services -> OAuth consent screen**, add the scope `https://www.googleapis.com/auth/drive.readonly` and add your Google account email as a Test User (if the app is in Testing mode).
2. **Authorized Domains**:
   - In **Firebase Console -> Authentication -> Settings -> Authorized domains**, ensure your preview URL, `localhost`, and production Firebase Hosting domain are listed.

---

## Local Development

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`.

---

## Deploying to Firebase Hosting + Cloud Run

Because private Google Drive byte-range streaming requires the Express backend (`server.ts`), deploy the backend to **Cloud Run** and the static frontend (`dist/`) to **Firebase Hosting** (configured in `firebase.json`):

```bash
# 1. Build the Vite PWA frontend
npm run build

# 2. Deploy the Express streaming backend to Cloud Run
gcloud run deploy auralia-stream-proxy \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars NODE_ENV=production

# 3. Deploy static assets + /api/** rewrite to Firebase Hosting
firebase deploy --only hosting
```

---

## Generating Word-Level Synchronized Transcripts (20 Hours)

PDF files contain text only—never audio timestamps. Do not fabricate timestamps. To unlock Spotify-style word highlighting and tap-to-seek for a 20-hour Hindi or English audiobook, run the included chunked alignment script offline on a GPU machine:

```bash
pip install whisperx torch torchaudio
python scripts/align_audiobook.py \
  --audio path/to/audiobook.mp3 \
  --pdf path/to/companion.pdf \
  --language hi \
  --chunk-seconds 900 \
  --overlap-seconds 15 \
  --out-dir ./alignment_output
```

Upload the resulting `alignment_output/alignment.json` (or `alignment.vtt`) to your Google Drive folder and select it in **Drive Setup**, or load it directly from your device.

---

## Browser & Background Playback Limitations

- **Android Chrome (Installed PWA)**: Supports true background audio playback, lock-screen media notifications, and hardware play/pause/seek controls via the Media Session API.
- **iOS Safari**: Suspends background streams after prolonged pauses and restricts certain Media Session seek actions depending on iOS version.
- **OAuth Token Lifetime**: Google access tokens expire after ~1 hour. When expired, the app preserves your exact playback timestamp locally and prompts you for a 1-tap re-authentication.

---

## Features Requiring Connected Real Files

Until valid `[GOOGLE_DRIVE_AUDIO_FILE_ID]`, `[GOOGLE_DRIVE_PDF_FILE_ID]`, and optional alignment files are selected in **Drive Setup**:
- Live 206 byte-range audio streaming, duration probing, and scrub seeking cannot stream audio.
- PDF chapter extraction and paragraph reading will show the empty setup prompt.
- Word-level synchronized highlighting requires attaching a real `.json` or `.vtt` alignment file (without one, PDF text is honestly displayed as **Not Synchronized**).
