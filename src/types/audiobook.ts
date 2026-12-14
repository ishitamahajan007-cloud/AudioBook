export type PlaybackSpeed = 0.75 | 1 | 1.25 | 1.5 | 1.75 | 2;

export type SleepTimerMode = 'off' | '15' | '30' | '45' | '60' | 'chapter';

export type PlayerErrorState =
  | null
  | {
      code:
        | 'AUTHENTICATION'
        | 'PERMISSION_DENIED'
        | 'OFFLINE'
        | 'EXPIRED_SESSION'
        | 'INVALID_LINK'
        | 'UNSUPPORTED_RANGE'
        | 'PLAYBACK_ERROR';
      title: string;
      message: string;
      detail?: string;
    };

export interface AudiobookConfig {
  title: string;
  author: string;
  narrator: string;
  language: string;
  targetDevice: string;
  accessMode: string;
  folderId: string;
  audioFileId: string;
  pdfFileId: string;
  alignmentFileId: string;
  fallbackStreamUrl: string;
  coverArtUrl: string;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  kindCategory: 'audio' | 'pdf' | 'alignment' | 'other';
}

export interface RangeProbeResult {
  supported: boolean;
  status: number;
  contentRange: string | null;
  acceptRanges: string | null;
  contentLength: number | null;
  mimeType: string | null;
  note: string;
}

export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
}

export interface TranscriptSegment {
  id: string;
  chapterIndex: number;
  start: number;
  end: number;
  text: string;
  words?: TranscriptWord[];
}

export interface PdfChapter {
  index: number;
  title: string;
  startPage: number;
  endPage: number;
  startTime?: number;
  endTime?: number;
  paragraphs: string[];
}

export interface TranscriptData {
  mode: 'synchronized' | 'unsynchronized';
  sourceName: string;
  language: string;
  chapters: PdfChapter[];
  segments: TranscriptSegment[];
  totalDurationHint?: number;
}

export interface PersistedPlaybackState {
  fileId: string;
  position: number;
  duration: number;
  speed: PlaybackSpeed;
  volume: number;
  muted: boolean;
  updatedAt: number;
}
