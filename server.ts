import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  parseAlignmentJsonToSegments,
  parseWebVttToSegments,
} from './src/utils/transcriptParser.ts';

// Configure PDF.js worker path cleanly for Node.js execution
pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
  path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs')
).href;

const PORT = Number(process.env.PORT || 3000);
const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;
const STREAM_COOKIE_NAME = 'auralia_stream_sid';
const SESSION_TTL_MS = 55 * 60 * 1000;

interface StreamSession {
  accessToken: string;
  email: string;
  displayName: string;
  expiresAt: number;
}

const streamSessions = new Map<string, StreamSession>();

// Periodically prune expired sessions from server memory
setInterval(() => {
  const now = Date.now();
  for (const [sid, session] of streamSessions.entries()) {
    if (session.expiresAt <= now) {
      streamSessions.delete(sid);
    }
  }
}, 5 * 60 * 1000).unref();

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const key = pair.slice(0, eqIdx).trim();
    const val = pair.slice(eqIdx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function getBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token.length > 0) return token;
  }
  return null;
}

function getSessionOrBearerToken(req: Request): string | null {
  const bearer = getBearerToken(req);
  if (bearer) return bearer;

  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[STREAM_COOKIE_NAME];
  if (!sid) return null;

  const session = streamSessions.get(sid);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    streamSessions.delete(sid);
    return null;
  }
  return session.accessToken;
}

function isValidDriveId(id: string | undefined): id is string {
  return Boolean(id && DRIVE_ID_REGEX.test(id));
}

function classifyDriveError(status: number, rawBody: string) {
  let parsedMessage = rawBody;
  let reason = '';
  try {
    const json = JSON.parse(rawBody);
    parsedMessage = json?.error?.message || rawBody;
    reason = json?.error?.errors?.[0]?.reason || '';
  } catch {
    // Keep raw text
  }

  if (status === 401) {
    return {
      status: 401,
      code: 'EXPIRED_SESSION',
      message: 'Your Google Drive access session has expired. Sign in again to resume from your exact timestamp.',
      detail: parsedMessage,
    };
  }
  if (status === 403) {
    const isQuota = reason.includes('downloadQuotaExceeded') || parsedMessage.toLowerCase().includes('quota');
    return {
      status: 403,
      code: 'PERMISSION_DENIED',
      message: isQuota
        ? 'Google Drive download quota was temporarily exceeded for this file. Consider using a Cloud Storage signed fallback URL.'
        : 'Permission denied by Google Drive. Ensure the signed-in Google account has read access to this private file.',
      detail: parsedMessage,
    };
  }
  if (status === 404) {
    return {
      status: 404,
      code: 'INVALID_LINK',
      message: 'The Google Drive file ID or folder ID could not be found. Verify the ID and ensure the file is not trashed.',
      detail: parsedMessage,
    };
  }
  return {
    status: status || 502,
    code: 'PLAYBACK_ERROR',
    message: `Google Drive returned an unexpected error (${status}).`,
    detail: parsedMessage,
  };
}

function normalizeText(input: string): string {
  return input
    .normalize('NFC')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/-\s*\n\s*/g, '')
    .trim();
}

const CHAPTER_HEADING_REGEX =
  /^(?:chapter|ch\.?|part|book|section|prologue|epilogue|introduction|अध्याय|भाग|प्रकरण|खंड|प्रस्तावना|उपसंहार)\b(?:\s*[:.\-–—]?\s*[\dIVXLCM०-९]+.*)?$/i;

interface ExtractedChapter {
  index: number;
  title: string;
  startPage: number;
  endPage: number;
  paragraphs: string[];
}

