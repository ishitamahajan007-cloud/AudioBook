import { useCallback, useEffect, useRef, useState } from 'react';
import { isPlaceholderValue } from '../config/audiobookConfig';
import type {
  AudiobookConfig,
  PersistedPlaybackState,
  PlaybackSpeed,
  PlayerErrorState,
  RangeProbeResult,
  SleepTimerMode,
} from '../types/audiobook';

const PLAYBACK_STORAGE_PREFIX = 'auralia_playback_v1_';

function loadPersistedState(fileId: string): PersistedPlaybackState | null {
  if (!fileId || isPlaceholderValue(fileId)) return null;
  try {
    const raw = localStorage.getItem(`${PLAYBACK_STORAGE_PREFIX}${fileId}`);
    if (!raw) return null;
    return JSON.parse(raw) as PersistedPlaybackState;
  } catch {
    return null;
  }
}

function savePersistedState(state: PersistedPlaybackState): void {
  if (!state.fileId || isPlaceholderValue(state.fileId)) return;
  try {
    localStorage.setItem(`${PLAYBACK_STORAGE_PREFIX}${state.fileId}`, JSON.stringify(state));
  } catch {
    // Ignore storage limits
  }
}

interface UseAudiobookPlayerArgs {
  config: AudiobookConfig;
  isAuthenticated: boolean;
  isOnline: boolean;
  activeChapterEndTime?: number;
  onPreviousChapter?: () => void;
  onNextChapter?: () => void;
  onSessionExpired?: () => void;
}

