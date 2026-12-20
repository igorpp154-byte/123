import { BrandName } from './BrandName';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Droplets,
  Loader2,
  MousePointer2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QUOTE_VIDEO_CHAPTERS } from '../data/quoteVideoScript';
import type { TutorialChapterDef } from '../data/tutorialScript';
import type { SiteSummary } from '../types/planner';
import { loadStaticAudioManifest } from '../utils/staticAudioManifest';

interface QuoteVideoSectionProps {
  summary: SiteSummary;
  onFocusForm: () => void;
}

interface CueTiming {
  id: string;
  startSec: number;
  endSec: number;
  subtitle: string;
}

interface LoadedTrack {
  chapterId: number;
  durationSec: number;
  cues: CueTiming[];
  blobUrl: string;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeInOut(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

function getFallbackCues(ch: TutorialChapterDef): {
  durationSec: number;
  cues: CueTiming[];
} {
  let cursor = 0;
  const cues: CueTiming[] = ch.cues.map((c, idx) => {
    const startSec = cursor;
    const endSec = startSec + c.defaultDurationSec;
    cursor = endSec + (idx < ch.cues.length - 1 ? 0.25 : 0.2);
    return {
      id: c.id,
      startSec,
      endSec,
      subtitle: c.subtitle,
    };
  });
  return { durationSec: cursor, cues };
}

function base64WavToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: mimeType || 'audio/wav' }));
}

function resolveActiveCue(
  chapter: TutorialChapterDef,
  track: LoadedTrack | undefined,
  localSec: number
) {
  const cues = track ? track.cues : getFallbackCues(chapter).cues;
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const nextCue = cues[i + 1];
    if (localSec < cue.startSec) {
      return { cueIdx: i, cueT: 0, subtitle: cue.subtitle };
    }
    if (localSec <= cue.endSec) {
      return {
        cueIdx: i,
        cueT: clamp01((localSec - cue.startSec) / Math.max(0.05, cue.endSec - cue.startSec)),
        subtitle: cue.subtitle,
      };
    }
    if (nextCue && localSec < nextCue.startSec) {
      return { cueIdx: i, cueT: 1, subtitle: cue.subtitle };
    }
  }
  const last = cues[cues.length - 1];
  return { cueIdx: cues.length - 1, cueT: 1, subtitle: last.subtitle };
}

const DEMO_NAME = 'Алексей';
const DEMO_PHONE = '+7 999 999 99 99';
const DEMO_COMMENT = 'Газон уже уложен, есть небольшой уклон у террасы';