function extractChaptersFromPages(pages: Array<{ pageNumber: number; lines: string[] }>): ExtractedChapter[] {
  const chapters: ExtractedChapter[] = [];
  let current: ExtractedChapter = {
    index: 0,
    title: 'Opening & Introduction',
    startPage: 1,
    endPage: 1,
    paragraphs: [],
  };

  let pendingParagraph = '';

  const flushParagraph = () => {
    const cleaned = normalizeText(pendingParagraph);
    if (cleaned.length > 0) {
      current.paragraphs.push(cleaned);
    }
    pendingParagraph = '';
  };

  for (const page of pages) {
    current.endPage = page.pageNumber;
    for (const rawLine of page.lines) {
      const line = normalizeText(rawLine);
      if (!line) {
        flushParagraph();
        continue;
      }

      // Skip isolated page numbers
      if (/^\d{1,4}$/.test(line)) continue;

      if (line.length <= 90 && CHAPTER_HEADING_REGEX.test(line)) {
        flushParagraph();
        if (current.paragraphs.length > 0 || chapters.length > 0) {
          if (current.paragraphs.length > 0) {
            chapters.push(current);
          }
          current = {
            index: chapters.length,
            title: line,
            startPage: page.pageNumber,
            endPage: page.pageNumber,
            paragraphs: [],
          };
        } else {
          current.title = line;
          current.startPage = page.pageNumber;
        }
        continue;
      }

      if (pendingParagraph.length === 0) {
        pendingParagraph = line;
      } else {
        // Merge lines into paragraphs unless previous line ends cleanly on sentence boundary and looks short
        const endsSentence = /[.!?।॥]$/.test(pendingParagraph);
        if (endsSentence && pendingParagraph.length > 260) {
          flushParagraph();
          pendingParagraph = line;
        } else {
          pendingParagraph += ' ' + line;
        }
      }
    }
    flushParagraph();
  }

  flushParagraph();
  if (current.paragraphs.length > 0 || chapters.length === 0) {
    current.index = chapters.length;
    chapters.push(current);
  }

  return chapters;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Exchange client Firebase/Google OAuth Bearer token for an HttpOnly streaming cookie
  // so <audio> element range requests never expose tokens in URLs or localStorage.
  app.post('/api/auth/stream-session', async (req: Request, res: Response) => {
    const token = getBearerToken(req);
    if (!token) {
      res.status(401).json({ code: 'AUTHENTICATION', message: 'Missing Authorization Bearer token.' });
      return;
    }

    try {
      const aboutRes = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)', {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!aboutRes.ok) {
        const errBody = await aboutRes.text();
        const mapped = classifyDriveError(aboutRes.status, errBody);
        res.status(mapped.status).json(mapped);
        return;
      }

      const aboutData = (await aboutRes.json()) as {
        user?: { displayName?: string; emailAddress?: string };
      };

      const sid = crypto.randomBytes(32).toString('hex');
      streamSessions.set(sid, {
        accessToken: token,
        email: aboutData.user?.emailAddress || '',
        displayName: aboutData.user?.displayName || '',
        expiresAt: Date.now() + SESSION_TTL_MS,
      });

      const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
      res.cookie(STREAM_COOKIE_NAME, sid, {
        httpOnly: true,
        secure: isHttps,
        sameSite: isHttps ? 'none' : 'lax',
        partitioned: isHttps,
        maxAge: SESSION_TTL_MS,
        path: '/api',
      });

      res.json({
        ok: true,
        user: aboutData.user || null,
        serverConfig: {
          folderId: process.env.GOOGLE_DRIVE_FOLDER_ID || undefined,
          audioFileId: process.env.GOOGLE_DRIVE_AUDIO_FILE_ID || undefined,
          pdfFileId: process.env.GOOGLE_DRIVE_PDF_FILE_ID || undefined,
          alignmentFileId: process.env.GOOGLE_DRIVE_ALIGNMENT_FILE_ID || undefined,
          language: process.env.AUDIOBOOK_LANGUAGE || undefined,
          accessMode: process.env.ACCESS_MODE || undefined,
          fallbackStreamUrl: process.env.GCS_SIGNED_AUDIO_URL || undefined,
        },
      });
    } catch (error) {
      res.status(502).json({
        code: 'PLAYBACK_ERROR',
        message: 'Unable to verify Google Drive token.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/auth/logout-session', (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[STREAM_COOKIE_NAME];
    if (sid) {
      streamSessions.delete(sid);
    }
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.clearCookie(STREAM_COOKIE_NAME, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      partitioned: isHttps,
      path: '/api',
    });
    res.json({ ok: true });
  });

  // List files inside a Google Drive folder (read-only)
  app.get('/api/drive/folder/:folderId', async (req: Request, res: Response) => {
    const token = getSessionOrBearerToken(req);
    if (!token) {
      res.status(401).json({ code: 'EXPIRED_SESSION', message: 'Google Drive session expired. Please sign in again.' });
      return;
    }

    const folderId = req.params.folderId;
    if (!isValidDriveId(folderId)) {
      res.status(400).json({ code: 'INVALID_LINK', message: 'Invalid Google Drive folder ID format.' });
      return;
    }

    try {
      const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
      const fields = encodeURIComponent('files(id,name,mimeType,size,modifiedTime)');
      const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&orderBy=name&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true`;

      const driveRes = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!driveRes.ok) {
        const mapped = classifyDriveError(driveRes.status, await driveRes.text());
        res.status(mapped.status).json(mapped);
        return;
      }

      const data = (await driveRes.json()) as {
        files?: Array<{ id: string; name: string; mimeType: string; size?: string; modifiedTime?: string }>;
      };

      const files = (data.files || []).map((f) => {
        const lower = f.name.toLowerCase();
        let kindCategory: 'audio' | 'pdf' | 'alignment' | 'other' = 'other';
        if (
          f.mimeType.startsWith('audio/') ||
          /\.(mp3|m4a|m4b|aac|ogg|opus|wav|flac)$/.test(lower)
        ) {
          kindCategory = 'audio';
        } else if (f.mimeType === 'application/pdf' || lower.endsWith('.pdf')) {
          kindCategory = 'pdf';
        } else if (
          f.mimeType === 'application/json' ||
          f.mimeType === 'text/vtt' ||
          lower.endsWith('.json') ||
          lower.endsWith('.vtt')
        ) {
          kindCategory = 'alignment';
        }
        return { ...f, kindCategory };
      });

      res.json({ files });
    } catch (error) {
      res.status(502).json({
        code: 'PLAYBACK_ERROR',
        message: 'Failed to query Google Drive folder.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // Get metadata for a specific Drive file
  app.get('/api/drive/file/:fileId/meta', async (req: Request, res: Response) => {
    const token = getSessionOrBearerToken(req);
    if (!token) {
      res.status(401).json({ code: 'EXPIRED_SESSION', message: 'Authentication required.' });
      return;
    }

    const fileId = req.params.fileId;
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ code: 'INVALID_LINK', message: 'Invalid Google Drive file ID.' });
      return;
    }

    try {
      const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,capabilities(canDownload)&supportsAllDrives=true`;
      const driveRes = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!driveRes.ok) {
        const mapped = classifyDriveError(driveRes.status, await driveRes.text());
        res.status(mapped.status).json(mapped);
        return;
      }

      const meta = await driveRes.json();
      res.json(meta);
    } catch (error) {
      res.status(502).json({
        code: 'PLAYBACK_ERROR',
        message: 'Unable to fetch Drive file metadata.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // Probe whether Google Drive supports HTTP 206 Partial Content byte-range requests for this file
  app.get('/api/drive/range-check/:fileId', async (req: Request, res: Response) => {
    const token = getSessionOrBearerToken(req);
    if (!token) {
      res.status(401).json({ code: 'EXPIRED_SESSION', message: 'Authentication required.' });
      return;
    }

    const fileId = req.params.fileId;
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ code: 'INVALID_LINK', message: 'Invalid Google Drive file ID.' });
      return;
    }

    try {
      const controller = new AbortController();
      const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
      const upstream = await fetch(driveUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Range: 'bytes=0-1023',
        },
        signal: controller.signal,
      });

      // Immediately abort body download after inspecting headers
      controller.abort();

      if (!upstream.ok && upstream.status !== 206) {
        const mapped = classifyDriveError(upstream.status, await upstream.text().catch(() => ''));
        res.status(mapped.status).json(mapped);
        return;
      }

      const contentRange = upstream.headers.get('content-range');
      const acceptRanges = upstream.headers.get('accept-ranges');
      const contentLengthHeader = upstream.headers.get('content-length');
      const mimeType = upstream.headers.get('content-type');
      const supported = upstream.status === 206 && Boolean(contentRange);

      let totalSize: number | null = null;
      if (contentRange) {
        const match = contentRange.match(/\/(\d+)$/);
        if (match?.[1]) totalSize = Number(match[1]);
      } else if (contentLengthHeader) {
        totalSize = Number(contentLengthHeader);
      }

      res.json({
        supported,
        status: upstream.status,
        contentRange,
        acceptRanges,
        contentLength: totalSize,
        mimeType,
        note: supported
          ? 'Google Drive returned HTTP 206 Partial Content with Content-Range headers. Instant seeking is active.'
          : 'Google Drive returned HTTP 200 without byte-range slicing. Seeking large ~1 GB files may stall; use a Google Cloud Storage signed URL fallback for reliable seeking.',
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        res.status(502).json({ code: 'PLAYBACK_ERROR', message: 'Range check aborted prematurely.' });
        return;
      }
      res.status(502).json({
        code: 'PLAYBACK_ERROR',
        message: 'Failed to probe byte-range streaming support.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // Streaming proxy with HTTP Range support (206 Partial Content) — never buffers 1 GB in RAM
  const handleAudioStream = async (req: Request, res: Response) => {
    const token = getSessionOrBearerToken(req);
    if (!token) {
      res.status(401).json({ code: 'EXPIRED_SESSION', message: 'Stream session expired. Sign in again to continue.' });
      return;
    }

    const fileId = req.params.fileId;
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ code: 'INVALID_LINK', message: 'Invalid Google Drive audio file ID.' });
      return;
    }

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const controller = new AbortController();
    let clientClosed = false;

    req.on('close', () => {
      clientClosed = true;
      controller.abort();
    });

    try {
      const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
      const upstreamHeaders: Record<string, string> = {
        Authorization: `Bearer ${token}`,
      };
      if (rangeHeader) {
        upstreamHeaders.Range = rangeHeader;
      }

      const upstream = await fetch(driveUrl, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: upstreamHeaders,
        signal: controller.signal,
      });

      if (!upstream.ok && upstream.status !== 206) {
        const errBody = await upstream.text().catch(() => '');
        const mapped = classifyDriveError(upstream.status, errBody);
        if (!res.headersSent) {
          res.status(mapped.status).json(mapped);
        }
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
      const contentLength = upstream.headers.get('content-length');
      const contentRange = upstream.headers.get('content-range');
      const acceptRanges = upstream.headers.get('accept-ranges') || 'bytes';

      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Accept-Ranges', acceptRanges);
      res.setHeader('Cache-Control', 'no-store');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      if (contentRange) res.setHeader('Content-Range', contentRange);

      if (rangeHeader && upstream.status === 200 && !contentRange) {
        res.setHeader('X-Range-Support', 'unsupported');
      }

      if (req.method === 'HEAD' || !upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream);
      nodeStream.on('error', () => {
        if (!clientClosed && !res.writableEnded) {
          res.end();
        }
      });
      nodeStream.pipe(res);
    } catch (error) {
      if (clientClosed) return;
      if (!res.headersSent) {
        res.status(502).json({
          code: 'PLAYBACK_ERROR',
          message: 'Audio stream interrupted while contacting Google Drive.',
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  app.head('/api/drive/stream/:fileId', handleAudioStream);
  app.get('/api/drive/stream/:fileId', handleAudioStream);

  // Extract & normalize companion PDF text with chapter detection (Hindi & English)
  app.get('/api/drive/pdf/:fileId', async (req: Request, res: Response) => {
    const token = getSessionOrBearerToken(req);
    if (!token) {
      res.status(401).json({ code: 'EXPIRED_SESSION', message: 'Authentication required.' });
      return;
    }

    const fileId = req.params.fileId;
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ code: 'INVALID_LINK', message: 'Invalid Google Drive PDF file ID.' });
      return;
    }

    try {
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      if (!metaRes.ok) {
        const mapped = classifyDriveError(metaRes.status, await metaRes.text());
        res.status(mapped.status).json(mapped);
        return;
      }

      const meta = (await metaRes.json()) as { name?: string; mimeType?: string; size?: string };
      const sizeBytes = Number(meta.size || 0);
      if (sizeBytes > 75 * 1024 * 1024) {
        res.status(413).json({
          code: 'PLAYBACK_ERROR',
          message: 'Companion PDF exceeds 75 MB server parsing limit. Pre-extract text via the offline alignment script.',
        });
        return;
      }

      const pdfRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      if (!pdfRes.ok) {
        const mapped = classifyDriveError(pdfRes.status, await pdfRes.text());
        res.status(mapped.status).json(mapped);
        return;
      }

      const arrayBuffer = await pdfRes.arrayBuffer();
      const loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(arrayBuffer),
        useSystemFonts: true,
      });
      const pdfDoc = await loadingTask.promise;

      const pages: Array<{ pageNumber: number; lines: string[] }> = [];
      for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
        const page = await pdfDoc.getPage(pageNum);
        const textContent = await page.getTextContent();
        const lines: string[] = [];
        let currentLine = '';
        let lastY: number | null = null;

        for (const item of textContent.items) {
          if (!('str' in item)) continue;
          const y = Array.isArray(item.transform) ? item.transform[5] : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
            if (currentLine.trim()) lines.push(currentLine);
            currentLine = '';
            // Larger vertical gap indicates paragraph break
            if (Math.abs(y - lastY) > 18) {
              lines.push('');
            }
          }
          currentLine += item.str;
          if (item.hasEOL) {
            lines.push(currentLine);
            currentLine = '';
          }
          if (y !== null) lastY = y;
        }
        if (currentLine.trim()) lines.push(currentLine);
        pages.push({ pageNumber: pageNum, lines });
      }

      const chapters = extractChaptersFromPages(pages);
      res.json({
        fileName: meta.name || 'Audiobook Companion.pdf',
        pageCount: pdfDoc.numPages,
        chapters,
      });
    } catch (error) {
      res.status(502).json({
        code: 'PLAYBACK_ERROR',
        message: 'Failed to parse PDF text from Google Drive.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // Load real JSON or WebVTT forced-alignment transcript file from Google Drive
  app.get('/api/drive/alignment/:fileId', async (req: Request, res: Response) => {
    const token = getSessionOrBearerToken(req);
    if (!token) {
      res.status(401).json({ code: 'EXPIRED_SESSION', message: 'Authentication required.' });
      return;
    }

    const fileId = req.params.fileId;
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ code: 'INVALID_LINK', message: 'Invalid alignment file ID.' });
      return;
    }

    try {
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      if (!metaRes.ok) {
        const mapped = classifyDriveError(metaRes.status, await metaRes.text());
        res.status(mapped.status).json(mapped);
        return;
      }

      const meta = (await metaRes.json()) as { name?: string; mimeType?: string; size?: string };
      if (Number(meta.size || 0) > 45 * 1024 * 1024) {
        res.status(413).json({
          code: 'PLAYBACK_ERROR',
          message: 'Alignment file exceeds 45 MB limit. Export compact segment JSON or WebVTT.',
        });
        return;
      }

      const fileRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      if (!fileRes.ok) {
        const mapped = classifyDriveError(fileRes.status, await fileRes.text());
        res.status(mapped.status).json(mapped);
        return;
      }

      const rawText = await fileRes.text();
      const lowerName = (meta.name || '').toLowerCase();
      const isVtt = lowerName.endsWith('.vtt') || rawText.trimStart().startsWith('WEBVTT');
      const segments = isVtt
        ? parseWebVttToSegments(rawText)
        : parseAlignmentJsonToSegments(JSON.parse(rawText));

      if (segments.length === 0) {
        res.status(422).json({
          code: 'PLAYBACK_ERROR',
          message: 'Alignment file parsed cleanly but contained zero valid timestamped segments.',
        });
        return;
      }

      res.json({
        fileName: meta.name || 'alignment',
        segments,
      });
    } catch (error) {
      res.status(502).json({
        code: 'PLAYBACK_ERROR',
        message: 'Failed to parse alignment transcript file.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Auralia server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