export function useAudiobookPlayer({
  config,
  isAuthenticated,
  isOnline,
  activeChapterEndTime,
  onPreviousChapter,
  onNextChapter,
  onSessionExpired,
}: UseAudiobookPlayerArgs) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingResumeTimeRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeedState] = useState<PlaybackSpeed>(1);
  const [volume, setVolumeState] = useState(1);
  const [muted, setMutedState] = useState(false);
  const [sleepTimer, setSleepTimer] = useState<SleepTimerMode>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [rangeProbe, setRangeProbe] = useState<RangeProbeResult | null>(null);
  const [playerError, setPlayerError] = useState<PlayerErrorState>(null);
  const [restoredFromSec, setRestoredFromSec] = useState<number | null>(null);

  const activeSourceKey = config.fallbackStreamUrl?.trim()
    ? `fallback:${config.fallbackStreamUrl.trim()}`
    : config.audioFileId;

  const hasValidAudioSource =
    Boolean(config.fallbackStreamUrl?.trim()) || !isPlaceholderValue(config.audioFileId);

  const streamUrl = config.fallbackStreamUrl?.trim()
    ? config.fallbackStreamUrl.trim()
    : !isPlaceholderValue(config.audioFileId)
      ? `/api/drive/stream/${encodeURIComponent(config.audioFileId)}`
      : '';

  const persistNow = useCallback(
    (posOverride?: number) => {
      const audio = audioRef.current;
      if (!activeSourceKey || isPlaceholderValue(activeSourceKey)) return;
      const pos = posOverride ?? (audio ? audio.currentTime : currentTime);
      const dur = audio && Number.isFinite(audio.duration) ? audio.duration : duration;
      savePersistedState({
        fileId: activeSourceKey,
        position: Math.max(0, pos),
        duration: Math.max(0, dur),
        speed,
        volume,
        muted,
        updatedAt: Date.now(),
      });
    },
    [activeSourceKey, currentTime, duration, muted, speed, volume],
  );

  const scheduleDebouncedSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      persistNow();
      saveTimerRef.current = null;
    }, 1500);
  }, [persistNow]);

  // Restore saved position, speed, and volume whenever the source file changes
  useEffect(() => {
    const saved = loadPersistedState(activeSourceKey);
    if (saved) {
      pendingResumeTimeRef.current = saved.position;
      setCurrentTime(saved.position);
      if (saved.duration > 0) setDuration(saved.duration);
      setSpeedState(saved.speed || 1);
      setVolumeState(saved.volume ?? 1);
      setMutedState(Boolean(saved.muted));
      setRestoredFromSec(saved.position > 5 ? saved.position : null);
    } else {
      pendingResumeTimeRef.current = null;
      setCurrentTime(0);
      setDuration(0);
      setRestoredFromSec(null);
    }
    setPlayerError(null);
    setRangeProbe(null);
  }, [activeSourceKey]);

  // Verify HTTP 206 byte-range support when using Google Drive proxy
  const runRangeProbe = useCallback(async () => {
    if (!isAuthenticated || config.fallbackStreamUrl?.trim() || isPlaceholderValue(config.audioFileId)) {
      return;
    }
    try {
      const res = await fetch(`/api/drive/range-check/${encodeURIComponent(config.audioFileId)}`, {
        credentials: 'include',
      });
      if (res.status === 401) {
        setPlayerError({
          code: 'EXPIRED_SESSION',
          title: 'Session Expired',
          message: 'Your Google Drive session expired. Sign in again to continue streaming.',
        });
        onSessionExpired?.();
        return;
      }
      if (res.status === 403) {
        const body = await res.json().catch(() => ({}));
        setPlayerError({
          code: 'PERMISSION_DENIED',
          title: 'Access Denied',
          message: body.message || 'Your Google account cannot read this private Drive audio file.',
          detail: body.detail,
        });
        return;
      }
      if (res.status === 404) {
        const body = await res.json().catch(() => ({}));
        setPlayerError({
          code: 'INVALID_LINK',
          title: 'Audio File Not Found',
          message: body.message || 'The configured Google Drive audio file ID could not be found.',
        });
        return;
      }
      if (res.ok) {
        const probe = (await res.json()) as RangeProbeResult;
        setRangeProbe(probe);
        if (!probe.supported) {
          setPlayerError({
            code: 'UNSUPPORTED_RANGE',
            title: 'Byte-Range Seeking Unavailable',
            message: probe.note,
          });
        }
      }
    } catch {
      // Network failure will be surfaced via offline or audio error state
    }
  }, [config.audioFileId, config.fallbackStreamUrl, isAuthenticated, onSessionExpired]);

  useEffect(() => {
    if (isAuthenticated && isOnline && hasValidAudioSource) {
      runRangeProbe();
    }
  }, [hasValidAudioSource, isAuthenticated, isOnline, runRangeProbe]);

  // Monitor offline state
  useEffect(() => {
    if (!isOnline && hasValidAudioSource) {
      setPlayerError({
        code: 'OFFLINE',
        title: 'You Are Offline',
        message: 'Audio streaming requires an internet connection. Your playback timestamp is saved locally and will resume once you reconnect.',
      });
    } else if (isOnline && playerError?.code === 'OFFLINE') {
      setPlayerError(null);
    }
  }, [hasValidAudioSource, isOnline, playerError?.code]);

  // Initialize and bind events to persistent HTMLAudioElement
  useEffect(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = 'metadata';
    }
    const audio = audioRef.current;

    const onLoadStart = () => {
      if (streamUrl) setIsLoading(true);
    };

    const onLoadedMetadata = () => {
      setIsLoading(false);
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
      audio.playbackRate = speed;
      audio.volume = volume;
      audio.muted = muted;

      if (pendingResumeTimeRef.current !== null && pendingResumeTimeRef.current > 0) {
        const target = Math.min(
          pendingResumeTimeRef.current,
          Number.isFinite(audio.duration) && audio.duration > 1 ? audio.duration - 1 : pendingResumeTimeRef.current,
        );
        try {
          audio.currentTime = target;
          setCurrentTime(target);
        } catch {
          // Wait until canplay if seekable range isn't ready yet
        }
        pendingResumeTimeRef.current = null;
      }
    };

    const onCanPlay = () => {
      setIsLoading(false);
      setIsBuffering(false);
    };

    const onWaiting = () => setIsBuffering(true);
    const onPlaying = () => {
      setIsPlaying(true);
      setIsLoading(false);
      setIsBuffering(false);
      setPlayerError((prev) => (prev?.code === 'PLAYBACK_ERROR' ? null : prev));
    };
    const onPause = () => {
      setIsPlaying(false);
      setIsBuffering(false);
      persistNow(audio.currentTime);
    };
    const onTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
      scheduleDebouncedSave();
    };
    const onSeeked = () => {
      setCurrentTime(audio.currentTime);
      persistNow(audio.currentTime);
    };
    const onEnded = () => {
      setIsPlaying(false);
      persistNow(0);
    };

    const onError = async () => {
      setIsPlaying(false);
      setIsLoading(false);
      setIsBuffering(false);

      if (!navigator.onLine) {
        setPlayerError({
          code: 'OFFLINE',
          title: 'Connection Lost',
          message: 'Playback paused because your device went offline. Position saved.',
        });
        return;
      }

      // Probe the stream endpoint quickly with HEAD to distinguish 401/403/404 from codec error
      if (streamUrl.startsWith('/api/drive/stream/')) {
        try {
          const probe = await fetch(streamUrl, { method: 'HEAD', credentials: 'include' });
          if (probe.status === 401) {
            setPlayerError({
              code: 'EXPIRED_SESSION',
              title: 'Drive Session Expired',
              message: 'Please sign in again to refresh your Google Drive access token.',
            });
            onSessionExpired?.();
            return;
          }
          if (probe.status === 403) {
            setPlayerError({
              code: 'PERMISSION_DENIED',
              title: 'Permission Denied',
              message: 'Google Drive denied read access or download quota was reached for this file.',
            });
            return;
          }
          if (probe.status === 404) {
            setPlayerError({
              code: 'INVALID_LINK',
              title: 'File Not Found',
              message: 'The Google Drive audio file ID could not be located.',
            });
            return;
          }
        } catch {
          // Fall through to generic media error
        }
      }

      const mediaErr = audio.error;
      const errDetail =
        mediaErr?.code === 4
          ? 'Audio format or source URL is unsupported by this browser.'
          : mediaErr?.code === 2
            ? 'Network error interrupted the audio byte stream.'
            : mediaErr?.code === 3
              ? 'Audio decoding error occurred.'
              : 'Unable to play audio stream.';

      setPlayerError({
        code: 'PLAYBACK_ERROR',
        title: 'Playback Error',
        message: errDetail,
      });
    };

    audio.addEventListener('loadstart', onLoadStart);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('seeked', onSeeked);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('loadstart', onLoadStart);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('seeked', onSeeked);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [muted, onSessionExpired, persistNow, scheduleDebouncedSave, speed, streamUrl, volume]);

  // Attach stream source when authenticated and source ID is valid
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!isAuthenticated || !streamUrl) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      setIsPlaying(false);
      setIsLoading(false);
      return;
    }

    if (audio.getAttribute('data-source-url') !== streamUrl) {
      audio.pause();
      audio.setAttribute('data-source-url', streamUrl);
      audio.src = streamUrl;
      audio.load();
    }
  }, [isAuthenticated, streamUrl]);

  // Save state cleanly before tab closes or backgrounds
  useEffect(() => {
    const flush = () => persistNow();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') persistNow();
    };
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [persistNow]);

  const play = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !streamUrl) return;
    if (!isOnline) {
      setPlayerError({
        code: 'OFFLINE',
        title: 'Offline',
        message: 'Reconnect to stream from Google Drive.',
      });
      return;
    }
    try {
      await audio.play();
    } catch (err) {
      setPlayerError({
        code: 'PLAYBACK_ERROR',
        title: 'Playback Blocked',
        message: err instanceof Error ? err.message : 'Unable to start audio playback.',
      });
    }
  }, [isOnline, streamUrl]);

  const pause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      pause();
    } else {
      void play();
    }
  }, [isPlaying, pause, play]);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const maxDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      const clamped = Math.max(0, maxDur > 0 ? Math.min(seconds, maxDur) : seconds);
      audio.currentTime = clamped;
      setCurrentTime(clamped);
      persistNow(clamped);
    },
    [duration, persistNow],
  );

  const skipBy = useCallback(
    (deltaSeconds: number) => {
      const audio = audioRef.current;
      const base = audio ? audio.currentTime : currentTime;
      seekTo(base + deltaSeconds);
    },
    [currentTime, seekTo],
  );

  const setSpeed = useCallback(
    (nextSpeed: PlaybackSpeed) => {
      setSpeedState(nextSpeed);
      if (audioRef.current) {
        audioRef.current.playbackRate = nextSpeed;
      }
      persistNow();
    },
    [persistNow],
  );

  const setVolume = useCallback(
    (nextVol: number) => {
      const clamped = Math.max(0, Math.min(1, nextVol));
      setVolumeState(clamped);
      if (audioRef.current) {
        audioRef.current.volume = clamped;
        if (clamped > 0 && audioRef.current.muted) {
          audioRef.current.muted = false;
          setMutedState(false);
        }
      }
      persistNow();
    },
    [persistNow],
  );

  const toggleMute = useCallback(() => {
    setMutedState((prev) => {
      const next = !prev;
      if (audioRef.current) {
        audioRef.current.muted = next;
      }
      return next;
    });
  }, []);

  const retryStream = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !streamUrl) return;
    setPlayerError(null);
    pendingResumeTimeRef.current = currentTime;
    audio.src = streamUrl;
    audio.load();
    void play();
  }, [currentTime, play, streamUrl]);

  // Sleep Timer countdown & end-of-chapter pause
  useEffect(() => {
    if (sleepTimer === 'off') {
      setSleepRemainingSec(null);
      return;
    }

    if (sleepTimer === 'chapter') {
      if (activeChapterEndTime !== undefined && activeChapterEndTime > currentTime) {
        setSleepRemainingSec(Math.max(0, Math.ceil(activeChapterEndTime - currentTime)));
      } else {
        setSleepRemainingSec(null);
      }
      return;
    }

    const initialSec = Number(sleepTimer) * 60;
    setSleepRemainingSec(initialSec);

    const interval = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          audioRef.current?.pause();
          setSleepTimer('off');
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [sleepTimer]);

  // Trigger sleep pause at chapter boundary when sleepTimer === 'chapter'
  useEffect(() => {
    if (sleepTimer !== 'chapter' || activeChapterEndTime === undefined) return;
    if (isPlaying && currentTime >= activeChapterEndTime - 0.35) {
      pause();
      setSleepTimer('off');
      setSleepRemainingSec(null);
    } else if (activeChapterEndTime > currentTime) {
      setSleepRemainingSec(Math.ceil(activeChapterEndTime - currentTime));
    }
  }, [activeChapterEndTime, currentTime, isPlaying, pause, sleepTimer]);

  // Media Session API integration for Android lock-screen & notification controls
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    const absoluteArtwork = config.coverArtUrl.startsWith('http')
      ? config.coverArtUrl
      : `${window.location.origin}${config.coverArtUrl}`;

    navigator.mediaSession.metadata = new MediaMetadata({
      title: config.title || 'Personal Audiobook',
      artist: config.author || 'Private Edition',
      album: config.narrator || 'Google Drive Stream',
      artwork: [
        { src: absoluteArtwork, sizes: '512x512', type: 'image/jpeg' },
        { src: `${window.location.origin}/pwa-512x512.png`, sizes: '512x512', type: 'image/png' },
      ],
    });

    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';

    navigator.mediaSession.setActionHandler('play', () => {
      void play();
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      pause();
    });
    navigator.mediaSession.setActionHandler('seekbackward', (details) => {
      skipBy(-(details.seekOffset || 10));
    });
    navigator.mediaSession.setActionHandler('seekforward', (details) => {
      skipBy(details.seekOffset || 10);
    });
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        seekTo(details.seekTime);
      }
    });
    navigator.mediaSession.setActionHandler('previoustrack', () => {
      onPreviousChapter?.();
    });
    navigator.mediaSession.setActionHandler('nexttrack', () => {
      onNextChapter?.();
    });

    return () => {
      const actions: MediaSessionAction[] = [
        'play',
        'pause',
        'seekbackward',
        'seekforward',
        'seekto',
        'previoustrack',
        'nexttrack',
      ];
      for (const action of actions) {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {
          // Ignore unsupported actions
        }
      }
    };
  }, [
    config.author,
    config.coverArtUrl,
    config.narrator,
    config.title,
    isPlaying,
    onNextChapter,
    onPreviousChapter,
    pause,
    play,
    seekTo,
    skipBy,
  ]);

  // Keep Media Session lock-screen scrubber position synced
  useEffect(() => {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') {
      return;
    }
    if (duration > 0 && Number.isFinite(currentTime)) {
      try {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: speed,
          position: Math.min(currentTime, duration),
        });
      } catch {
        // Ignore transient invalid state
      }
    }
  }, [currentTime, duration, speed]);

  return {
    isPlaying,
    isLoading,
    isBuffering,
    currentTime,
    duration,
    speed,
    volume,
    muted,
    sleepTimer,
    sleepRemainingSec,
    rangeProbe,
    playerError,
    hasValidAudioSource,
    restoredFromSec,
    play,
    pause,
    togglePlay,
    seekTo,
    skipBy,
    setSpeed,
    setVolume,
    toggleMute,
    setSleepTimer,
    retryStream,
    runRangeProbe,
    dismissRestoredNotice: () => setRestoredFromSec(null),
  };
}