export function QuoteVideoSection({
  summary,
  onFocusForm,
}: QuoteVideoSectionProps) {
  const [hasStarted, setHasStarted] = useState(false);
  const [chapterId, setChapterId] = useState(0);
  const [localSec, setLocalSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 1.25 | 1.5>(1);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [tracks, setTracks] = useState<Record<number, LoadedTrack>>({});
  const [loadingMap, setLoadingMap] = useState<Record<number, boolean>>({});
  const [audioError, setAudioError] = useState<string | null>(null);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const tracksRef = useRef<Record<number, LoadedTrack>>({});
  const inFlightRef = useRef<Map<number, Promise<LoadedTrack>>>(new Map());
  const pendingSeekRef = useRef<number | null>(null);
  const lastWallTickRef = useRef<number | null>(null);
  const activePlayTokenRef = useRef(0);

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);

  const currentChapterDef =
    QUOTE_VIDEO_CHAPTERS[chapterId] ?? QUOTE_VIDEO_CHAPTERS[0];
  const currentTrack = tracks[chapterId];
  const isWaitingForAudio =
    soundEnabled && isPlaying && !currentTrack && Boolean(loadingMap[chapterId]);

  const { chapterStarts, chapterDurations, totalDuration } = useMemo(() => {
    const starts: number[] = [];
    const durations: number[] = [];
    let acc = 0;
    for (const ch of QUOTE_VIDEO_CHAPTERS) {
      const tr = tracks[ch.id];
      const dur = tr ? tr.durationSec : getFallbackCues(ch).durationSec;
      starts.push(acc);
      durations.push(dur);
      acc += dur;
    }
    return {
      chapterStarts: starts,
      chapterDurations: durations,
      totalDuration: acc,
    };
  }, [tracks]);

  const globalTime =
    (chapterStarts[chapterId] ?? 0) +
    Math.min(localSec, chapterDurations[chapterId] ?? 11);

  const isFinished =
    hasStarted &&
    !isPlaying &&
    chapterId === QUOTE_VIDEO_CHAPTERS.length - 1 &&
    localSec >= (chapterDurations[chapterId] ?? 11) - 0.15;

  const stopAudioElement = useCallback(() => {
    activePlayTokenRef.current += 1;
    const el = audioElRef.current;
    if (el) {
      el.onended = null;
      el.onerror = null;
      el.pause();
    }
  }, []);

  const loadChapterTrack = useCallback(async (targetId: number) => {
    const cached = tracksRef.current[targetId];
    if (cached) return cached;

    const existing = inFlightRef.current.get(targetId);
    if (existing) return existing;

    setLoadingMap((prev) => ({ ...prev, [targetId]: true }));
    const req = (async () => {
      const manifest = await loadStaticAudioManifest();
      const staticEntry = manifest?.quote?.[String(targetId)];
      if (staticEntry) {
        const loaded: LoadedTrack = {
          chapterId: staticEntry.chapterId,
          durationSec: staticEntry.durationSec,
          cues: staticEntry.cues,
          blobUrl: staticEntry.file,
        };
        setTracks((prev) => {
          const next = { ...prev, [targetId]: loaded };
          tracksRef.current = next;
          return next;
        });
        return loaded;
      }

      const res = await fetch('/api/quote-video-chapter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterId: targetId, voice: 'Charon' }),
      });
      if (!res.ok) {
        let errMsg = 'Не удалось загрузить озвучку видео.';
        try {
          const payload = (await res.json()) as { error?: string };
          if (payload?.error) errMsg = payload.error;
        } catch {
          // Keep default error
        }
        throw new Error(errMsg);
      }
      const data = (await res.json()) as {
        chapterId: number;
        durationSec: number;
        cues: CueTiming[];
        audioBase64: string;
        mimeType: string;
      };
      const loaded: LoadedTrack = {
        chapterId: data.chapterId,
        durationSec: data.durationSec,
        cues: data.cues,
        blobUrl: base64WavToBlobUrl(data.audioBase64, data.mimeType),
      };
      setTracks((prev) => {
        const next = { ...prev, [targetId]: loaded };
        tracksRef.current = next;
        return next;
      });
      return loaded;
    })();

    inFlightRef.current.set(targetId, req);
    try {
      return await req;
    } finally {
      inFlightRef.current.delete(targetId);
      setLoadingMap((prev) => {
        const copy = { ...prev };
        delete copy[targetId];
        return copy;
      });
    }
  }, []);

  // Revoke audio blob URLs on unmount
  useEffect(() => {
    return () => {
      stopAudioElement();
      Object.values(tracksRef.current).forEach((t) => {
        if (t.blobUrl.startsWith('blob:')) {
          URL.revokeObjectURL(t.blobUrl);
        }
      });
    };
  }, [stopAudioElement]);

  // Fetch active chapter + prefetch remaining chapters once user starts playback
  useEffect(() => {
    if (!hasStarted || !soundEnabled) return;
    let cancelled = false;
    loadChapterTrack(chapterId)
      .then(() => {
        if (cancelled) return;
        for (let next = chapterId + 1; next < QUOTE_VIDEO_CHAPTERS.length; next++) {
          loadChapterTrack(next).catch(() => {});
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setAudioError(
          err instanceof Error ? err.message : 'Ошибка загрузки озвучки.'
        );
      });
    return () => {
      cancelled = true;
    };
  }, [chapterId, hasStarted, loadChapterTrack, soundEnabled]);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.playbackRate = speed;
    }
  }, [speed]);

  // Audio-master playback controller
  useEffect(() => {
    if (!hasStarted || !isPlaying || !soundEnabled || !currentTrack) {
      stopAudioElement();
      return;
    }

    const token = ++activePlayTokenRef.current;
    let audioEl = audioElRef.current;
    if (!audioEl) {
      audioEl = new Audio();
      audioElRef.current = audioEl;
    }

    if (audioEl.src !== currentTrack.blobUrl) {
      audioEl.src = currentTrack.blobUrl;
    }

    const seekTarget =
      pendingSeekRef.current !== null ? pendingSeekRef.current : localSec;
    pendingSeekRef.current = null;
    const safeSeek = Math.max(
      0,
      Math.min(Math.max(0, currentTrack.durationSec - 0.05), seekTarget)
    );
    audioEl.playbackRate = speed;

    let onMeta: (() => void) | null = null;
    const applySeek = () => {
      if (activePlayTokenRef.current !== token || !audioElRef.current) return;
      try {
        if (Math.abs(audioElRef.current.currentTime - safeSeek) > 0.05) {
          audioElRef.current.currentTime = safeSeek;
        }
      } catch {
        // Ignore before metadata ready
      }
    };

    if (audioEl.readyState >= 1) {
      applySeek();
    } else if (safeSeek > 0.05) {
      onMeta = applySeek;
      audioEl.addEventListener('loadedmetadata', onMeta, { once: true });
    }

    audioEl.onended = () => {
      if (activePlayTokenRef.current !== token) return;
      if (chapterId < QUOTE_VIDEO_CHAPTERS.length - 1) {
        pendingSeekRef.current = 0;
        setChapterId(chapterId + 1);
        setLocalSec(0);
      } else {
        setLocalSec(currentTrack.durationSec);
        setIsPlaying(false);
      }
    };

    audioEl.onerror = () => {
      if (activePlayTokenRef.current !== token) return;
      setAudioError('Ошибка воспроизведения звуковой дорожки.');
      setIsPlaying(false);
    };

    setAudioError(null);
    audioEl.play().catch((err: unknown) => {
      if (activePlayTokenRef.current !== token) return;
      const msg = err instanceof Error ? err.message : '';
      if (
        msg.toLowerCase().includes('play()') ||
        msg.toLowerCase().includes('gesture') ||
        msg.toLowerCase().includes('notallowed')
      ) {
        setAudioError('Нажмите «Смотреть», чтобы запустить озвучку.');
        setIsPlaying(false);
        return;
      }
      setAudioError(msg || 'Не удалось запустить озвучку.');
    });

    let rafId = 0;
    const syncFrame = () => {
      if (activePlayTokenRef.current !== token) return;
      const el = audioElRef.current;
      if (el && !el.paused && !el.ended) {
        setLocalSec(Math.min(currentTrack.durationSec, el.currentTime));
      }
      rafId = requestAnimationFrame(syncFrame);
    };
    rafId = requestAnimationFrame(syncFrame);

    return () => {
      cancelAnimationFrame(rafId);
      if (onMeta && audioEl) {
        audioEl.removeEventListener('loadedmetadata', onMeta);
      }
    };
    // Intentionally sync only when active track/chapter/play state changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterId, currentTrack, hasStarted, isPlaying, soundEnabled]);

  // Muted fallback wall-clock playback
  useEffect(() => {
    if (!hasStarted || !isPlaying || soundEnabled) {
      lastWallTickRef.current = null;
      return;
    }

    let rafId = 0;
    const step = (now: number) => {
      if (lastWallTickRef.current !== null) {
        const dt = Math.min(0.1, (now - lastWallTickRef.current) / 1000) * speed;
        const chDur = chapterDurations[chapterId] ?? 11;
        setLocalSec((prev) => {
          const next = prev + dt;
          if (next >= chDur) {
            if (chapterId < QUOTE_VIDEO_CHAPTERS.length - 1) {
              setChapterId((c) => Math.min(QUOTE_VIDEO_CHAPTERS.length - 1, c + 1));
              return 0;
            }
            setIsPlaying(false);
            return chDur;
          }
          return next;
        });
      }
      lastWallTickRef.current = now;
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [chapterDurations, chapterId, hasStarted, isPlaying, soundEnabled, speed]);

  const handleTogglePlay = useCallback(() => {
    setAudioError(null);
    if (!hasStarted) {
      setHasStarted(true);
      setChapterId(0);
      setLocalSec(0);
      pendingSeekRef.current = 0;
      setIsPlaying(true);
      return;
    }
    if (isFinished) {
      stopAudioElement();
      pendingSeekRef.current = 0;
      setChapterId(0);
      setLocalSec(0);
      setIsPlaying(true);
      return;
    }
    setIsPlaying((p) => {
      if (p) {
        pendingSeekRef.current = localSec;
      }
      return !p;
    });
  }, [hasStarted, isFinished, localSec, stopAudioElement]);

  const jumpToChapter = useCallback(
    (idx: number) => {
      const clamped = Math.max(
        0,
        Math.min(QUOTE_VIDEO_CHAPTERS.length - 1, idx)
      );
      setAudioError(null);
      setHasStarted(true);
      stopAudioElement();
      pendingSeekRef.current = 0;
      setChapterId(clamped);
      setLocalSec(0);
      setIsPlaying(true);
    },
    [stopAudioElement]
  );

  const handleScrub = useCallback(
    (targetGlobalSec: number) => {
      const clamped = Math.max(0, Math.min(totalDuration, targetGlobalSec));
      let targetCh = QUOTE_VIDEO_CHAPTERS.length - 1;
      let targetLocal = 0;
      for (let i = 0; i < QUOTE_VIDEO_CHAPTERS.length; i++) {
        const start = chapterStarts[i];
        const dur = chapterDurations[i];
        if (clamped <= start + dur || i === QUOTE_VIDEO_CHAPTERS.length - 1) {
          targetCh = i;
          targetLocal = Math.max(0, Math.min(dur, clamped - start));
          break;
        }
      }
      setHasStarted(true);
      pendingSeekRef.current = targetLocal;
      setLocalSec(targetLocal);
      if (targetCh !== chapterId) {
        stopAudioElement();
        setChapterId(targetCh);
      } else if (soundEnabled && audioElRef.current && currentTrack) {
        audioElRef.current.currentTime = Math.min(
          Math.max(0, currentTrack.durationSec - 0.05),
          targetLocal
        );
      }
    },
    [
      chapterDurations,
      chapterId,
      chapterStarts,
      currentTrack,
      soundEnabled,
      stopAudioElement,
      totalDuration,
    ]
  );

  const cueState = resolveActiveCue(currentChapterDef, currentTrack, localSec);
  const { cueIdx, cueT, subtitle: activeSubtitle } = cueState;

  // Animated mock form values synchronized to the installer's speech
  const typedName =
    chapterId < 1
      ? ''
      : chapterId === 1 && cueIdx === 0
        ? ''
        : chapterId === 1 && cueIdx === 1
          ? DEMO_NAME.slice(0, Math.max(1, Math.round(clamp01(cueT / 0.45) * DEMO_NAME.length)))
          : DEMO_NAME;

  const typedPhone =
    chapterId < 1
      ? ''
      : chapterId === 1 && cueIdx === 0
        ? ''
        : chapterId === 1 && cueIdx === 1
          ? DEMO_PHONE.slice(
              0,
              Math.max(0, Math.round(clamp01((cueT - 0.38) / 0.56) * DEMO_PHONE.length))
            )
          : DEMO_PHONE;

  const activeWaterSource: 'Скважина' | 'Водопровод' | 'Ёмкость' =
    chapterId === 2 && cueIdx === 0
      ? cueT < 0.34
        ? 'Скважина'
        : cueT < 0.67
          ? 'Водопровод'
          : 'Ёмкость'
      : 'Скважина';

  const typedComment =
    chapterId < 2
      ? ''
      : chapterId === 2 && cueIdx === 0
        ? ''
        : chapterId === 2 && cueIdx === 1
          ? DEMO_COMMENT.slice(0, Math.max(1, Math.round(clamp01(cueT / 0.85) * DEMO_COMMENT.length)))
          : DEMO_COMMENT;

  const showSuccessCard = chapterId === 3 && cueIdx === 1;
  const highlightSubmit = chapterId === 3 && cueIdx === 0;
  const highlightAttached = chapterId === 0 || (chapterId === 1 && cueIdx === 0);

  // Exact action hint synchronized with the installer's spoken cue
  let currentActionHint = 'Шаг 1 · Проверьте чертёж участка в конструкторе выше';
  if (chapterId === 0 && cueIdx === 1) {
    currentActionHint = 'Шаг 1 · Убедитесь, что дом и дорожки отмечены на плане';
  } else if (chapterId === 1 && cueIdx === 0) {
    currentActionHint = 'Шаг 2 · Чертёж и площадь прикрепятся автоматически';
  } else if (chapterId === 1 && cueIdx === 1) {
    currentActionHint =
      cueT < 0.45
        ? 'Шаг 2 · Кликните в поле «Ваше имя» и введите имя'
        : 'Шаг 2 · Кликните в поле «Телефон» и введите номер';
  } else if (chapterId === 2 && cueIdx === 0) {
    currentActionHint = 'Шаг 3 · Кликните ваш источник водоснабжения';
  } else if (chapterId === 2 && cueIdx === 1) {
    currentActionHint = 'Шаг 3 · Кликните «Комментарий» и опишите участок';
  } else if (chapterId === 3 && cueIdx === 0) {
    currentActionHint = 'Шаг 4 · Нажмите «Получить расчёт с чертежом»';
  } else if (chapterId === 3 && cueIdx === 1) {
    currentActionHint = 'Готово · Ожидайте звонок инженера со сметой за 1 день';
  }

  // Synchronized virtual mouse cursor over the mock quote form (percent coords)
  let cursorX = 50;
  let cursorY = 10;
  let cursorClicking = false;
  let cursorBadge: string | null = null;

  if (chapterId === 0) {
    if (cueIdx === 0) {
      cursorX = lerp(80, 50, easeInOut(cueT * 1.4));
      cursorY = lerp(24, 9, easeInOut(cueT * 1.4));
      cursorBadge = '1. План газона';
    } else {
      cursorX = lerp(26, 78, easeInOut(cueT));
      cursorY = 9;
      cursorClicking = cueT > 0.42 && cueT < 0.56;
      cursorBadge = 'Площадь и периметр';
    }
  } else if (chapterId === 1) {
    if (cueIdx === 0) {
      cursorX = lerp(52, 79, easeInOut(cueT * 1.6));
      cursorY = 9;
      cursorClicking = cueT > 0.35 && cueT < 0.5;
      cursorBadge = 'Прикреплено';
    } else if (cueT < 0.45) {
      const m = easeInOut(cueT / 0.16);
      cursorX = lerp(79, 26, m);
      cursorY = lerp(9, 29, m);
      cursorClicking = cueT > 0.12 && cueT < 0.24;
      cursorBadge = 'Кликните: Имя';
    } else {
      const m = easeInOut((cueT - 0.45) / 0.14);
      cursorX = lerp(26, 74, m);
      cursorY = 29;
      cursorClicking = cueT > 0.55 && cueT < 0.67;
      cursorBadge = 'Кликните: Телефон';
    }
  } else if (chapterId === 2) {
    if (cueIdx === 0) {
      if (cueT < 0.34) {
        const m = easeInOut(cueT / 0.14);
        cursorX = lerp(74, 17, m);
        cursorY = lerp(29, 54, m);
        cursorClicking = cueT > 0.12 && cueT < 0.24;
        cursorBadge = 'Скважина';
      } else if (cueT < 0.67) {
        const m = easeInOut((cueT - 0.34) / 0.12);
        cursorX = lerp(17, 50, m);
        cursorY = 54;
        cursorClicking = cueT > 0.44 && cueT < 0.56;
        cursorBadge = 'Водопровод';
      } else {
        const m = easeInOut((cueT - 0.67) / 0.12);
        cursorX = lerp(50, 83, m);
        cursorY = 54;
        cursorClicking = cueT > 0.77 && cueT < 0.89;
        cursorBadge = 'Ёмкость';
      }
    } else {
      const m = easeInOut(cueT / 0.18);
      cursorX = lerp(83, 40, m);
      cursorY = lerp(54, 73, m);
      cursorClicking = cueT > 0.15 && cueT < 0.27;
      cursorBadge = 'Кликните: Комментарий';
    }
  } else if (chapterId === 3 && cueIdx === 0) {
    const m = easeInOut(cueT / 0.38);
    cursorX = lerp(40, 50, m);
    cursorY = lerp(73, 92, m);
    cursorClicking = cueT > 0.52 && cueT < 0.82;
    cursorBadge = 'Нажмите для расчёта';
  } else {
    cursorX = 18;
    cursorY = 46;
    cursorBadge = 'Заявка отправлена';
  }

  const actionSteps = [
    { id: 0, num: '1', label: 'Чертёж' },
    { id: 1, num: '2', label: 'Контакты' },
    { id: 2, num: '3', label: 'Вода' },
    { id: 3, num: '4', label: 'Отправка' },
  ];

  // Subtle living motion for installer while actively speaking
  const speakingNow = hasStarted && isPlaying && !isWaitingForAudio;
  const installerOffsetY = speakingNow ? Math.sin(globalTime * 2.4) * 2.5 : 0;
  const installerTilt = speakingNow ? Math.sin(globalTime * 1.6) * 0.55 : 0;

  return (
    <div className="mb-12 sm:mb-14">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-5">
        <div>
          <p className="text-xs font-medium text-[#15803D] mb-1.5">
            Видеоразбор от монтажника
          </p>
          <h2
            className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#141C18]"
            style={{ textWrap: 'balance' }}
          >
            Как оформить заявку на расчёт стоимости автополива
          </h2>
        </div>
        <div className="text-xs font-mono-tech tabular-nums text-[#57665E] shrink-0">
          4 шага · {formatClock(totalDuration)} · Русская озвучка
        </div>
      </div>

      <div className="bg-white border border-[#DCE2D8] rounded-xl overflow-hidden shadow-xs">
        {/* 16:9 Stage: Light-Blue Studio Backdrop + Installer + Synced Action Walkthrough */}
        <div
          className="relative aspect-[16/9] min-h-[280px] bg-gradient-to-br from-[#EDF6FD] via-[#D8ECFA] to-[#C0E0F7] overflow-hidden select-none cursor-pointer"
          onClick={handleTogglePlay}
        >
          {/* Subtle studio architectural grid lines & soft light bloom */}
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_28%_42%,rgba(255,255,255,0.75)_0%,rgba(255,255,255,0)_58%)]" />
          <div
            className="absolute inset-0 opacity-30"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(2,132,199,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(2,132,199,0.12) 1px, transparent 1px)',
              backgroundSize: '36px 36px',
            }}
          />

          {/* Content Grid inside Stage */}
          <div className="relative z-10 h-full grid grid-cols-12 items-end gap-2 sm:gap-5 px-3 sm:px-8 pt-3 sm:pt-5">
            {/* Left: Attached Cutout Installer Portrait */}
            <div className="col-span-5 h-full flex items-end justify-center relative">
              <img
                src="/assets/aistudio/___________________ba22db7d.png"
                alt="Монтажник автополива AVpoliv.ru"
                className="h-[96%] max-h-full w-auto object-contain object-bottom drop-shadow-[0_14px_26px_rgba(12,74,110,0.22)] transition-transform duration-150 will-change-transform"
                style={{
                  transform: `translateY(${installerOffsetY}px) rotate(${installerTilt}deg)`,
                }}
              />

              {/* Broadcast Lower-Third Nameplate */}
              <div className="hidden sm:block absolute bottom-3 left-0 right-2 bg-white/92 backdrop-blur-xs border border-[#BAE6FD] rounded-lg px-3.5 py-2 text-[#0F172A] shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <img
                      src="/assets/aistudio/mjf_1a53acd2.jpg"
                      alt=""
                      aria-hidden="true"
                      className="w-7 h-7 object-contain mix-blend-multiply shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="font-display text-xs sm:text-sm font-bold leading-tight">
                        Монтажник <BrandName />
                      </div>
                      <div className="text-[10.5px] text-[#475569] mt-0.5">
                        Как получить точную смету за 1 день
                      </div>
                    </div>
                  </div>
                  {speakingNow && soundEnabled && (
                    <div
                      className="flex items-end gap-0.5 h-4 shrink-0"
                      aria-hidden="true"
                    >
                      {[0, 1, 2, 3].map((bar) => (
                        <span
                          key={bar}
                          className="w-0.5 bg-[#0284C7] rounded-xs"
                          style={{
                            height: `${Math.round(
                              35 +
                                65 *
                                  Math.abs(
                                    Math.sin(globalTime * 8.5 + bar * 1.15)
                                  )
                            )}%`,
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Action Sequence + Live Animated Quote Form + Mouse Cursor */}
            <div className="col-span-7 h-full flex flex-col items-center justify-center pb-9 sm:pb-14">
              <div className="w-full max-w-md space-y-1.5 sm:space-y-2">
                {/* Ordered 4-Step Action Sequence Strip */}
                <div className="grid grid-cols-4 gap-1 sm:gap-1.5">
                  {actionSteps.map((st) => {
                    const isActive = hasStarted && st.id === chapterId;
                    const isDone = hasStarted && st.id < chapterId;
                    return (
                      <div
                        key={st.id}
                        className={`rounded-md px-1.5 py-1 sm:px-2 sm:py-1.5 border text-[9px] sm:text-[10.5px] font-semibold flex items-center gap-1 transition-colors shadow-xs ${
                          isActive
                            ? 'bg-[#0284C7] border-[#0369A1] text-white'
                            : isDone
                              ? 'bg-[#EEF7F1] border-[#86EFAC] text-[#14532D]'
                              : 'bg-white/90 border-[#BAE6FD] text-[#334155]'
                        }`}
                      >
                        <span className="shrink-0 font-mono-tech tabular-nums">
                          {isDone ? (
                            <Check className="w-3 h-3 text-[#15803D]" />
                          ) : (
                            `${st.num}.`
                          )}
                        </span>
                        <span className="truncate">{st.label}</span>
                      </div>
                    );
                  })}
                </div>

                {/* Live Quote Form Card with Synced Virtual Mouse Cursor */}
                <div className="bg-white border border-[#93C5FD]/60 rounded-lg sm:rounded-xl p-2.5 sm:p-4 text-[#141C18] shadow-[0_14px_34px_rgba(12,74,110,0.16)]">
                  {/* Card header + exact current action prompt */}
                  <div className="flex items-center justify-between gap-2 pb-1.5 mb-2 border-b border-[#E2E8F0] text-[10px] sm:text-xs">
                    <span className="inline-flex items-center gap-1 font-semibold text-[#0F172A] truncate">
                      <MousePointer2 className="w-3 h-3 text-[#0284C7] shrink-0" />
                      <span className="truncate">{currentActionHint}</span>
                    </span>
                    <span className="font-mono-tech tabular-nums text-[#0284C7] font-semibold shrink-0">
                      {currentChapterDef.code}/04
                    </span>
                  </div>

                  {/* Interactive body with relative cursor overlay */}
                  <div className="relative">
                    {showSuccessCard ? (
                      <div className="bg-[#F0FDF4] border border-[#86EFAC] rounded-lg p-3 sm:p-4 min-h-[155px] sm:min-h-[195px] flex items-center">
                        <div className="flex items-start gap-2.5">
                          <CheckCircle2 className="w-6 h-6 text-[#15803D] shrink-0 mt-0.5" />
                          <div>
                            <div className="font-display text-xs sm:text-sm font-bold text-[#14532D]">
                              Заявка и чертёж приняты
                            </div>
                            <p className="text-[10.5px] sm:text-xs text-[#166534] mt-1 leading-relaxed">
                              Схема площадью{' '}
                              <span className="font-mono-tech font-semibold">
                                {summary.netLawnArea} м²
                              </span>{' '}
                              ({summary.sprinklers.length} дождевателей) передана
                              инженеру. Перезвоним с готовой сметой в течение дня.
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-1.5 sm:space-y-2.5 text-[10px] sm:text-xs">
                        {/* Attached Plan Strip */}
                        <div
                          className={`rounded-md px-2.5 py-1.5 border transition-colors flex items-center justify-between gap-2 ${
                            highlightAttached
                              ? 'bg-[#E0F2FE] border-[#0284C7] ring-1 ring-[#7DD3FC]'
                              : 'bg-[#F8FAFC] border-[#CBD5E1]'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5 font-medium text-[#0C4A6E]">
                            <Droplets className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
                            <span>Прикреплён чертёж газона</span>
                          </span>
                          <span className="font-mono-tech tabular-nums font-semibold text-[#0F172A] shrink-0">
                            {summary.netLawnArea} м² · {summary.totalPerimeter} м
                          </span>
                        </div>

                        {/* Name & Phone */}
                        <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                          <div
                            className={`rounded-md px-2 py-1.5 border transition-colors ${
                              chapterId === 1 && cueIdx === 1 && cueT < 0.45
                                ? 'bg-[#F0F9FF] border-[#0284C7] ring-1 ring-[#7DD3FC]'
                                : 'bg-white border-[#CBD5E1]'
                            }`}
                          >
                            <div className="text-[9px] text-[#64748B]">Ваше имя</div>
                            <div className="font-medium text-[#0F172A] h-4 truncate">
                              {typedName || (
                                <span className="text-[#94A3B8]">Алексей</span>
                              )}
                              {chapterId === 1 && cueIdx === 1 && cueT < 0.45 && (
                                <span className="text-[#0284C7]">|</span>
                              )}
                            </div>
                          </div>
                          <div
                            className={`rounded-md px-2 py-1.5 border transition-colors ${
                              chapterId === 1 && cueIdx === 1 && cueT >= 0.45
                                ? 'bg-[#F0F9FF] border-[#0284C7] ring-1 ring-[#7DD3FC]'
                                : 'bg-white border-[#CBD5E1]'
                            }`}
                          >
                            <div className="text-[9px] text-[#64748B]">Телефон</div>
                            <div className="font-mono-tech text-[#0F172A] h-4 truncate">
                              {typedPhone || (
                                <span className="text-[#94A3B8]">+7 (999)...</span>
                              )}
                              {chapterId === 1 && cueIdx === 1 && cueT >= 0.45 && (
                                <span className="text-[#0284C7]">|</span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Water Source */}
                        <div>
                          <div className="text-[9px] text-[#64748B] mb-1">
                            Источник водоснабжения
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['Скважина', 'Водопровод', 'Ёмкость'] as const).map(
                              (src) => {
                                const selected = src === activeWaterSource;
                                return (
                                  <div
                                    key={src}
                                    className={`text-center py-1 rounded border text-[9px] sm:text-[10.5px] font-medium transition-colors ${
                                      selected
                                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                        : chapterId === 2 && cueIdx === 0
                                          ? 'bg-[#F0F9FF] border-[#7DD3FC] text-[#0C4A6E]'
                                          : 'bg-white text-[#334155] border-[#CBD5E1]'
                                    }`}
                                  >
                                    {src}
                                  </div>
                                );
                              }
                            )}
                          </div>
                        </div>

                        {/* Comment */}
                        <div
                          className={`hidden sm:block rounded-md px-2.5 py-1.5 border transition-colors ${
                            chapterId === 2 && cueIdx === 1
                              ? 'bg-[#F0F9FF] border-[#0284C7] ring-1 ring-[#7DD3FC]'
                              : 'bg-white border-[#CBD5E1]'
                          }`}
                        >
                          <div className="text-[9px] text-[#64748B]">
                            Комментарий
                          </div>
                          <div className="text-[11px] text-[#0F172A] min-h-[16px] truncate">
                            {typedComment || (
                              <span className="text-[#94A3B8]">
                                Уклон, деревья или готовый газон…
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Submit button preview */}
                        <div
                          className={`w-full py-1.5 sm:py-2 text-center rounded-md font-semibold text-white transition-all ${
                            highlightSubmit
                              ? 'bg-[#166534] ring-2 ring-[#86EFAC] scale-[1.01]'
                              : 'bg-[#15803D]'
                          }`}
                        >
                          Получить расчёт с чертежом
                        </div>
                      </div>
                    )}

                    {/* Animated Virtual Mouse Cursor + Click Ripple */}
                    {hasStarted && (
                      <div
                        className="pointer-events-none absolute z-30 transition-none"
                        style={{
                          left: `${cursorX}%`,
                          top: `${cursorY}%`,
                        }}
                      >
                        {cursorClicking && (
                          <span
                            className="absolute -left-3.5 -top-3.5 w-7 h-7 rounded-full border-2 border-[#0284C7] bg-[#0284C7]/25 animate-ping"
                            aria-hidden="true"
                          />
                        )}
                        <svg
                          width="22"
                          height="22"
                          viewBox="0 0 24 24"
                          className="drop-shadow-[0_2px_4px_rgba(15,23,42,0.45)] -translate-x-0.5 -translate-y-0.5"
                          aria-hidden="true"
                        >
                          <path
                            d="M 2 2 L 2 18 L 6.6 13.8 L 10.4 21.2 L 13 19.9 L 9.2 12.6 L 15 12.6 Z"
                            fill="#0F172A"
                            stroke="#FFFFFF"
                            strokeWidth="1.6"
                            strokeLinejoin="round"
                          />
                        </svg>
                        {cursorBadge && (
                          <span className="absolute left-3.5 top-4 whitespace-nowrap bg-[#0F172A] text-white text-[9.5px] sm:text-[10.5px] font-semibold px-2 py-0.5 rounded shadow-md">
                            {cursorBadge}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Synced Russian Subtitles */}
          {showSubtitles && hasStarted && (
            <div className="pointer-events-none absolute inset-x-0 bottom-2.5 sm:bottom-3 z-20 flex justify-center px-3 sm:px-6">
              <div className="max-w-2xl bg-[#0F172A]/92 text-white px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-lg text-[11px] sm:text-sm leading-snug text-center shadow-lg">
                {activeSubtitle}
              </div>
            </div>
          )}

          {/* Audio Preparing Overlay */}
          {isWaitingForAudio && (
            <div className="absolute inset-0 z-30 bg-[#0F172A]/25 flex items-center justify-center">
              <div className="inline-flex items-center gap-2 bg-[#0F172A]/92 text-white px-4 py-2.5 rounded-lg text-xs sm:text-sm font-medium shadow-lg">
                <Loader2 className="w-4 h-4 animate-spin text-[#7DD3FC]" />
                <span>Подготовка озвучки шага {currentChapterDef.code}…</span>
              </div>
            </div>
          )}

          {/* Poster / Paused / Replay Overlay */}
          {!isPlaying && (
            <div className="absolute inset-0 z-20 bg-[#0F172A]/16 flex flex-col items-center justify-center gap-2.5">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-[#15803D] hover:bg-[#166534] text-white flex items-center justify-center shadow-xl transition-transform hover:scale-105">
                {isFinished ? (
                  <RotateCcw className="w-6 h-6" />
                ) : (
                  <Play className="w-7 h-7 ml-0.5 fill-current" />
                )}
              </div>
              {!hasStarted && (
                <span className="bg-[#0F172A]/85 text-white px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium shadow-md">
                  Смотреть видеоинструкцию со звуком
                </span>
              )}
            </div>
          )}
        </div>

        {/* Transport Controls */}
        <div className="px-4 sm:px-6 py-3 bg-[#F7F8F6] border-t border-b border-[#DCE2D8] space-y-2.5">
          <div className="flex items-center gap-3">
            <span className="font-mono-tech tabular-nums text-xs text-[#2F3B34] w-9">
              {formatClock(globalTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, totalDuration)}
              step={0.1}
              aria-label="Перемотка видео от монтажника"
              value={globalTime}
              onChange={(e) => handleScrub(Number(e.target.value))}
              className="w-full accent-[#15803D] cursor-pointer h-1.5"
            />
            <span className="font-mono-tech tabular-nums text-xs text-[#57665E] w-9 text-right">
              {formatClock(totalDuration)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleTogglePlay}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#141C18] text-white hover:bg-[#2F3B34] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isPlaying ? (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    <span>Пауза</span>
                  </>
                ) : isFinished ? (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Повторить</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    <span>Смотреть</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => jumpToChapter(chapterId - 1)}
                disabled={chapterId === 0}
                aria-label="Предыдущий шаг"
                className="p-1.5 rounded-md border border-[#DCE2D8] bg-white text-[#2F3B34] hover:bg-[#EEF1EC] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => jumpToChapter(chapterId + 1)}
                disabled={chapterId === QUOTE_VIDEO_CHAPTERS.length - 1}
                aria-label="Следующий шаг"
                className="p-1.5 rounded-md border border-[#DCE2D8] bg-white text-[#2F3B34] hover:bg-[#EEF1EC] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setSoundEnabled((prev) => {
                    const next = !prev;
                    if (!next) {
                      stopAudioElement();
                      setAudioError(null);
                    } else {
                      pendingSeekRef.current = localSec;
                    }
                    return next;
                  })
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  soundEnabled
                    ? 'bg-[#EEF7F1] border-[#86EFAC] text-[#14532D]'
                    : 'bg-white border-[#DCE2D8] text-[#4A5850] hover:bg-[#EEF1EC]'
                }`}
              >
                {soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span>{soundEnabled ? 'Озвучка вкл' : 'Без звука'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSubtitles((v) => !v)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showSubtitles
                    ? 'bg-[#EEF1EC] border-[#9FB0A5] text-[#141C18]'
                    : 'bg-white border-[#DCE2D8] text-[#57665E]'
                }`}
              >
                Субтитры
              </button>

              <button
                type="button"
                onClick={() =>
                  setSpeed((s) => (s === 1 ? 1.25 : s === 1.25 ? 1.5 : 1))
                }
                className="px-2.5 py-1.5 text-xs font-mono-tech font-medium rounded-md border border-[#DCE2D8] bg-white text-[#141C18] hover:bg-[#EEF1EC] whitespace-nowrap shrink-0 cursor-pointer"
              >
                {speed}×
              </button>

              <button
                type="button"
                onClick={onFocusForm}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Заполнить заявку
              </button>
            </div>
          </div>

          {audioError && (
            <p className="text-xs text-[#991B1B]" role="alert">
              {audioError}
            </p>
          )}
        </div>

        {/* 4 Clickable Chapters */}
        <div className="p-3 sm:px-6 sm:py-4 grid grid-cols-2 lg:grid-cols-4 gap-2 bg-white">
          {QUOTE_VIDEO_CHAPTERS.map((ch, idx) => {
            const active = hasStarted && ch.id === chapterId;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => jumpToChapter(ch.id)}
                className={`text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#EEF7F1] border-[#15803D] text-[#14532D]'
                    : 'bg-[#F9FAF8] border-[#DCE2D8] text-[#2F3B34] hover:bg-[#EEF1EC]'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono-tech tabular-nums text-[#57665E] mb-0.5">
                  <span>{ch.code}</span>
                  <span>{formatClock(chapterStarts[idx] ?? 0)}</span>
                </div>
                <div className="text-xs font-semibold truncate">
                  {ch.shortTitle}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
