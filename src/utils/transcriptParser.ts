import type { TranscriptSegment, TranscriptWord } from '../types/audiobook';

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const totalSec = Math.floor(seconds);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytesInput: string | number | undefined): string {
  const bytes = typeof bytesInput === 'string' ? Number(bytesInput) : bytesInput;
  if (!bytes || !Number.isFinite(bytes)) return '';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function parseVttTimestamp(ts: string): number {
  const clean = ts.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(clean) || 0;
}

export function parseWebVttToSegments(vttText: string): TranscriptSegment[] {
  const normalized = vttText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const segments: TranscriptSegment[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue;

    let timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;

    const [startRaw, endRaw] = lines[timeLineIdx].split('-->').map((s) => s.trim().split(/\s+/)[0]);
    const start = parseVttTimestamp(startRaw);
    const end = parseVttTimestamp(endRaw);
    const textLines = lines.slice(timeLineIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (!textLines) continue;

    segments.push({
      id: `vtt-${segments.length}`,
      chapterIndex: 0,
      start,
      end: Math.max(end, start + 0.1),
      text: textLines,
    });
  }

  return segments;
}

interface RawWordLike {
  word?: string;
  text?: string;
  w?: string;
  start?: number;
  s?: number;
  end?: number;
  e?: number;
}

interface RawSegmentLike {
  id?: string | number;
  chapterIndex?: number;
  chapter?: number;
  start?: number;
  s?: number;
  end?: number;
  e?: number;
  text?: string;
  t?: string;
  words?: RawWordLike[];
}

export function parseAlignmentJsonToSegments(rawJson: unknown): TranscriptSegment[] {
  const obj = rawJson as { segments?: RawSegmentLike[]; cues?: RawSegmentLike[] } | RawSegmentLike[];
  const rawList: RawSegmentLike[] = Array.isArray(obj)
    ? obj
    : Array.isArray(obj?.segments)
      ? obj.segments
      : Array.isArray(obj?.cues)
        ? obj.cues
        : [];

  const segments: TranscriptSegment[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    const start = Number(item.start ?? item.s);
    const end = Number(item.end ?? item.e);
    const text = String(item.text ?? item.t ?? '').trim();
    if (!Number.isFinite(start) || !Number.isFinite(end) || !text) continue;

    let words: TranscriptWord[] | undefined;
    if (Array.isArray(item.words) && item.words.length > 0) {
      words = item.words
        .map((w) => {
          const wt = String(w.word ?? w.text ?? w.w ?? '').trim();
          const ws = Number(w.start ?? w.s);
          const we = Number(w.end ?? w.e);
          if (!wt || !Number.isFinite(ws) || !Number.isFinite(we)) return null;
          return { text: wt, start: ws, end: Math.max(we, ws + 0.05) };
        })
        .filter((w): w is TranscriptWord => w !== null);
    }

    segments.push({
      id: String(item.id ?? `seg-${i}`),
      chapterIndex: Number.isFinite(item.chapterIndex)
        ? Number(item.chapterIndex)
        : Number.isFinite(item.chapter)
          ? Number(item.chapter)
          : 0,
      start,
      end: Math.max(end, start + 0.1),
      text,
      words: words && words.length > 0 ? words : undefined,
    });
  }

  return segments.sort((a, b) => a.start - b.start);
}

/**
 * Binary search for active segment at currentTime in O(log N) for 20-hour transcripts.
 */
export function findActiveSegmentIndex(segments: TranscriptSegment[], currentTime: number): number {
  if (segments.length === 0) return -1;
  let low = 0;
  let high = segments.length - 1;
  let best = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const seg = segments[mid];
    if (currentTime >= seg.start && currentTime <= seg.end) {
      return mid;
    }
    if (currentTime < seg.start) {
      high = mid - 1;
    } else {
      best = mid;
      low = mid + 1;
    }
  }

  return best;
}
