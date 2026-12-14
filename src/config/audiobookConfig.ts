import type { AudiobookConfig } from '../types/audiobook';

/**
 * Developer configuration & placeholders.
 * Replace placeholders here or in your server environment (.env),
 * or configure them directly inside the in-app Setup & Config drawer.
 */
export const DEFAULT_AUDIOBOOK_CONFIG: AudiobookConfig = {
  title: 'Personal Audiobook',
  author: 'Private Edition',
  narrator: 'Studio Recording',
  language: '[AUDIOBOOK_LANGUAGE]',
  targetDevice: '[DEVICE]',
  accessMode: '[PRIVATE_OR_PUBLIC]',
  folderId: '1-le8NzKYdjbS4Z3TTfuR6RPVU0wZ6JBh',
  audioFileId: '[GOOGLE_DRIVE_AUDIO_FILE_ID]',
  pdfFileId: '[GOOGLE_DRIVE_PDF_FILE_ID]',
  alignmentFileId: '',
  fallbackStreamUrl: '',
  coverArtUrl: '/src/assets/images/audiobook_cover_1797286228730.jpg',
};

const CONFIG_STORAGE_KEY = 'auralia_audiobook_config_v1';

export function isPlaceholderValue(value: string | undefined | null): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  return trimmed.length === 0 || (trimmed.startsWith('[') && trimmed.endsWith(']'));
}

export function extractDriveIdFromInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  // Match /folders/<id> or /file/d/<id> or ?id=<id>
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch?.[1]) return folderMatch[1];
  const fileMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]{10,})/);
  if (fileMatch?.[1]) return fileMatch[1];
  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryMatch?.[1]) return queryMatch[1];
  return trimmed;
}

export function loadSavedConfig(): AudiobookConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AUDIOBOOK_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AudiobookConfig>;
    return {
      ...DEFAULT_AUDIOBOOK_CONFIG,
      ...parsed,
      coverArtUrl: parsed.coverArtUrl || DEFAULT_AUDIOBOOK_CONFIG.coverArtUrl,
    };
  } catch {
    return { ...DEFAULT_AUDIOBOOK_CONFIG };
  }
}

export function saveConfig(config: AudiobookConfig): void {
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors cleanly
  }
}
