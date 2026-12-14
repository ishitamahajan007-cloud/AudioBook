import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Compass,
  Eye,
  EyeOff,
  FileText,
  SlidersHorizontal,
} from 'lucide-react';
import type { PdfChapter, TranscriptData, TranscriptSegment } from '../types/audiobook';
import { findActiveSegmentIndex, formatTime } from '../utils/transcriptParser';

interface TranscriptViewProps {
  transcript: TranscriptData | null;
  isLoadingTranscript: boolean;
  transcriptError: string | null;
  currentTime: number;
  isTextHidden: boolean;
  onToggleHideText: () => void;
  onSeekToTime: (seconds: number) => void;
  onOpenSetup: () => void;
  selectedPdfChapterIndex: number;
  onSelectPdfChapter: (index: number) => void;
}

const WINDOW_BEFORE = 14;
const WINDOW_AFTER = 24;

export const TranscriptView: React.FC<TranscriptViewProps> = ({
  transcript,
  isLoadingTranscript,
  transcriptError,
  currentTime,
  isTextHidden,
  onToggleHideText,
  onSeekToTime,
  onOpenSetup,
  selectedPdfChapterIndex,
  onSelectPdfChapter,
}) => {
  const [syncScrollEnabled, setSyncScrollEnabled] = useState(true);
  const [manualWindowOffset, setManualWindowOffset] = useState<number | null>(null);
  const activeLineRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const segments = transcript?.segments ?? [];
  const chapters = transcript?.chapters ?? [];

  const activeSegIndex = useMemo(() => {
    if (!transcript || transcript.mode !== 'synchronized' || segments.length === 0) return -1;
    return findActiveSegmentIndex(segments, currentTime);
  }, [currentTime, segments, transcript]);

  // Progressive segment windowing for 20-hour audiobooks
  const anchorIndex = useMemo(() => {
    if (segments.length === 0) return 0;
    if (!syncScrollEnabled && manualWindowOffset !== null) {
      return Math.max(0, Math.min(segments.length - 1, manualWindowOffset));
    }
    return activeSegIndex >= 0 ? activeSegIndex : 0;
  }, [activeSegIndex, manualWindowOffset, segments.length, syncScrollEnabled]);

  const windowStart = Math.max(0, anchorIndex - WINDOW_BEFORE);
  const windowEnd = Math.min(segments.length, anchorIndex + WINDOW_AFTER);
  const visibleSegments = useMemo(
    () => segments.slice(windowStart, windowEnd),
    [segments, windowEnd, windowStart],
  );

  // Active chapter info (from alignment segments or selected PDF chapter)
  const activeChapter: PdfChapter | undefined = useMemo(() => {
    if (chapters.length === 0) return undefined;
    if (transcript?.mode === 'synchronized' && activeSegIndex >= 0) {
      const seg = segments[activeSegIndex];
      const byIndex = chapters.find((c) => c.index === seg.chapterIndex);
      if (byIndex) return byIndex;
      const byTime = chapters.find(
        (c) =>
          c.startTime !== undefined &&
          c.endTime !== undefined &&
          currentTime >= c.startTime &&
          currentTime <= c.endTime,
      );
      if (byTime) return byTime;
    }
    return chapters[selectedPdfChapterIndex] || chapters[0];
  }, [activeSegIndex, chapters, currentTime, segments, selectedPdfChapterIndex, transcript?.mode]);

  const chapterProgress = useMemo(() => {
    if (!activeChapter || activeChapter.startTime === undefined || activeChapter.endTime === undefined) {
      return null;
    }
    const span = activeChapter.endTime - activeChapter.startTime;
    if (span <= 0) return null;
    const pct = ((currentTime - activeChapter.startTime) / span) * 100;
    return Math.max(0, Math.min(100, pct));
  }, [activeChapter, currentTime]);

  // Smooth auto-scroll to active spoken line when sync mode is on
  useEffect(() => {
    if (!syncScrollEnabled || isTextHidden || transcript?.mode !== 'synchronized') return;
    if (activeLineRef.current) {
      activeLineRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeSegIndex, isTextHidden, syncScrollEnabled, transcript?.mode]);

  const handleReturnToLive = () => {
    setManualWindowOffset(null);
    setSyncScrollEnabled(true);
    window.requestAnimationFrame(() => {
      activeLineRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  const renderSynchronizedLine = (seg: TranscriptSegment, globalIdx: number) => {
    const isActive = globalIdx === activeSegIndex;
    const distance = activeSegIndex >= 0 ? Math.abs(globalIdx - activeSegIndex) : 0;
    const opacityClass = isActive
      ? 'opacity-100'
      : distance <= 1
        ? 'opacity-70 hover:opacity-95'
        : distance <= 3
          ? 'opacity-45 hover:opacity-85'
          : 'opacity-25 hover:opacity-75';

    return (
      <div
        key={seg.id}
        ref={isActive ? activeLineRef : undefined}
        className={`group transition-opacity duration-300 py-2.5 px-3 rounded-xl cursor-pointer ${
          isActive ? 'bg-[#1A231E]/85' : 'hover:bg-white/[0.03]'
        } ${opacityClass}`}
        onClick={() => onSeekToTime(seg.start)}
      >
        <div className="flex items-baseline justify-between gap-4">
          <p
            className={`text-lg sm:text-xl leading-[1.65] tracking-[0.005em] transition-colors ${
              isActive ? 'font-medium text-[#F3EFE6]' : 'font-normal text-[#F3EFE6]/90'
            }`}
          >
            {seg.words && seg.words.length > 0
              ? seg.words.map((word, wIdx) => {
                  const wordActive =
                    isActive && currentTime >= word.start && currentTime <= word.end + 0.08;
                  const wordSpoken = isActive && currentTime > word.end + 0.08;

                  return (
                    <React.Fragment key={`${seg.id}-w-${wIdx}`}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSeekToTime(word.start);
                        }}
                        className={`inline text-left rounded px-0.5 transition-colors duration-150 ${
                          wordActive
                            ? 'text-[#D4AF37] bg-[#D4AF37]/15 font-semibold'
                            : wordSpoken
                              ? 'text-[#F3EFE6]'
                              : isActive
                                ? 'text-[#A7A295]'
                                : 'text-inherit hover:text-[#D4AF37]'
                        }`}
                      >
                        {word.text}
                      </button>{' '}
                    </React.Fragment>
                  );
                })
              : seg.text}
          </p>
          <span className="font-mono tabular-nums text-[11px] text-[#A7A295]/70 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
            {formatTime(seg.start)}
          </span>
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label="Synchronized transcript reader"
      className="flex flex-col h-full min-h-[400px] lg:min-h-[580px] rounded-2xl border border-white/8 bg-[#131A16]/90 overflow-hidden"
    >
      {/* Transcript Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-white/8 bg-[#131A16]">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs text-[#A7A295]">
            <span className="font-medium text-[#D4AF37] truncate">
              {activeChapter ? activeChapter.title : 'Transcript Reader'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="truncate">
              {transcript
                ? transcript.mode === 'synchronized'
                  ? 'Synchronized'
                  : 'Not Synchronized'
                : 'No Transcript'}
            </span>
          </div>
          {chapterProgress !== null && (
            <div className="mt-1.5 h-1 w-full max-w-xs rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-[#D4AF37] transition-[width] duration-300"
                style={{ width: `${chapterProgress}%` }}
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {transcript?.mode === 'synchronized' && !isTextHidden && (
            <div className="inline-flex items-center rounded-lg bg-[#0D110F] p-1 border border-white/8">
              <button
                type="button"
                onClick={handleReturnToLive}
                className={`min-h-[36px] px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  syncScrollEnabled
                    ? 'bg-[#1A231E] text-[#D4AF37]'
                    : 'text-[#A7A295] hover:text-[#F3EFE6]'
                }`}
              >
                Sync
              </button>
              <button
                type="button"
                onClick={() => {
                  setSyncScrollEnabled(false);
                  setManualWindowOffset(anchorIndex);
                }}
                className={`min-h-[36px] px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  !syncScrollEnabled
                    ? 'bg-[#1A231E] text-[#F3EFE6]'
                    : 'text-[#A7A295] hover:text-[#F3EFE6]'
                }`}
              >
                Manual
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onToggleHideText}
            aria-label={isTextHidden ? 'Show transcript text' : 'Hide transcript text'}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-[#A7A295] hover:bg-white/5 hover:text-[#F3EFE6] transition-colors whitespace-nowrap"
          >
            {isTextHidden ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
            <span>{isTextHidden ? 'Show Text' : 'Hide Text'}</span>
          </button>
        </div>
      </div>

      {/* Main Transcript Body */}
      <div
        ref={containerRef}
        onWheel={() => {
          if (syncScrollEnabled && transcript?.mode === 'synchronized') {
            setSyncScrollEnabled(false);
            setManualWindowOffset(anchorIndex);
          }
        }}
        onTouchMove={() => {
          if (syncScrollEnabled && transcript?.mode === 'synchronized') {
            setSyncScrollEnabled(false);
            setManualWindowOffset(anchorIndex);
          }
        }}
        className="relative flex-1 overflow-y-auto px-4 sm:px-6 py-6"
      >
        {isTextHidden ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center px-4">
            <BookOpen className="h-8 w-8 text-[#D4AF37]/70 mb-3" />
            <p className="font-serif text-xl text-[#F3EFE6]">Audio Focus Mode</p>
            <p className="mt-1.5 text-sm text-[#A7A295] max-w-sm">
              Transcript text is hidden so you can listen without distraction. Tap Show Text anytime to resume reading.
            </p>
          </div>
        ) : isLoadingTranscript ? (
          <div className="space-y-4 py-4">
            <div className="h-4 w-40 rounded bg-white/10 animate-pulse" />
            <div className="h-6 w-full rounded bg-white/8 animate-pulse" />
            <div className="h-6 w-5/6 rounded bg-white/8 animate-pulse" />
            <div className="h-6 w-4/5 rounded bg-white/8 animate-pulse" />
            <p className="text-xs text-[#A7A295] pt-2">
              Extracting chapters and normalizing text from Google Drive…
            </p>
          </div>
        ) : transcriptError ? (
          <div className="rounded-xl border border-amber-400/25 bg-amber-950/20 p-5 text-sm space-y-3">
            <div className="flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-[#D4AF37] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-medium text-[#F3EFE6]">Unable to load transcript</p>
                <p className="text-[#A7A295] leading-relaxed">{transcriptError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenSetup}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#0D110F]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Check Drive File IDs</span>
            </button>
          </div>
        ) : !transcript ? (
          <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center px-4">
            <FileText className="h-9 w-9 text-[#D4AF37]/80 mb-3" />
            <h2 className="font-serif text-2xl text-[#F3EFE6]">Connect your PDF or Alignment file</h2>
            <p className="mt-2 text-sm text-[#A7A295] max-w-md leading-relaxed">
              Select your companion PDF from Google Drive for chaptered reading, or attach a WhisperX JSON / WebVTT alignment file for word-by-word Spotify-style synchronized playback.
            </p>
            <button
              type="button"
              onClick={onOpenSetup}
              className="mt-5 min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#D4AF37] px-5 py-2.5 text-sm font-semibold text-[#0D110F] transition-opacity hover:opacity-90"
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span>Open Drive Setup</span>
            </button>
          </div>
        ) : transcript.mode === 'synchronized' ? (
          <div className="space-y-2 pb-16">
            {windowStart > 0 && (
              <div className="flex justify-center pb-2">
                <button
                  type="button"
                  onClick={() => {
                    setSyncScrollEnabled(false);
                    setManualWindowOffset(Math.max(0, windowStart - 15));
                  }}
                  className="min-h-[40px] px-4 py-1.5 text-xs font-medium text-[#A7A295] hover:text-[#F3EFE6] border border-white/10 rounded-lg"
                >
                  Load earlier lines ({windowStart} prior segments)
                </button>
              </div>
            )}

            {visibleSegments.map((seg, idx) => renderSynchronizedLine(seg, windowStart + idx))}

            {windowEnd < segments.length && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setSyncScrollEnabled(false);
                    setManualWindowOffset(Math.min(segments.length - 1, windowEnd + 15));
                  }}
                  className="min-h-[40px] px-4 py-1.5 text-xs font-medium text-[#A7A295] hover:text-[#F3EFE6] border border-white/10 rounded-lg"
                >
                  Load upcoming lines ({segments.length - windowEnd} remaining)
                </button>
              </div>
            )}

            {!syncScrollEnabled && (
              <div className="sticky bottom-3 flex justify-center pt-2">
                <button
                  type="button"
                  onClick={handleReturnToLive}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-full bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#0D110F] shadow-xl hover:opacity-95"
                >
                  <Compass className="h-3.5 w-3.5" />
                  <span>Jump to spoken line ({formatTime(currentTime)})</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          /* Honest Unsynchronized PDF Transcript Fallback */
          <div className="space-y-6 pb-8">
            <div className="rounded-xl border border-[#D4AF37]/25 bg-[#1A231E]/70 p-4 text-xs sm:text-sm text-[#A7A295] space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-[#F3EFE6]">
                  Readable Transcript · Not Synchronized
                </span>
                <button
                  type="button"
                  onClick={onOpenSetup}
                  className="text-xs font-medium text-[#D4AF37] underline underline-offset-4 hover:text-[#F3EFE6]"
                >
                  Attach .json / .vtt alignment
                </button>
              </div>
              <p className="leading-relaxed">
                Extracted directly from <span className="text-[#F3EFE6]">{transcript.sourceName}</span>. PDF files do not contain audio timestamps; run the chunked WhisperX pipeline to unlock word-level highlighting and tap-to-seek.
              </p>
            </div>

            {chapters.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {chapters.map((ch) => (
                  <button
                    key={ch.index}
                    type="button"
                    onClick={() => onSelectPdfChapter(ch.index)}
                    className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      ch.index === (activeChapter?.index ?? 0)
                        ? 'bg-[#D4AF37] text-[#0D110F]'
                        : 'bg-[#1A231E] text-[#A7A295] hover:text-[#F3EFE6]'
                    }`}
                  >
                    {ch.title}
                  </button>
                ))}
              </div>
            )}

            {activeChapter && (
              <article className="space-y-4">
                <div className="flex items-baseline justify-between gap-4 border-b border-white/8 pb-3">
                  <h3 className="font-serif text-xl sm:text-2xl text-[#F3EFE6]">
                    {activeChapter.title}
                  </h3>
                  <span className="text-xs text-[#A7A295] tabular-nums whitespace-nowrap">
                    pp. {activeChapter.startPage}–{activeChapter.endPage}
                  </span>
                </div>

                <div className="space-y-4 text-base sm:text-[17px] leading-[1.78] text-[#F3EFE6]/90 max-w-[68ch]">
                  {activeChapter.paragraphs.map((para, pIdx) => (
                    <p key={`${activeChapter.index}-p-${pIdx}`}>{para}</p>
                  ))}
                </div>
              </article>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
