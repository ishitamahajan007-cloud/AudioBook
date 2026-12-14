import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { ChapterDrawer } from './components/ChapterDrawer';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SetupDrawer } from './components/SetupDrawer';
import { SignedOutLanding } from './components/SignedOutLanding';
import { TranscriptView } from './components/TranscriptView';
import {
  isPlaceholderValue,
  loadSavedConfig,
  saveConfig,
} from './config/audiobookConfig';
import { useAudiobookPlayer } from './hooks/useAudiobookPlayer';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  clearInMemoryAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './services/firebaseAuth';
import type {
  AudiobookConfig,
  PdfChapter,
  PlaybackSpeed,
  SleepTimerMode,
  TranscriptData,
} from './types/audiobook';
import {
  findActiveSegmentIndex,
  formatTime,
  parseAlignmentJsonToSegments,
  parseWebVttToSegments,
} from './utils/transcriptParser';

const SPEED_OPTIONS: PlaybackSpeed[] = [0.75, 1, 1.25, 1.5, 1.75, 2];
const SLEEP_OPTIONS: Array<{ value: SleepTimerMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: '15', label: '15 min' },
  { value: '30', label: '30 min' },
  { value: '45', label: '45 min' },
  { value: '60', label: '60 min' },
  { value: 'chapter', label: 'End of chapter' },
];

