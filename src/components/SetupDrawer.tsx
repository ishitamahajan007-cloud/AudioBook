import React, { useState } from 'react';
import {
  CheckCircle2,
  FileAudio,
  FileJson,
  FileText,
  FolderOpen,
  LogOut,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import {
  extractDriveIdFromInput,
  isPlaceholderValue,
} from '../config/audiobookConfig';
import type { AudiobookConfig, DriveFileItem, RangeProbeResult } from '../types/audiobook';
import { formatBytes } from '../utils/transcriptParser';

interface SetupDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  config: AudiobookConfig;
  onUpdateConfig: (next: AudiobookConfig) => void;
  userEmail: string | null;
  onSignOut: () => void;
  onUploadLocalAlignment: (file: File) => void;
  rangeProbe: RangeProbeResult | null;
  onRunRangeProbe: () => void;
}

export const SetupDrawer: React.FC<SetupDrawerProps> = ({
  isOpen,
  onClose,
  config,
  onUpdateConfig,
  userEmail,
  onSignOut,
  onUploadLocalAlignment,
  rangeProbe,
  onRunRangeProbe,
}) => {
  const [draft, setDraft] = useState<AudiobookConfig>(config);
  const [folderFiles, setFolderFiles] = useState<DriveFileItem[]>([]);
  const [isListingFolder, setIsListingFolder] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);

  React.useEffect(() => {
    if (isOpen) setDraft(config);
  }, [config, isOpen]);

  if (!isOpen) return null;

  const handleBrowseFolder = async () => {
    const cleanFolderId = extractDriveIdFromInput(draft.folderId);
    if (!cleanFolderId || isPlaceholderValue(cleanFolderId)) {
      setFolderError('Enter a valid Google Drive folder ID or link first.');
      return;
    }

    setDraft((prev) => ({ ...prev, folderId: cleanFolderId }));
    setIsListingFolder(true);
    setFolderError(null);

    try {
      const res = await fetch(`/api/drive/folder/${encodeURIComponent(cleanFolderId)}`, {
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setFolderError(data.message || `Folder request failed (${res.status})`);
        setFolderFiles([]);
      } else {
        setFolderFiles(data.files || []);
        if ((data.files || []).length === 0) {
          setFolderError('Folder is empty or contains no readable files.');
        }
      }
    } catch {
      setFolderError('Network error while contacting Google Drive folder endpoint.');
    } finally {
      setIsListingFolder(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned: AudiobookConfig = {
      ...draft,
      folderId: extractDriveIdFromInput(draft.folderId),
      audioFileId: extractDriveIdFromInput(draft.audioFileId),
      pdfFileId: extractDriveIdFromInput(draft.pdfFileId),
      alignmentFileId: extractDriveIdFromInput(draft.alignmentFileId),
    };
    onUpdateConfig(cleaned);
    onClose();
  };

  const assignDriveFile = (file: DriveFileItem) => {
    if (file.kindCategory === 'audio') {
      setDraft((prev) => ({
        ...prev,
        audioFileId: file.id,
        title:
          prev.title === 'Personal Audiobook'
            ? file.name.replace(/\.[^.]+$/, '')
            : prev.title,
      }));
    } else if (file.kindCategory === 'pdf') {
      setDraft((prev) => ({ ...prev, pdfFileId: file.id }));
    } else if (file.kindCategory === 'alignment') {
      setDraft((prev) => ({ ...prev, alignmentFileId: file.id }));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Google Drive and developer configuration"
    >
      <div className="w-full sm:max-w-2xl max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-white/10 bg-[#131A16] text-[#F3EFE6] shadow-2xl overflow-hidden">
        <div className="sm:hidden w-10 h-1 rounded-full bg-white/20 mx-auto mt-3" />

        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/8">
          <div>
            <h2 className="font-serif text-xl font-medium">Drive Source &amp; Configuration</h2>
            <p className="text-xs text-[#A7A295] mt-0.5">
              {userEmail ? `Signed in as ${userEmail}` : 'Private Google Drive connection'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-[#A7A295] hover:bg-white/5 hover:text-[#F3EFE6]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close setup"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#A7A295] hover:bg-white/5 hover:text-[#F3EFE6]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-7">
          {/* Folder Browser */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#F3EFE6]">1. Browse Google Drive Folder</h3>
              <span className="text-xs text-[#A7A295]">Private files supported</span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={draft.folderId}
                onChange={(e) => setDraft((prev) => ({ ...prev, folderId: e.target.value }))}
                placeholder="Drive Folder ID or URL"
                className="flex-1 min-h-[44px] rounded-xl border border-white/12 bg-[#0D110F] px-3.5 py-2 text-sm text-[#F3EFE6] placeholder:text-[#A7A295]/50 focus:border-[#D4AF37] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleBrowseFolder}
                disabled={isListingFolder}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#D4AF37] px-4 py-2 text-sm font-semibold text-[#0D110F] hover:opacity-90 disabled:opacity-60 whitespace-nowrap"
              >
                <FolderOpen className="h-4 w-4" />
                <span>{isListingFolder ? 'Scanning…' : 'List Folder'}</span>
              </button>
            </div>

            {folderError && (
              <p className="text-xs text-amber-300 bg-amber-950/30 border border-amber-500/20 rounded-lg px-3 py-2">
                {folderError}
              </p>
            )}

            {folderFiles.length > 0 && (
              <div className="rounded-xl border border-white/10 bg-[#0D110F] divide-y divide-white/6 max-h-56 overflow-y-auto">
                {folderFiles.map((file) => {
                  const isSelected =
                    file.id === draft.audioFileId ||
                    file.id === draft.pdfFileId ||
                    file.id === draft.alignmentFileId;

                  const Icon =
                    file.kindCategory === 'audio'
                      ? FileAudio
                      : file.kindCategory === 'pdf'
                        ? FileText
                        : FileJson;

                  return (
                    <div
                      key={file.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon className="h-4 w-4 text-[#D4AF37] shrink-0" />
                        <div className="min-w-0">
                          <p className="truncate text-[#F3EFE6] text-xs sm:text-sm font-medium">
                            {file.name}
                          </p>
                          <p className="text-[11px] text-[#A7A295] tabular-nums">
                            {file.kindCategory} · {formatBytes(file.size) || 'Drive file'}
                          </p>
                        </div>
                      </div>
                      {file.kindCategory !== 'other' && (
                        <button
                          type="button"
                          onClick={() => assignDriveFile(file)}
                          className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium shrink-0 transition-colors ${
                            isSelected
                              ? 'bg-[#D4AF37]/20 text-[#D4AF37] border border-[#D4AF37]/40'
                              : 'bg-white/5 text-[#F3EFE6] hover:bg-white/10'
                          }`}
                        >
                          {isSelected ? 'Selected' : `Use as ${file.kindCategory}`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Developer IDs & Metadata */}
          <section className="space-y-4 pt-4 border-t border-white/8">
            <h3 className="text-sm font-semibold text-[#F3EFE6]">2. Developer File IDs &amp; Metadata</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <label className="space-y-1.5 text-xs">
                <span className="text-[#A7A295]">Audiobook Title</span>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                  className="w-full min-h-[42px] rounded-xl border border-white/12 bg-[#0D110F] px-3 py-2 text-sm text-[#F3EFE6] focus:border-[#D4AF37] focus:outline-none"
                />
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="text-[#A7A295]">Author / Narrator</span>
                <input
                  type="text"
                  value={draft.author}
                  onChange={(e) => setDraft((p) => ({ ...p, author: e.target.value }))}
                  className="w-full min-h-[42px] rounded-xl border border-white/12 bg-[#0D110F] px-3 py-2 text-sm text-[#F3EFE6] focus:border-[#D4AF37] focus:outline-none"
                />
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="text-[#A7A295]">Audiobook Language</span>
                <input
                  type="text"
                  value={draft.language}
                  onChange={(e) => setDraft((p) => ({ ...p, language: e.target.value }))}
                  placeholder="[AUDIOBOOK_LANGUAGE]"
                  className="w-full min-h-[42px] rounded-xl border border-white/12 bg-[#0D110F] px-3 py-2 text-sm text-[#F3EFE6] focus:border-[#D4AF37] focus:outline-none"
                />
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="text-[#A7A295]">Access Mode</span>
                <input
                  type="text"
                  value={draft.accessMode}
                  onChange={(e) => setDraft((p) => ({ ...p, accessMode: e.target.value }))}
                  placeholder="[PRIVATE_OR_PUBLIC]"
                  className="w-full min-h-[42px] rounded-xl border border-white/12 bg-[#0D110F] px-3 py-2 text-sm text-[#F3EFE6] focus:border-[#D4AF37] focus:outline-none"
                />
              </label>
            </div>

            <div className="space-y-3">
              <label className="block space-y-1.5 text-xs">
                <span className="text-[#A7A295]">Audio File ID (Google Drive ~1 GB file)</span>
                <input
                  type="text"
                  value={draft.audioFileId}
                  onChange={(e) => setDraft((p) => ({ ...p, audioFileId: e.target.value }))}
                  placeholder="[GOOGLE_DRIVE_AUDIO_FILE_ID]"
                  className="w-full min-h-[42px] font-mono rounded-xl border border-white/12 bg-[#0D110F] px-3 py-2 text-xs text-[#F3EFE6] focus:border-[#D4AF37] focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5 text-xs">
                <span className="text-[#A7A295]">Companion PDF File ID</span>
                <input
                  type="text"
                  value={draft.pdfFileId}
                  onChange={(e) => setDraft((p) => ({ ...p, pdfFileId: e.target.value }))}
                  placeholder="[GOOGLE_DRIVE_PDF_FILE_ID]"
                  className="w-full min-h-[42px] font-mono rounded-xl border border-white/12 bg-[#0D110F] px-3 py-2 text-xs text-[#F3EFE6] focus:border-[#D4AF37] focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5 text-xs">
                <span className="text-[#A7A295]">
                  Synchronized Alignment File ID (.json or .vtt in Drive, optional)
                </span>
                <input
                  type="text"
                  value={draft.alignmentFileId}
                  onChange={(e) => setDraft((p) => ({ ...p, alignmentFileId: e.target.value }))}
                  placeholder="Optional Drive File ID for WhisperX alignment JSON / WebVTT"
                  className="w-full min-h-[42px] font-mono rounded-xl border border-white/12 bg-[#0D110F] px-3 py-2 text-xs text-[#F3EFE6] focus:border-[#D4AF37] focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5 text-xs">
                <span className="text-[#A7A295]">
                  Cloud Storage Signed Fallback Stream URL (Optional — if Drive throttles ~1 GB range requests)
                </span>
                <input
                  type="url"
                  value={draft.fallbackStreamUrl}
                  onChange={(e) => setDraft((p) => ({ ...p, fallbackStreamUrl: e.target.value }))}
                  placeholder="https://storage.googleapis.com/..."
                  className="w-full min-h-[42px] font-mono rounded-xl border border-white/12 bg-[#0D110F] px-3 py-2 text-xs text-[#F3EFE6] focus:border-[#D4AF37] focus:outline-none"
                />
              </label>
            </div>
          </section>

          {/* Local Alignment Upload */}
          <section className="space-y-3 pt-4 border-t border-white/8">
            <h3 className="text-sm font-semibold text-[#F3EFE6]">
              3. Load Local Forced-Alignment File (.json / .vtt)
            </h3>
            <p className="text-xs text-[#A7A295] leading-relaxed">
              Generate compact word-level timestamps offline using <code className="text-[#F3EFE6]">scripts/align_audiobook.py</code> (WhisperX chunked alignment) and attach the resulting JSON or WebVTT file directly here or via Google Drive.
            </p>
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-white/12 bg-[#0D110F] px-4 py-2 text-xs font-medium text-[#F3EFE6] hover:border-[#D4AF37]/50">
              <Upload className="h-4 w-4 text-[#D4AF37]" />
              <span>Choose .json or .vtt from device</span>
              <input
                type="file"
                accept=".json,.vtt,application/json,text/vtt"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    onUploadLocalAlignment(file);
                    onClose();
                  }
                }}
              />
            </label>
          </section>

          {/* Streaming & Mobile Browser Diagnostics */}
          <section className="space-y-2.5 pt-4 border-t border-white/8 text-xs text-[#A7A295]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#F3EFE6]">Streaming &amp; Background Playback Notes</span>
              <button
                type="button"
                onClick={onRunRangeProbe}
                className="inline-flex items-center gap-1.5 text-[#D4AF37] hover:underline"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Probe 206 Range</span>
              </button>
            </div>
            {rangeProbe && (
              <div className="flex items-start gap-2 rounded-lg bg-[#0D110F] border border-white/8 p-3">
                <CheckCircle2
                  className={`h-4 w-4 shrink-0 mt-0.5 ${
                    rangeProbe.supported ? 'text-emerald-400' : 'text-[#D4AF37]'
                  }`}
                />
                <div className="space-y-0.5">
                  <p className="text-[#F3EFE6] font-medium">
                    HTTP {rangeProbe.status} · {rangeProbe.contentRange || 'No Content-Range'}
                  </p>
                  <p>{rangeProbe.note}</p>
                </div>
              </div>
            )}
            <p className="leading-relaxed">
              • Audio streams directly through the backend <code className="text-[#F3EFE6]">/api/drive/stream</code> proxy using <code className="text-[#F3EFE6]">preload=&quot;metadata&quot;</code>; the 1 GB file is never buffered into browser RAM or service worker cache.
            </p>
            <p className="leading-relaxed">
              • <strong className="text-[#F3EFE6]">Android Chrome PWA:</strong> Supports background playback and Media Session lock-screen controls reliably. <strong className="text-[#F3EFE6]">iOS Safari:</strong> Suspends background streams after long pauses or session expiry and requires re-tapping Play when the OAuth token expires (~1 hour).
            </p>
          </section>

          <div className="sticky bottom-0 flex items-center justify-end gap-3 pt-4 bg-[#131A16] border-t border-white/8">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-white/12 text-sm text-[#A7A295] hover:text-[#F3EFE6]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2 rounded-xl bg-[#D4AF37] text-sm font-semibold text-[#0D110F] hover:opacity-90"
            >
              Save &amp; Connect
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
