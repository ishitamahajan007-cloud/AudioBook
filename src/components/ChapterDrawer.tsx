import React from 'react';
import { BookOpen, X } from 'lucide-react';
import type { PdfChapter } from '../types/audiobook';
import { formatTime } from '../utils/transcriptParser';

interface ChapterDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  chapters: PdfChapter[];
  activeChapterIndex: number;
  isSynchronized: boolean;
  onSelectChapter: (chapter: PdfChapter) => void;
}

export const ChapterDrawer: React.FC<ChapterDrawerProps> = ({
  isOpen,
  onClose,
  chapters,
  activeChapterIndex,
  isSynchronized,
  onSelectChapter,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Chapter navigation"
    >
      <div className="w-full sm:max-w-lg max-h-[85dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-white/10 bg-[#131A16] text-[#F3EFE6] shadow-2xl overflow-hidden">
        <div className="sm:hidden w-10 h-1 rounded-full bg-white/20 mx-auto mt-3" />
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/8">
          <div className="flex items-center gap-2.5">
            <BookOpen className="h-5 w-5 text-[#D4AF37]" />
            <h2 className="font-serif text-xl font-medium">Chapters</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chapters"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#A7A295] hover:bg-white/5 hover:text-[#F3EFE6]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/6">
          {chapters.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-[#A7A295]">
              No chapters loaded yet. Connect your companion PDF or alignment JSON in Setup to browse chapters.
            </div>
          ) : (
            chapters.map((chapter) => {
              const isCurrent = chapter.index === activeChapterIndex;
              return (
                <button
                  key={chapter.index}
                  type="button"
                  onClick={() => {
                    onSelectChapter(chapter);
                    onClose();
                  }}
                  className={`w-full min-h-[56px] flex items-center justify-between gap-4 px-6 py-3.5 text-left transition-colors ${
                    isCurrent ? 'bg-[#1A231E] text-[#D4AF37]' : 'hover:bg-white/[0.03] text-[#F3EFE6]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{chapter.title}</p>
                    <p className="text-xs text-[#A7A295] mt-0.5 tabular-nums">
                      Pages {chapter.startPage}–{chapter.endPage} · {chapter.paragraphs.length} paragraphs
                    </p>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-[#A7A295] shrink-0">
                    {isSynchronized && chapter.startTime !== undefined
                      ? formatTime(chapter.startTime)
                      : 'Read'}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