export default function App() {
  const isOnline = useOnlineStatus();

  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [config, setConfig] = useState<AudiobookConfig>(() => loadSavedConfig());
  const [isSetupOpen, setIsSetupOpen] = useState(false);
  const [isChaptersOpen, setIsChaptersOpen] = useState(false);
  const [isTextHidden, setIsTextHidden] = useState(false);

  const [transcript, setTranscript] = useState<TranscriptData | null>(null);
  const [isLoadingTranscript, setIsLoadingTranscript] = useState(false);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [selectedPdfChapterIndex, setSelectedPdfChapterIndex] = useState(0);
  const [coverFailed, setCoverFailed] = useState(false);

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser) => {
        setUser(signedInUser);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      },
    );
    return unsubscribe;
  }, []);

  const handleSignIn = useCallback(async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      const session = await googleSignIn();
      setUser(session.user);
      setNeedsAuth(false);

      if (session.serverConfig) {
        setConfig((prev) => {
          const merged: AudiobookConfig = {
            ...prev,
            folderId:
              isPlaceholderValue(prev.folderId) && session.serverConfig?.folderId
                ? session.serverConfig.folderId
                : prev.folderId,
            audioFileId:
              isPlaceholderValue(prev.audioFileId) && session.serverConfig?.audioFileId
                ? session.serverConfig.audioFileId
                : prev.audioFileId,
            pdfFileId:
              isPlaceholderValue(prev.pdfFileId) && session.serverConfig?.pdfFileId
                ? session.serverConfig.pdfFileId
                : prev.pdfFileId,
            alignmentFileId:
              !prev.alignmentFileId && session.serverConfig?.alignmentFileId
                ? session.serverConfig.alignmentFileId
                : prev.alignmentFileId,
            language:
              isPlaceholderValue(prev.language) && session.serverConfig?.language
                ? session.serverConfig.language
                : prev.language,
            accessMode:
              isPlaceholderValue(prev.accessMode) && session.serverConfig?.accessMode
                ? session.serverConfig.accessMode
                : prev.accessMode,
            fallbackStreamUrl:
              !prev.fallbackStreamUrl && session.serverConfig?.fallbackStreamUrl
                ? session.serverConfig.fallbackStreamUrl
                : prev.fallbackStreamUrl,
          };
          saveConfig(merged);
          return merged;
        });
      }
    } catch (err) {
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'Google sign-in was cancelled or blocked. Please allow pop-ups and try again.',
      );
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    await logout();
    setUser(null);
    setNeedsAuth(true);
    setIsSetupOpen(false);
    setTranscript(null);
  }, []);

  const handleSessionExpired = useCallback(() => {
    clearInMemoryAccessToken();
  }, []);

  const handleUpdateConfig = useCallback((next: AudiobookConfig) => {
    setConfig(next);
    saveConfig(next);
  }, []);

  // Load real PDF text and/or alignment JSON/WebVTT from Google Drive
  useEffect(() => {
    if (needsAuth || !isOnline) return;

    const hasAlignment = !isPlaceholderValue(config.alignmentFileId);
    const hasPdf = !isPlaceholderValue(config.pdfFileId);

    if (!hasAlignment && !hasPdf) {
      setTranscript(null);
      setTranscriptError(null);
      return;
    }

    let cancelled = false;
    const loadSources = async () => {
      setIsLoadingTranscript(true);
      setTranscriptError(null);

      try {
        let loadedChapters: PdfChapter[] = [];
        let pdfName = '';

        if (hasPdf) {
          const pdfRes = await fetch(`/api/drive/pdf/${encodeURIComponent(config.pdfFileId)}`, {
            credentials: 'include',
          });
          if (!pdfRes.ok) {
            const errJson = await pdfRes.json().catch(() => ({}));
            throw new Error(errJson.message || `Unable to extract PDF (${pdfRes.status}).`);
          }
          const pdfPayload = await pdfRes.json();
          loadedChapters = pdfPayload.chapters || [];
          pdfName = pdfPayload.fileName || 'Companion PDF';
        }

        if (hasAlignment) {
          const alignRes = await fetch(
            `/api/drive/alignment/${encodeURIComponent(config.alignmentFileId)}`,
            { credentials: 'include' },
          );
          if (!alignRes.ok) {
            const errJson = await alignRes.json().catch(() => ({}));
            throw new Error(errJson.message || `Unable to load alignment file (${alignRes.status}).`);
          }
          const alignPayload = await alignRes.json();
          if (cancelled) return;

          const segments = alignPayload.segments || [];
          // Derive chapter boundaries if alignment includes chapterIndex
          const chapterMap = new Map<number, { start: number; end: number }>();
          for (const seg of segments) {
            const existing = chapterMap.get(seg.chapterIndex);
            if (!existing) {
              chapterMap.set(seg.chapterIndex, { start: seg.start, end: seg.end });
            } else {
              existing.start = Math.min(existing.start, seg.start);
              existing.end = Math.max(existing.end, seg.end);
            }
          }

          const enrichedChapters: PdfChapter[] =
            loadedChapters.length > 0
              ? loadedChapters.map((ch) => ({
                  ...ch,
                  startTime: chapterMap.get(ch.index)?.start,
                  endTime: chapterMap.get(ch.index)?.end,
                }))
              : Array.from(chapterMap.entries()).map(([idx, bounds]) => ({
                  index: idx,
                  title: `Chapter ${idx + 1}`,
                  startPage: 1,
                  endPage: 1,
                  startTime: bounds.start,
                  endTime: bounds.end,
                  paragraphs: [],
                }));

          setTranscript({
            mode: 'synchronized',
            sourceName: alignPayload.fileName || 'Alignment File',
            language: config.language,
            chapters: enrichedChapters,
            segments,
          });
        } else if (loadedChapters.length > 0) {
          if (cancelled) return;
          setTranscript({
            mode: 'unsynchronized',
            sourceName: pdfName,
            language: config.language,
            chapters: loadedChapters,
            segments: [],
          });
          setSelectedPdfChapterIndex(0);
        }
      } catch (err) {
        if (!cancelled) {
          setTranscriptError(err instanceof Error ? err.message : 'Failed to load transcript.');
        }
      } finally {
        if (!cancelled) {
          setIsLoadingTranscript(false);
        }
      }
    };

    void loadSources();
    return () => {
      cancelled = true;
    };
  }, [config.alignmentFileId, config.language, config.pdfFileId, isOnline, needsAuth]);

  const handleUploadLocalAlignment = useCallback(
    async (file: File) => {
      setIsLoadingTranscript(true);
      setTranscriptError(null);
      try {
        const text = await file.text();
        const isVtt = file.name.toLowerCase().endsWith('.vtt') || text.trimStart().startsWith('WEBVTT');
        const segments = isVtt
          ? parseWebVttToSegments(text)
          : parseAlignmentJsonToSegments(JSON.parse(text));

        if (segments.length === 0) {
          throw new Error('The uploaded file did not contain valid timestamped segments.');
        }

        const chapterMap = new Map<number, { start: number; end: number }>();
        for (const seg of segments) {
          const cur = chapterMap.get(seg.chapterIndex);
          if (!cur) chapterMap.set(seg.chapterIndex, { start: seg.start, end: seg.end });
          else {
            cur.start = Math.min(cur.start, seg.start);
            cur.end = Math.max(cur.end, seg.end);
          }
        }

        setTranscript((prev) => ({
          mode: 'synchronized',
          sourceName: file.name,
          language: config.language,
          chapters:
            prev?.chapters && prev.chapters.length > 0
              ? prev.chapters.map((ch) => ({
                  ...ch,
                  startTime: chapterMap.get(ch.index)?.start,
                  endTime: chapterMap.get(ch.index)?.end,
                }))
              : Array.from(chapterMap.entries()).map(([idx, bounds]) => ({
                  index: idx,
                  title: `Chapter ${idx + 1}`,
                  startPage: 1,
                  endPage: 1,
                  startTime: bounds.start,
                  endTime: bounds.end,
                  paragraphs: [],
                })),
          segments,
        }));
      } catch (err) {
        setTranscriptError(err instanceof Error ? err.message : 'Invalid alignment file.');
      } finally {
        setIsLoadingTranscript(false);
      }
    },
    [config.language],
  );

  const activeChapter = useMemo(() => {
    const chapters = transcript?.chapters ?? [];
    if (chapters.length === 0) return undefined;
    if (transcript?.mode === 'synchronized') {
      const segs = transcript.segments;
      const idx = findActiveSegmentIndex(segs, 0);
      if (idx >= 0) {
        const found = chapters.find((c) => c.index === segs[idx].chapterIndex);
        if (found) return found;
      }
    }
    return chapters[selectedPdfChapterIndex] || chapters[0];
  }, [selectedPdfChapterIndex, transcript]);

  const player = useAudiobookPlayer({
    config,
    isAuthenticated: !needsAuth,
    isOnline,
    activeChapterEndTime: activeChapter?.endTime,
    onSessionExpired: handleSessionExpired,
    onPreviousChapter: () => {
      const chapters = transcript?.chapters ?? [];
      if (chapters.length === 0) return;
      const prevIdx = Math.max(0, selectedPdfChapterIndex - 1);
      setSelectedPdfChapterIndex(prevIdx);
      const target = chapters[prevIdx];
      if (target?.startTime !== undefined) player.seekTo(target.startTime);
    },
    onNextChapter: () => {
      const chapters = transcript?.chapters ?? [];
      if (chapters.length === 0) return;
      const nextIdx = Math.min(chapters.length - 1, selectedPdfChapterIndex + 1);
      setSelectedPdfChapterIndex(nextIdx);
      const target = chapters[nextIdx];
      if (target?.startTime !== undefined) player.seekTo(target.startTime);
    },
  });

  // Compute current chapter live based on player.currentTime when synchronized
  const currentChapterLive = useMemo(() => {
    const chapters = transcript?.chapters ?? [];
    if (chapters.length === 0) return undefined;
    if (transcript?.mode === 'synchronized') {
      const segIdx = findActiveSegmentIndex(transcript.segments, player.currentTime);
      if (segIdx >= 0) {
        const seg = transcript.segments[segIdx];
        const byIdx = chapters.find((c) => c.index === seg.chapterIndex);
        if (byIdx) return byIdx;
      }
      const byTime = chapters.find(
        (c) =>
          c.startTime !== undefined &&
          c.endTime !== undefined &&
          player.currentTime >= c.startTime &&
          player.currentTime <= c.endTime,
      );
      if (byTime) return byTime;
    }
    return chapters[selectedPdfChapterIndex] || chapters[0];
  }, [player.currentTime, selectedPdfChapterIndex, transcript]);

  const handleSelectChapter = (chapter: PdfChapter) => {
    setSelectedPdfChapterIndex(chapter.index);
    if (transcript?.mode === 'synchronized' && chapter.startTime !== undefined) {
      player.seekTo(chapter.startTime);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="min-h-dvh bg-[#0D110F] text-[#F3EFE6] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-7 w-7 text-[#D4AF37] animate-spin" />
          <p className="text-sm text-[#A7A295]">Restoring session…</p>
        </div>
      </div>
    );
  }

  if (needsAuth) {
    return (
      <SignedOutLanding
        coverArtUrl={config.coverArtUrl}
        title={config.title}
        onSignIn={() => void handleSignIn()}
        isSigningIn={isSigningIn}
        notice={authNotice}
      />
    );
  }

  const remainingTime = Math.max(0, player.duration - player.currentTime);
  const progressPct =
    player.duration > 0 ? Math.min(100, (player.currentTime / player.duration) * 100) : 0;

  return (
    <div className="min-h-dvh bg-[#0D110F] text-[#F3EFE6] flex flex-col">
      {/* Three-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-8 border-b border-white/8 bg-[#0D110F]/90 backdrop-blur-md flex items-center justify-between gap-4">
        <span className="font-serif text-xl font-semibold tracking-tight text-[#F3EFE6] whitespace-nowrap shrink-0">
          Auralia
        </span>

        <nav className="flex items-center gap-5 text-sm font-medium text-[#A7A295]">
          <button
            type="button"
            onClick={() => setIsChaptersOpen(true)}
            className="min-h-[44px] inline-flex items-center gap-1.5 hover:text-[#F3EFE6] transition-colors whitespace-nowrap shrink-0"
          >
            <BookOpen className="h-4 w-4 text-[#D4AF37]" />
            <span>Chapters</span>
          </button>
          <button
            type="button"
            onClick={() => setIsSetupOpen(true)}
            className="min-h-[44px] inline-flex items-center gap-1.5 hover:text-[#F3EFE6] transition-colors whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="h-4 w-4 text-[#D4AF37]" />
            <span>Drive Setup</span>
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
        </div>
      </header>

      {/* Connectivity / Error / Resume Notices */}
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-8 pt-4 space-y-3">
        {!isOnline && (
          <div className="flex items-center gap-3 rounded-xl border border-amber-400/30 bg-amber-950/25 px-4 py-3 text-xs sm:text-sm text-[#F3EFE6]">
            <WifiOff className="h-4 w-4 text-[#D4AF37] shrink-0" />
            <span>Offline — streaming paused. Your playback timestamp and speed are saved locally.</span>
          </div>
        )}

        {player.playerError && (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-[#1A231E] px-4 py-3.5 text-sm"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-[#D4AF37] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-[#F3EFE6]">{player.playerError.title}</p>
                <p className="text-xs sm:text-sm text-[#A7A295] mt-0.5 leading-relaxed">
                  {player.playerError.message}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {player.playerError.code === 'EXPIRED_SESSION' ? (
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  className="min-h-[40px] rounded-lg bg-[#D4AF37] px-3.5 py-1.5 text-xs font-semibold text-[#0D110F]"
                >
                  Re-authenticate
                </button>
              ) : (
                <button
                  type="button"
                  onClick={player.retryStream}
                  className="min-h-[40px] rounded-lg border border-white/15 px-3.5 py-1.5 text-xs font-medium text-[#F3EFE6] hover:bg-white/5"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsSetupOpen(true)}
                className="min-h-[40px] rounded-lg border border-white/15 px-3.5 py-1.5 text-xs font-medium text-[#A7A295] hover:text-[#F3EFE6]"
              >
                Config
              </button>
            </div>
          </div>
        )}

        {player.restoredFromSec !== null && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#131A16] px-4 py-2.5 text-xs text-[#A7A295]">
            <span>
              Restored last playback position at{' '}
              <strong className="font-mono tabular-nums text-[#F3EFE6]">
                {formatTime(player.restoredFromSec)}
              </strong>
            </span>
            <button
              type="button"
              onClick={player.dismissRestoredNotice}
              aria-label="Dismiss resume notice"
              className="flex min-h-[32px] min-w-[32px] items-center justify-center rounded-md hover:bg-white/5 text-[#A7A295]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Responsive Cinema & Reading Layout */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-8 py-5 sm:py-7 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Left Column: Artwork, Metadata, Scrub & Transport Controls */}
        <section
          aria-label="Audiobook player controls"
          className="lg:col-span-5 rounded-2xl border border-white/8 bg-gradient-to-b from-[#161F1A] to-[#111714] p-5 sm:p-6 space-y-6"
        >
          {/* Cover + Title */}
          <div className="flex items-center gap-4 sm:block sm:space-y-5">
            <div className="relative w-24 h-24 sm:w-full sm:max-w-[280px] sm:mx-auto aspect-square rounded-xl overflow-hidden border border-[#D4AF37]/20 bg-[#0D110F] shadow-xl shrink-0">
              {!coverFailed ? (
                <img
                  src={config.coverArtUrl}
                  alt={`${config.title} artwork`}
                  referrerPolicy="no-referrer"
                  onError={() => setCoverFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="h-full w-full flex flex-col items-center justify-center bg-gradient-to-br from-[#1A231E] to-[#0D110F] p-4 text-center">
                  <BookOpen className="h-8 w-8 text-[#D4AF37]" />
                </div>
              )}
            </div>

            <div className="min-w-0 sm:text-center space-y-1">
              <h1 className="font-serif text-xl sm:text-2xl font-medium text-[#F3EFE6] truncate">
                {config.title}
              </h1>
              <p className="text-sm text-[#A7A295] truncate">{config.author}</p>
              <p className="text-xs text-[#A7A295]/80 truncate">
                {currentChapterLive ? currentChapterLive.title : 'Full Recording'}
                <span aria-hidden="true"> · </span>
                <span>
                  {isPlaceholderValue(config.language) ? 'Language unset' : config.language}
                </span>
                <span aria-hidden="true"> · </span>
                <span>
                  {isPlaceholderValue(config.accessMode) ? 'Private Drive' : config.accessMode}
                </span>
              </p>
            </div>
          </div>

          {/* Prompt when Drive audio file ID placeholder hasn't been replaced yet */}
          {!player.hasValidAudioSource && (
            <div className="rounded-xl border border-[#D4AF37]/30 bg-[#0D110F]/80 p-4 space-y-3 text-sm">
              <p className="font-medium text-[#F3EFE6]">Connect your audiobook file</p>
              <p className="text-xs text-[#A7A295] leading-relaxed">
                Signed in as <span className="text-[#F3EFE6]">{user?.email}</span>. Open Drive Setup to pick the audio and PDF files from your folder or paste their file IDs.
              </p>
              <button
                type="button"
                onClick={() => setIsSetupOpen(true)}
                className="w-full min-h-[44px] rounded-xl bg-[#D4AF37] px-4 py-2 text-sm font-semibold text-[#0D110F] hover:opacity-90"
              >
                Select Audio &amp; PDF in Drive
              </button>
            </div>
          )}

          {/* Scrub Bar + Timestamps */}
          <div className="space-y-2">
            <div className="relative flex items-center">
              <input
                type="range"
                aria-label="Seek audiobook position"
                min={0}
                max={player.duration > 0 ? player.duration : 100}
                step={1}
                value={player.duration > 0 ? player.currentTime : 0}
                disabled={!player.hasValidAudioSource || player.duration <= 0}
                onChange={(e) => player.seekTo(Number(e.target.value))}
                style={{
                  background: `linear-gradient(to right, #D4AF37 ${progressPct}%, rgba(255,255,255,0.12) ${progressPct}%)`,
                }}
                className="auralia-range w-full h-1.5 rounded-full disabled:opacity-40"
              />
            </div>

            <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#A7A295]">
              <span>{formatTime(player.currentTime)}</span>
              <span className="text-[11px] font-sans text-[#D4AF37]">
                {player.isLoading
                  ? 'Loading metadata…'
                  : player.isBuffering
                    ? 'Buffering stream…'
                    : ''}
              </span>
              <span>
                {player.duration > 0 ? `-${formatTime(remainingTime)}` : '--:--'}
              </span>
            </div>
          </div>

          {/* Primary Transport Controls (-10s, -5s, Play/Pause, +5s, +10s) */}
          <div className="flex items-center justify-between gap-1 sm:gap-2">
            <button
              type="button"
              onClick={() => player.skipBy(-10)}
              disabled={!player.hasValidAudioSource}
              aria-label="Skip backward 10 seconds"
              className="flex flex-col items-center justify-center min-h-[48px] min-w-[48px] rounded-xl text-[#A7A295] hover:bg-white/5 hover:text-[#F3EFE6] disabled:opacity-40 transition-colors"
            >
              <RotateCcw className="h-5 w-5" />
              <span className="text-[10px] font-mono tabular-nums mt-0.5">-10s</span>
            </button>

            <button
              type="button"
              onClick={() => player.skipBy(-5)}
              disabled={!player.hasValidAudioSource}
              aria-label="Skip backward 5 seconds"
              className="flex flex-col items-center justify-center min-h-[48px] min-w-[48px] rounded-xl text-[#A7A295] hover:bg-white/5 hover:text-[#F3EFE6] disabled:opacity-40 transition-colors"
            >
              <RotateCcw className="h-4 w-4" />
              <span className="text-[10px] font-mono tabular-nums mt-0.5">-5s</span>
            </button>

            <button
              type="button"
              onClick={player.togglePlay}
              disabled={!player.hasValidAudioSource}
              aria-label={player.isPlaying ? 'Pause audiobook' : 'Play audiobook'}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-[#D4AF37] text-[#0D110F] shadow-lg shadow-[#D4AF37]/15 transition-transform active:scale-95 hover:brightness-105 disabled:opacity-40 shrink-0"
            >
              {player.isBuffering || player.isLoading ? (
                <Loader2 className="h-7 w-7 animate-spin" />
              ) : player.isPlaying ? (
                <Pause className="h-7 w-7 fill-current" />
              ) : (
                <Play className="h-7 w-7 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => player.skipBy(5)}
              disabled={!player.hasValidAudioSource}
              aria-label="Skip forward 5 seconds"
              className="flex flex-col items-center justify-center min-h-[48px] min-w-[48px] rounded-xl text-[#A7A295] hover:bg-white/5 hover:text-[#F3EFE6] disabled:opacity-40 transition-colors"
            >
              <RotateCw className="h-4 w-4" />
              <span className="text-[10px] font-mono tabular-nums mt-0.5">+5s</span>
            </button>

            <button
              type="button"
              onClick={() => player.skipBy(10)}
              disabled={!player.hasValidAudioSource}
              aria-label="Skip forward 10 seconds"
              className="flex flex-col items-center justify-center min-h-[48px] min-w-[48px] rounded-xl text-[#A7A295] hover:bg-white/5 hover:text-[#F3EFE6] disabled:opacity-40 transition-colors"
            >
              <RotateCw className="h-5 w-5" />
              <span className="text-[10px] font-mono tabular-nums mt-0.5">+10s</span>
            </button>
          </div>

          {/* Chapter Skip + Volume + Speed + Sleep Controls */}
          <div className="pt-4 border-t border-white/8 space-y-4">
            {/* Playback Speed */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-[#A7A295]">
                <span>Playback Speed</span>
                <span className="font-mono tabular-nums text-[#F3EFE6]">{player.speed}x</span>
              </div>
              <div className="grid grid-cols-6 gap-1 rounded-xl bg-[#0D110F] p-1 border border-white/6">
                {SPEED_OPTIONS.map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => player.setSpeed(spd)}
                    className={`min-h-[38px] rounded-lg text-xs font-mono tabular-nums transition-colors ${
                      player.speed === spd
                        ? 'bg-[#D4AF37] text-[#0D110F] font-semibold'
                        : 'text-[#A7A295] hover:text-[#F3EFE6]'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            </div>

            {/* Sleep Timer & Volume & Chapter Step */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#0D110F] px-3 min-h-[44px]">
                <span className="inline-flex items-center gap-1.5 text-xs text-[#A7A295] shrink-0">
                  <Clock className="h-3.5 w-3.5 text-[#D4AF37]" />
                  <span>
                    {player.sleepRemainingSec !== null
                      ? formatTime(player.sleepRemainingSec)
                      : 'Sleep'}
                  </span>
                </span>
                <select
                  aria-label="Sleep timer"
                  value={player.sleepTimer}
                  onChange={(e) => player.setSleepTimer(e.target.value as SleepTimerMode)}
                  className="bg-transparent text-xs font-medium text-[#F3EFE6] focus:outline-none cursor-pointer text-right"
                >
                  {SLEEP_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-[#131A16] text-[#F3EFE6]">
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-center gap-2 rounded-xl border border-white/8 bg-[#0D110F] px-3 min-h-[44px]">
                <button
                  type="button"
                  onClick={player.toggleMute}
                  aria-label={player.muted ? 'Unmute audio' : 'Mute audio'}
                  className="flex min-h-[36px] min-w-[36px] items-center justify-center text-[#A7A295] hover:text-[#F3EFE6]"
                >
                  {player.muted || player.volume === 0 ? (
                    <VolumeX className="h-4 w-4 text-[#D4AF37]" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-[#D4AF37]" />
                  )}
                </button>
                <input
                  type="range"
                  aria-label="Volume"
                  min={0}
                  max={1}
                  step={0.02}
                  value={player.muted ? 0 : player.volume}
                  onChange={(e) => player.setVolume(Number(e.target.value))}
                  style={{
                    background: `linear-gradient(to right, #D4AF37 ${(player.muted ? 0 : player.volume) * 100}%, rgba(255,255,255,0.12) ${(player.muted ? 0 : player.volume) * 100}%)`,
                  }}
                  className="auralia-range flex-1 h-1 rounded-full"
                />
              </div>
            </div>

            {transcript && transcript.chapters.length > 1 && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const idx = Math.max(0, (currentChapterLive?.index ?? 0) - 1);
                    const target = transcript.chapters[idx];
                    if (target) handleSelectChapter(target);
                  }}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-white/8 px-3 py-1.5 text-xs text-[#A7A295] hover:text-[#F3EFE6] hover:bg-white/5"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>Prev Chapter</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsChaptersOpen(true)}
                  className="text-xs text-[#D4AF37] hover:underline truncate max-w-[160px]"
                >
                  {currentChapterLive?.title || 'All Chapters'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const idx = Math.min(
                      transcript.chapters.length - 1,
                      (currentChapterLive?.index ?? 0) + 1,
                    );
                    const target = transcript.chapters[idx];
                    if (target) handleSelectChapter(target);
                  }}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-white/8 px-3 py-1.5 text-xs text-[#A7A295] hover:text-[#F3EFE6] hover:bg-white/5"
                >
                  <span>Next Chapter</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Prominent Synchronized Transcript Area */}
        <div className="lg:col-span-7">
          <TranscriptView
            transcript={transcript}
            isLoadingTranscript={isLoadingTranscript}
            transcriptError={transcriptError}
            currentTime={player.currentTime}
            isTextHidden={isTextHidden}
            onToggleHideText={() => setIsTextHidden((prev) => !prev)}
            onSeekToTime={(sec) => {
              player.seekTo(sec);
              if (!player.isPlaying) {
                void player.play();
              }
            }}
            onOpenSetup={() => setIsSetupOpen(true)}
            selectedPdfChapterIndex={selectedPdfChapterIndex}
            onSelectPdfChapter={(idx) => setSelectedPdfChapterIndex(idx)}
          />
        </div>
      </main>

      <ChapterDrawer
        isOpen={isChaptersOpen}
        onClose={() => setIsChaptersOpen(false)}
        chapters={transcript?.chapters ?? []}
        activeChapterIndex={currentChapterLive?.index ?? selectedPdfChapterIndex}
        isSynchronized={transcript?.mode === 'synchronized'}
        onSelectChapter={handleSelectChapter}
      />

      <SetupDrawer
        isOpen={isSetupOpen}
        onClose={() => setIsSetupOpen(false)}
        config={config}
        onUpdateConfig={handleUpdateConfig}
        userEmail={user?.email ?? null}
        onSignOut={() => void handleSignOut()}
        onUploadLocalAlignment={(file) => void handleUploadLocalAlignment(file)}
        rangeProbe={player.rangeProbe}
        onRunRangeProbe={() => void player.runRangeProbe()}
      />
    </div>
  );
}
