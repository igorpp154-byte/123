import { BrandName } from './BrandName';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  MousePointer2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TUTORIAL_CHAPTERS,
  type TutorialChapterDef,
} from '../data/tutorialScript';
import { loadStaticAudioManifest } from '../utils/staticAudioManifest';
import type { LawnShape } from '../types/planner';
import {
  buildTreeCanopyPath,
  calculateSiteSummary,
  distance,
  formatArea,
  formatMeters,
  getQuadraticControlPoint,
  polygonToSvgPath,
  roundTo,
  shapeArea,
} from '../utils/geometry';

interface VideoTutorialModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartDrawing: () => void;
}

interface CueTiming {
  id: string;
  startSec: number;
  endSec: number;
  subtitle: string;
}

interface LoadedTrack {
  chapterId: number;
  voice: 'Kore' | 'Charon';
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

function segmentProgress(t: number, start: number, end: number): number {
  return clamp01((t - start) / Math.max(0.001, end - start));
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

function describeArcSector(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
): string {
  const span = Math.abs(endDeg - startDeg);
  if (span >= 359) return '';
  const sr = (startDeg * Math.PI) / 180;
  const er = (endDeg * Math.PI) / 180;
  const x1 = cx + r * Math.cos(sr);
  const y1 = cy + r * Math.sin(sr);
  const x2 = cx + r * Math.cos(er);
  const y2 = cy + r * Math.sin(er);
  const largeArc = span > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
}

function getFallbackCues(ch: TutorialChapterDef): {
  durationSec: number;
  cues: CueTiming[];
} {
  let cursor = 0;
  const cues: CueTiming[] = ch.cues.map((c, idx) => {
    const startSec = cursor;
    const endSec = startSec + c.defaultDurationSec;
    cursor = endSec + (idx < ch.cues.length - 1 ? 0.24 : 0.22);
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
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}

interface ActiveCueState {
  cueIdx: number;
  cueT: number;
  subtitle: string;
  cueId: string;
}

function resolveActiveCue(
  chapter: TutorialChapterDef,
  track: LoadedTrack | undefined,
  localSec: number
): ActiveCueState {
  const cues = track ? track.cues : getFallbackCues(chapter).cues;
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const nextCue = cues[i + 1];
    if (localSec < cue.startSec) {
      return { cueIdx: i, cueT: 0, subtitle: cue.subtitle, cueId: cue.id };
    }
    if (localSec <= cue.endSec) {
      const span = Math.max(0.05, cue.endSec - cue.startSec);
      return {
        cueIdx: i,
        cueT: clamp01((localSec - cue.startSec) / span),
        subtitle: cue.subtitle,
        cueId: cue.id,
      };
    }
    if (nextCue && localSec < nextCue.startSec) {
      return {
        cueIdx: i,
        cueT: 1,
        subtitle: cue.subtitle,
        cueId: cue.id,
      };
    }
  }
  const last = cues[cues.length - 1];
  return {
    cueIdx: cues.length - 1,
    cueT: 1,
    subtitle: last.subtitle,
    cueId: last.id,
  };
}

export function VideoTutorialModal({
  isOpen,
  onClose,
  onStartDrawing,
}: VideoTutorialModalProps) {
  const [chapterId, setChapterId] = useState(0);
  const [localSec, setLocalSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [speed, setSpeed] = useState<1 | 1.25 | 1.5>(1);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [voice, setVoice] = useState<'Kore' | 'Charon'>('Kore');
  const [tracks, setTracks] = useState<Record<string, LoadedTrack>>({});
  const [loadingKeys, setLoadingKeys] = useState<Record<string, boolean>>({});
  const [audioError, setAudioError] = useState<string | null>(null);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const tracksRef = useRef<Record<string, LoadedTrack>>({});
  const inFlightRef = useRef<Map<string, Promise<LoadedTrack>>>(new Map());
  const pendingSeekRef = useRef<number | null>(null);
  const lastWallTickRef = useRef<number | null>(null);
  const activePlayTokenRef = useRef(0);

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);

  const currentChapterDef =
    TUTORIAL_CHAPTERS[chapterId] ?? TUTORIAL_CHAPTERS[0];
  const currentKey = `${chapterId}:${voice}`;
  const currentTrack = tracks[currentKey];
  const isWaitingForAudio =
    soundEnabled && isPlaying && !currentTrack && Boolean(loadingKeys[currentKey]);

  const { chapterStarts, chapterDurations, totalDuration } = useMemo(() => {
    const starts: number[] = [];
    const durations: number[] = [];
    let acc = 0;
    for (const ch of TUTORIAL_CHAPTERS) {
      const tr = tracks[`${ch.id}:${voice}`];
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
  }, [tracks, voice]);

  const globalTime =
    (chapterStarts[chapterId] ?? 0) +
    Math.min(localSec, chapterDurations[chapterId] ?? 12);

  const isFinished =
    !isPlaying &&
    chapterId === TUTORIAL_CHAPTERS.length - 1 &&
    localSec >= (chapterDurations[chapterId] ?? 12) - 0.15;

  const stopAudioElement = useCallback(() => {
    activePlayTokenRef.current += 1;
    const el = audioElRef.current;
    if (el) {
      el.onended = null;
      el.onerror = null;
      el.pause();
    }
  }, []);

  const loadChapterTrack = useCallback(
    async (
      targetChapterId: number,
      targetVoice: 'Kore' | 'Charon'
    ): Promise<LoadedTrack> => {
      const key = `${targetChapterId}:${targetVoice}`;
      const cached = tracksRef.current[key];
      if (cached) return cached;

      const existing = inFlightRef.current.get(key);
      if (existing) return existing;

      setLoadingKeys((prev) => ({ ...prev, [key]: true }));
      const req = (async () => {
        const manifest = await loadStaticAudioManifest();
        const staticEntry = manifest?.tutorial?.[key];
        if (staticEntry) {
          const loaded: LoadedTrack = {
            chapterId: staticEntry.chapterId,
            voice: targetVoice,
            durationSec: staticEntry.durationSec,
            cues: staticEntry.cues,
            blobUrl: staticEntry.file,
          };
          setTracks((prev) => {
            const next = { ...prev, [key]: loaded };
            tracksRef.current = next;
            return next;
          });
          return loaded;
        }

        const res = await fetch('/api/tutorial-chapter', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chapterId: targetChapterId,
            voice: targetVoice,
          }),
        });
        if (!res.ok) {
          let errMsg = 'Не удалось загрузить голосовую озвучку.';
          try {
            const payload = (await res.json()) as { error?: string };
            if (payload?.error) errMsg = payload.error;
          } catch {
            // Keep default message
          }
          throw new Error(errMsg);
        }
        const data = (await res.json()) as {
          chapterId: number;
          voice: 'Kore' | 'Charon';
          durationSec: number;
          cues: CueTiming[];
          audioBase64: string;
          mimeType: string;
        };
        const blobUrl = base64WavToBlobUrl(data.audioBase64, data.mimeType);
        const loaded: LoadedTrack = {
          chapterId: data.chapterId,
          voice: data.voice,
          durationSec: data.durationSec,
          cues: data.cues,
          blobUrl,
        };
        setTracks((prev) => {
          const next = { ...prev, [key]: loaded };
          tracksRef.current = next;
          return next;
        });
        return loaded;
      })();

      inFlightRef.current.set(key, req);
      try {
        return await req;
      } finally {
        inFlightRef.current.delete(key);
        setLoadingKeys((prev) => {
          const copy = { ...prev };
          delete copy[key];
          return copy;
        });
      }
    },
    []
  );

  // Revoke generated audio URLs on unmount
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

  // Reset playback state when modal opens/closes
  useEffect(() => {
    if (!isOpen) {
      stopAudioElement();
      setAudioError(null);
      lastWallTickRef.current = null;
      return;
    }
    setChapterId(0);
    setLocalSec(0);
    pendingSeekRef.current = 0;
    setIsPlaying(true);
    setAudioError(null);
    lastWallTickRef.current = null;
    return () => {
      stopAudioElement();
    };
  }, [isOpen, stopAudioElement]);

  // Load active chapter + prefetch upcoming chapters when sound is enabled
  useEffect(() => {
    if (!isOpen || !soundEnabled) return;
    let cancelled = false;
    setAudioError(null);

    loadChapterTrack(chapterId, voice)
      .then(() => {
        if (cancelled) return;
        for (let offset = 1; offset <= 2; offset++) {
          const nextId = chapterId + offset;
          if (nextId < TUTORIAL_CHAPTERS.length) {
            loadChapterTrack(nextId, voice).catch(() => {});
          }
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Не удалось загрузить озвучку шага.';
        setAudioError(msg);
      });

    return () => {
      cancelled = true;
    };
  }, [chapterId, isOpen, loadChapterTrack, soundEnabled, voice]);

  // Keep HTMLAudioElement playbackRate synchronized with speed toggle
  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.playbackRate = speed;
    }
  }, [speed]);

  // Audio-Master Playback Controller (when soundEnabled)
  useEffect(() => {
    if (!isOpen || !isPlaying || !soundEnabled) {
      stopAudioElement();
      return;
    }
    if (!currentTrack) {
      stopAudioElement();
      return;
    }

    const token = ++activePlayTokenRef.current;
    let audioEl = audioElRef.current;
    if (!audioEl) {
      audioEl = new Audio();
      audioElRef.current = audioEl;
    }

    const srcChanged = audioEl.src !== currentTrack.blobUrl;
    if (srcChanged) {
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
        // Ignore seek errors before media is ready
      }
    };

    if (audioEl.readyState >= 1) {
      applySeek();
    } else if (safeSeek > 0.05) {
      onMeta = () => {
        applySeek();
      };
      audioEl.addEventListener('loadedmetadata', onMeta, { once: true });
    }

    audioEl.onended = () => {
      if (activePlayTokenRef.current !== token) return;
      if (chapterId < TUTORIAL_CHAPTERS.length - 1) {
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
    // Intentionally sync only when active track/chapter/voice/play changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterId, currentTrack, isOpen, isPlaying, soundEnabled, voice]);

  // Wall-clock Playback Controller (only when muted: soundEnabled === false)
  useEffect(() => {
    if (!isOpen || !isPlaying || soundEnabled) {
      lastWallTickRef.current = null;
      return;
    }

    let rafId = 0;
    const step = (now: number) => {
      if (lastWallTickRef.current !== null) {
        const dt = Math.min(0.1, (now - lastWallTickRef.current) / 1000) * speed;
        const chDur = chapterDurations[chapterId] ?? 12;
        setLocalSec((prev) => {
          const next = prev + dt;
          if (next >= chDur) {
            if (chapterId < TUTORIAL_CHAPTERS.length - 1) {
              setChapterId((c) => Math.min(TUTORIAL_CHAPTERS.length - 1, c + 1));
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
  }, [chapterDurations, chapterId, isOpen, isPlaying, soundEnabled, speed]);

  const jumpToChapter = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(TUTORIAL_CHAPTERS.length - 1, idx));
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
      let targetCh = TUTORIAL_CHAPTERS.length - 1;
      let targetLocal = 0;
      for (let i = 0; i < TUTORIAL_CHAPTERS.length; i++) {
        const start = chapterStarts[i];
        const dur = chapterDurations[i];
        if (clamped <= start + dur || i === TUTORIAL_CHAPTERS.length - 1) {
          targetCh = i;
          targetLocal = Math.max(0, Math.min(dur, clamped - start));
          break;
        }
      }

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

  const handleTogglePlay = useCallback(() => {
    setAudioError(null);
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
  }, [isFinished, localSec, stopAudioElement]);

  // Keyboard shortcuts inside modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        jumpToChapter(chapterId - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        jumpToChapter(chapterId + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chapterId, handleTogglePlay, isOpen, jumpToChapter, onClose]);

  if (!isOpen) return null;

  // Resolve exact cue & intra-cue normalized progress [0..1]
  const cueState = resolveActiveCue(currentChapterDef, currentTrack, localSec);
  const { cueIdx, cueT, subtitle: activeSubtitle } = cueState;
  const chId = currentChapterDef.id;

  // Coordinate mapping inside simulated SVG viewport (700 x 394)
  const ruler = 22;
  const fieldScaleProgress =
    chId === 0
      ? cueIdx === 0
        ? easeInOut(segmentProgress(cueT, 0.42, 0.96))
        : 1
      : 1;
  const fieldMetersW = Math.round(lerp(24, 32, fieldScaleProgress));
  const fieldMetersH = Math.round(lerp(16, 20, fieldScaleProgress));
  const pxPerMeter = lerp(23, 19.5, fieldScaleProgress);
  const originX = 42;
  const originY = 40;
  const toScreen = (wx: number, wy: number) => ({
    x: originX + wx * pxPerMeter,
    y: originY + wy * pxPerMeter,
  });

  // Active toolbar button highlight synced directly with cueIdx
  let activeToolId: string = 'select';
  if (chId === 0 && (cueIdx === 1 ? cueT >= 0.42 : cueIdx === 2 && cueT < 0.78)) {
    activeToolId = 'rect';
  } else if (chId === 1 && cueIdx === 0 && cueT >= 0.25 && cueT < 0.92) {
    activeToolId = 'obstacle_rect';
  } else if (chId === 2 && cueIdx === 0 && cueT >= 0.22 && cueT < 0.95) {
    activeToolId = 'obstacle_poly';
  } else if (chId === 3 && cueIdx === 0 && cueT >= 0.24 && cueT < 0.9) {
    activeToolId = 'tree';
  }

  // Lawn contour progression
  const showRectDrawPreview = chId === 0 && cueIdx === 2 && cueT < 0.72;
  const rectDrawT =
    chId === 0 && cueIdx === 2
      ? easeInOut(segmentProgress(cueT, 0.05, 0.72))
      : 1;
  const showFinalLawn = chId > 0 || (chId === 0 && cueIdx === 2 && cueT >= 0.72);

  // Ch1: corners inserted in cue 1, notch pulled inward in cue 2
  const addedNotchCorners =
    chId > 1 || (chId === 1 && (cueIdx === 2 || (cueIdx === 1 && cueT >= 0.5)));
  const notchPull =
    chId === 1
      ? cueIdx === 2
        ? easeInOut(segmentProgress(cueT, 0.12, 0.84))
        : 0
      : chId > 1
        ? 1
        : 0;

  // Ch4: Side 1 edited from 14m to 15.5m when Enter is pressed in cue 2
  const side1Edit =
    chId === 4
      ? cueIdx === 2
        ? easeInOut(segmentProgress(cueT, 0.22, 0.78))
        : 0
      : chId > 4
        ? 1
        : 0;
  const lawnTopRightX = lerp(16, 17.5, side1Edit);

  const lawnPts =
    notchPull > 0.01
      ? [
          { x: 2, y: 2 },
          { x: lawnTopRightX, y: 2 },
          { x: 16, y: 11 },
          { x: lerp(2, 9, notchPull), y: 11 },
          { x: lerp(2, 9, notchPull), y: 7 },
          { x: 2, y: 7 },
        ]
      : addedNotchCorners && chId === 1
        ? [
            { x: 2, y: 2 },
            { x: lawnTopRightX, y: 2 },
            { x: 16, y: 11 },
            { x: 2, y: 11 },
            { x: 2, y: 7 },
          ]
        : [
            { x: 2, y: 2 },
            { x: lawnTopRightX, y: 2 },
            { x: 16, y: 11 },
            { x: 2, y: 11 },
          ];

  // Ch1 House progression
  const showHousePreview =
    chId === 1 && cueIdx === 0 && cueT >= 0.34 && cueT < 0.84;
  const houseDrawT =
    chId === 1 && cueIdx === 0
      ? easeInOut(segmentProgress(cueT, 0.34, 0.84))
      : 1;
  const showFinalHouse =
    chId > 1 || (chId === 1 && (cueIdx > 0 || (cueIdx === 0 && cueT >= 0.84)));

  // Ch2 Path progression
  const pathPoints = [
    { x: 10.5, y: 12.2 },
    { x: 12.5, y: 12.2 },
    { x: 14.2, y: 3.0 },
    { x: 12.2, y: 3.0 },
  ];
  const pathClickStage =
    chId === 2 && cueIdx === 0
      ? Math.min(4, Math.floor(segmentProgress(cueT, 0.28, 0.88) * 4) + 1)
      : 4;
  const showPathPolyPreview =
    chId === 2 && cueIdx === 0 && cueT >= 0.28 && cueT < 0.9;
  const showFinalPath =
    chId > 2 || (chId === 2 && (cueIdx > 0 || (cueIdx === 0 && cueT >= 0.9)));
  const pathEdgeHovered =
    chId === 2 && ((cueIdx === 1 && cueT >= 0.45) || cueIdx === 2);
  const pathCurveT =
    chId === 2
      ? cueIdx === 2
        ? easeInOut(segmentProgress(cueT, 0.1, 0.84))
        : 0
      : chId > 2
        ? 1
        : 0;
  const pathCurves =
    pathCurveT > 0.02
      ? [
          null,
          { x: lerp(13.35, 15.1, pathCurveT), y: 7.6 },
          null,
          { x: lerp(11.35, 13.0, pathCurveT), y: 7.6 },
        ]
      : undefined;

  // Ch3 Tree progression
  const showTree =
    chId > 3 || (chId === 3 && (cueIdx > 0 || (cueIdx === 0 && cueT >= 0.72)));
  const treeScaleDragT =
    chId === 3
      ? cueIdx === 1
        ? easeInOut(segmentProgress(cueT, 0.16, 0.86))
        : cueIdx === 2
          ? 1
          : 0
      : 1;
  const treeScaleApplyT =
    chId === 3 && cueIdx === 2
      ? easeInOut(segmentProgress(cueT, 0.72, 0.94))
      : chId > 3
        ? 1
        : 0;
  const treeRadius = lerp(2.0, 2.7, treeScaleDragT) + treeScaleApplyT * 0.3;
  const treePercentDraft =
    chId === 3 && cueIdx === 2
      ? cueT < 0.35
        ? '135'
        : cueT < 0.5
          ? '15'
          : '150'
      : String(Math.round((treeRadius / 2) * 100));

  // Ch4 Rename & Edge Input progression
  const isRenamingOnCanvas =
    chId === 4 && cueIdx === 0 && cueT >= 0.34 && cueT < 0.95;
  const renameTypeT =
    chId === 4 && cueIdx === 0 ? segmentProgress(cueT, 0.4, 0.9) : 1;
  const fullNewName = 'Южный газон';
  const lawnName =
    chId < 4
      ? 'Газон 1'
      : chId === 4 && cueIdx === 0 && cueT < 0.4
        ? 'Газон 1'
        : chId === 4 && cueIdx === 0 && cueT < 0.92
          ? fullNewName.slice(
              0,
              Math.max(1, Math.round(renameTypeT * fullNewName.length))
            )
          : fullNewName;

  const isEditingEdgeInput =
    chId === 4 && ((cueIdx === 1 && cueT >= 0.32) || (cueIdx === 2 && cueT < 0.25));
  const edgeDraftText =
    chId === 4 && cueIdx === 1
      ? cueT < 0.48
        ? '14'
        : cueT < 0.66
          ? '15.'
          : '15.5'
      : '15.5';

  // Ch5 Sprinklers, SVG Export, Send to Engineer
  const showSprinklers = chId === 5 && (cueIdx > 0 || cueT >= 0.28);
  const sprinklerReveal =
    chId === 5
      ? cueIdx === 0
        ? easeInOut(segmentProgress(cueT, 0.28, 0.86))
        : 1
      : 0;
  const svgButtonHighlight =
    chId === 5 && cueIdx === 1 && cueT >= 0.42;
  const sendButtonHighlight =
    chId === 5 && cueIdx === 2 && cueT >= 0.36;

  const demoSprinklers = [
    { x: 2, y: 2, r: 5.5, a1: 0, a2: 90 },
    { x: 9.75, y: 2, r: 5.5, a1: 0, a2: 180 },
    { x: lawnTopRightX, y: 2, r: 5.5, a1: 90, a2: 180 },
    { x: 16, y: 6.5, r: 5.5, a1: 90, a2: 270 },
    { x: 16, y: 11, r: 5.5, a1: 180, a2: 270 },
    { x: 9, y: 11, r: 4.5, a1: 180, a2: 270 },
    { x: 9, y: 7, r: 4.5, a1: 180, a2: 360 },
    { x: 2, y: 7, r: 4.5, a1: 270, a2: 360 },
  ];

  // Virtual cursor choreography locked to each cue
  let cursorScreen = { x: 260, y: 190 };
  let cursorBadge: string | null = null;
  let cursorRipple = false;

  if (chId === 0) {
    if (cueIdx === 0) {
      const move = easeInOut(segmentProgress(cueT, 0, 0.32));
      cursorScreen = { x: lerp(220, 114, move), y: lerp(200, 372, move) };
      cursorRipple = cueT >= 0.32 && cueT <= 0.48;
      cursorBadge = cueT >= 0.32 ? '32 × 20 м' : null;
    } else if (cueIdx === 1) {
      if (cueT < 0.48) {
        const move = easeInOut(segmentProgress(cueT, 0, 0.38));
        cursorScreen = { x: lerp(114, 100, move), y: lerp(372, 18, move) };
        cursorRipple = cueT >= 0.38;
      } else {
        const move = easeInOut(segmentProgress(cueT, 0.52, 0.96));
        const target = toScreen(2, 2);
        cursorScreen = {
          x: lerp(100, target.x, move),
          y: lerp(18, target.y, move),
        };
      }
    } else {
      const p1 = toScreen(2, 2);
      const p2 = toScreen(16, 11);
      const dragT = easeInOut(segmentProgress(cueT, 0.05, 0.72));
      cursorScreen = { x: lerp(p1.x, p2.x, dragT), y: lerp(p1.y, p2.y, dragT) };
      cursorBadge = cueT < 0.72 ? 'ЛКМ + тянуть' : null;
      cursorRipple = cueT >= 0.72 && cueT <= 0.84;
    }
  } else if (chId === 1) {
    if (cueIdx === 0) {
      if (cueT < 0.3) {
        const move = easeInOut(segmentProgress(cueT, 0, 0.24));
        const h1 = toScreen(2, 7);
        cursorScreen = {
          x: lerp(237, h1.x, segmentProgress(cueT, 0.16, 0.3)),
          y: lerp(18, h1.y, segmentProgress(cueT, 0.16, 0.3)),
        };
        if (cueT < 0.18) {
          cursorScreen = { x: lerp(280, 237, move), y: lerp(160, 18, move) };
          cursorRipple = cueT >= 0.14;
        }
      } else {
        const h1 = toScreen(2, 7);
        const h2 = toScreen(9, 11.5);
        cursorScreen = {
          x: lerp(h1.x, h2.x, houseDrawT),
          y: lerp(h1.y, h2.y, houseDrawT),
        };
        cursorBadge = cueT < 0.84 ? 'ЛКМ' : null;
      }
    } else if (cueIdx === 1) {
      const ptA = toScreen(2, 7);
      const ptB = toScreen(9, 11);
      if (cueT < 0.28) {
        const m = easeInOut(segmentProgress(cueT, 0, 0.22));
        cursorScreen = { x: lerp(180, 35, m), y: lerp(180, 18, m) };
        cursorRipple = cueT >= 0.2;
      } else if (cueT < 0.62) {
        const m = easeInOut(segmentProgress(cueT, 0.28, 0.48));
        cursorScreen = { x: lerp(35, ptA.x, m), y: lerp(18, ptA.y, m) };
        cursorRipple = cueT >= 0.48 && cueT <= 0.6;
        cursorBadge = 'ЛКМ (+угол)';
      } else {
        const m = easeInOut(segmentProgress(cueT, 0.62, 0.82));
        cursorScreen = { x: lerp(ptA.x, ptB.x, m), y: lerp(ptA.y, ptB.y, m) };
        cursorRipple = cueT >= 0.82 && cueT <= 0.94;
        cursorBadge = 'ЛКМ (+угол)';
      }
    } else {
      const fromPt = toScreen(2, 11);
      const toPt = toScreen(9, 7);
      cursorScreen = {
        x: lerp(fromPt.x, toPt.x, notchPull),
        y: lerp(fromPt.y, toPt.y, notchPull),
      };
      cursorBadge = cueT < 0.84 ? 'ЛКМ' : null;
    }
  } else if (chId === 2) {
    if (cueIdx === 0) {
      if (cueT < 0.26) {
        const m = easeInOut(segmentProgress(cueT, 0, 0.2));
        cursorScreen = { x: lerp(190, 299, m), y: lerp(160, 18, m) };
        cursorRipple = cueT >= 0.18;
      } else {
        const pt = pathPoints[Math.min(pathPoints.length - 1, pathClickStage - 1)];
        cursorScreen = toScreen(pt.x, pt.y);
        cursorBadge = 'ЛКМ (точка)';
        cursorRipple = ((cueT - 0.26) * 6) % 1 > 0.72;
      }
    } else if (cueIdx === 1) {
      const pStart = toScreen(12.2, 3.0);
      const pEdge = toScreen(13.35, 7.6);
      const m = easeInOut(segmentProgress(cueT, 0.05, 0.65));
      cursorScreen = {
        x: lerp(pStart.x, pEdge.x, m),
        y: lerp(pStart.y, pEdge.y, m),
      };
      cursorBadge = cueT >= 0.55 ? 'ПКМ · дуга' : null;
    } else {
      const startCurve = toScreen(13.35, 7.6);
      const endCurve = toScreen(15.1, 7.6);
      cursorScreen = {
        x: lerp(startCurve.x, endCurve.x, pathCurveT),
        y: lerp(startCurve.y, endCurve.y, pathCurveT),
      };
      cursorBadge = cueT < 0.84 ? 'ПКМ (тянуть)' : null;
    }
  } else if (chId === 3) {
    if (cueIdx === 0) {
      const spot = toScreen(19.5, 6.0);
      if (cueT < 0.34) {
        const m = easeInOut(segmentProgress(cueT, 0, 0.24));
        cursorScreen = { x: lerp(260, 369, m), y: lerp(160, 18, m) };
        cursorRipple = cueT >= 0.24;
      } else {
        const m = easeInOut(segmentProgress(cueT, 0.34, 0.7));
        cursorScreen = { x: lerp(369, spot.x, m), y: lerp(18, spot.y, m) };
        cursorRipple = cueT >= 0.7 && cueT <= 0.84;
        cursorBadge = cueT >= 0.66 ? 'ЛКМ' : null;
      }
    } else if (cueIdx === 1) {
      const rim = toScreen(19.5 + treeRadius, 6.0);
      cursorScreen = rim;
      cursorBadge = 'Масштаб кроны';
    } else {
      if (cueT < 0.65) {
        const m = easeInOut(segmentProgress(cueT, 0, 0.28));
        const rimStart = toScreen(19.5 + 2.7, 6.0);
        cursorScreen = { x: lerp(rimStart.x, 574, m), y: lerp(rimStart.y, 203, m) };
        cursorRipple = cueT >= 0.26 && cueT <= 0.36;
      } else {
        const m = easeInOut(segmentProgress(cueT, 0.65, 0.76));
        cursorScreen = { x: lerp(574, 647, m), y: 203 };
        cursorRipple = cueT >= 0.76 && cueT <= 0.9;
      }
    }
  } else if (chId === 4) {
    if (cueIdx === 0) {
      const labelPos = toScreen(9.5, 5.2);
      const m = easeInOut(segmentProgress(cueT, 0, 0.26));
      cursorScreen = { x: lerp(280, labelPos.x, m), y: lerp(220, labelPos.y, m) };
      cursorRipple = cueT >= 0.26 && cueT <= 0.38;
      cursorBadge = cueT >= 0.16 && cueT <= 0.42 ? '2× клик / F2' : null;
    } else if (cueIdx === 1) {
      const labelPos = toScreen(9.5, 5.2);
      const m = easeInOut(segmentProgress(cueT, 0, 0.32));
      cursorScreen = { x: lerp(labelPos.x, 636, m), y: lerp(labelPos.y, 142, m) };
      cursorRipple = cueT >= 0.3 && cueT <= 0.4;
    } else {
      cursorScreen = { x: 636, y: 142 };
      cursorBadge = cueT < 0.34 ? 'Enter ↵' : null;
      cursorRipple = cueT >= 0.16 && cueT <= 0.3;
    }
  } else {
    if (cueIdx === 0) {
      const m = easeInOut(segmentProgress(cueT, 0, 0.26));
      cursorScreen = { x: lerp(340, 476, m), y: lerp(180, 18, m) };
      cursorRipple = cueT >= 0.26 && cueT <= 0.38;
    } else if (cueIdx === 1) {
      const m = easeInOut(segmentProgress(cueT, 0, 0.45));
      cursorScreen = { x: lerp(476, 607, m), y: lerp(18, 311, m) };
      cursorRipple = cueT >= 0.48 && cueT <= 0.64;
    } else {
      const m = easeInOut(segmentProgress(cueT, 0, 0.38));
      cursorScreen = { x: lerp(607, 607, m), y: lerp(311, 346, m) };
      cursorRipple = cueT >= 0.4 && cueT <= 0.56;
    }
  }

  // Compute exact live geometry metrics for the simulated CAD scene
  const simShapes: LawnShape[] = [];
  if (showRectDrawPreview && rectDrawT > 0.01) {
    simShapes.push({
      id: 'vt-lawn',
      kind: 'rect',
      zoneType: 'lawn',
      name: lawnName,
      x: 2,
      y: 2,
      width: 14 * rectDrawT,
      height: 9 * rectDrawT,
    });
  } else if (showFinalLawn) {
    simShapes.push({
      id: 'vt-lawn',
      kind: 'polygon',
      zoneType: 'lawn',
      name: lawnName,
      points: lawnPts,
    });
  }

  let simHouseShape: LawnShape | null = null;
  if (showHousePreview && houseDrawT > 0.01) {
    simHouseShape = {
      id: 'vt-house',
      kind: 'rect',
      zoneType: 'obstacle',
      name: 'Дом 1',
      x: 2,
      y: 7,
      width: 7 * houseDrawT,
      height: 4.5 * houseDrawT,
    };
    simShapes.push(simHouseShape);
  } else if (showFinalHouse) {
    simHouseShape = {
      id: 'vt-house',
      kind: 'rect',
      zoneType: 'obstacle',
      name: 'Дом 1',
      x: 2,
      y: 7,
      width: 7,
      height: 4.5,
    };
    simShapes.push(simHouseShape);
  }

  if (showFinalPath) {
    simShapes.push({
      id: 'vt-path',
      kind: 'polygon',
      zoneType: 'obstacle',
      name: 'Дорожка 1',
      points: pathPoints,
      ...(pathCurves ? { edgeCurves: pathCurves } : {}),
    });
  }

  const simSummary = calculateSiteSummary(simShapes);
  const netAreaDisplay = simSummary.netLawnArea;
  const netPerimeterDisplay = simSummary.totalPerimeter;
  const obstacleAreaDisplay = simSummary.obstacleArea;
  const houseAreaDisplay = simHouseShape ? roundTo(shapeArea(simHouseShape), 1) : 0;

  const side1Len = roundTo(distance(lawnPts[0], lawnPts[1]), 1);
  const side2Len = roundTo(distance(lawnPts[1], lawnPts[2]), 1);
  const side3Len = roundTo(distance(lawnPts[2], lawnPts[3]), 1);
  const side4Len = roundTo(
    distance(lawnPts[3], lawnPts[4] ?? lawnPts[0]),
    1
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141C18]/75 backdrop-blur-xs p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="video-tutorial-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl bg-white border border-[#DCE2D8] rounded-xl overflow-hidden shadow-2xl flex flex-col max-h-[94vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#DCE2D8] bg-[#F9FAF8] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#57665E] mb-0.5">
              <span>Видеоинструкция</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tech tabular-nums">
                Шаг {currentChapterDef.code} из 06
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tech tabular-nums">
                {formatClock(totalDuration)}
              </span>
              <span aria-hidden="true">·</span>
              <span>Синхронизация с голосом</span>
            </div>
            <h2
              id="video-tutorial-title"
              className="font-display text-base sm:text-lg font-bold text-[#141C18] truncate"
            >
              Как начертить свой участок в конструкторе <BrandName />
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть видеоинструкцию"
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-[#DCE2D8] bg-white text-[#2F3B34] hover:bg-[#EEF1EC] transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Simulated CAD Video Stage */}
        <div className="overflow-y-auto flex-1">
          <div
            className="relative bg-[#141C18] select-none cursor-pointer"
            onClick={handleTogglePlay}
          >
            {/* 16:9 CAD Screencast Viewport */}
            <div className="relative w-full aspect-[16/9] max-h-[54vh] bg-[#F3F5F1] overflow-hidden">
              <svg
                viewBox="0 0 700 394"
                className="w-full h-full block"
                preserveAspectRatio="xMidYMid meet"
              >
                <defs>
                  <pattern
                    id="vt-lawn-hatch"
                    width="8"
                    height="8"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="8"
                      stroke="#16A34A"
                      strokeWidth="1"
                      strokeOpacity="0.14"
                    />
                  </pattern>
                  <pattern
                    id="vt-obs-hatch"
                    width="7"
                    height="7"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(-45)"
                  >
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="7"
                      stroke="#475569"
                      strokeWidth="1.4"
                      strokeOpacity="0.25"
                    />
                  </pattern>
                </defs>

                {/* Simulated Mini CAD Top Bar */}
                <rect x={0} y={0} width={700} height={36} fill="#F9FAF8" />
                <line
                  x1={0}
                  y1={36}
                  x2={700}
                  y2={36}
                  stroke="#DCE2D8"
                  strokeWidth={1}
                />

                {[
                  { id: 'select', label: 'Выбор', x: 10, w: 50 },
                  { id: 'rect', label: 'Прямоуг.', x: 66, w: 68 },
                  { id: 'polygon', label: 'Многоуг.', x: 140, w: 68 },
                  { id: 'obstacle_rect', label: 'Дом', x: 214, w: 46 },
                  { id: 'obstacle_poly', label: 'Дорожка', x: 266, w: 66 },
                  { id: 'tree', label: 'Дерево', x: 338, w: 62 },
                ].map((btn) => {
                  const isAct = activeToolId === btn.id;
                  return (
                    <g key={btn.id}>
                      <rect
                        x={btn.x}
                        y={7}
                        width={btn.w}
                        height={22}
                        rx={4}
                        fill={isAct ? '#141C18' : '#FFFFFF'}
                        stroke={isAct ? '#141C18' : '#DCE2D8'}
                        strokeWidth={1}
                      />
                      <text
                        x={btn.x + btn.w / 2}
                        y={21.5}
                        textAnchor="middle"
                        fill={isAct ? '#FFFFFF' : '#2F3B34'}
                        fontSize={9.5}
                        fontWeight={600}
                      >
                        {btn.label}
                      </text>
                    </g>
                  );
                })}

                {/* Simulated Sprinkler Layer Toggle */}
                <rect
                  x={446}
                  y={7}
                  width={60}
                  height={22}
                  rx={4}
                  fill={showSprinklers ? '#EFF8FF' : '#FFFFFF'}
                  stroke={showSprinklers ? '#0284C7' : '#DCE2D8'}
                  strokeWidth={showSprinklers ? 1.4 : 1}
                />
                <text
                  x={476}
                  y={21.5}
                  textAnchor="middle"
                  fill={showSprinklers ? '#0369A1' : '#57665E'}
                  fontSize={9.5}
                  fontWeight={600}
                >
                  Полив
                </text>

                {/* Canvas Left Area (0..515) */}
                <rect x={0} y={36} width={515} height={358} fill="#F3F5F1" />

                {/* Active Plot Paper */}
                <rect
                  x={originX}
                  y={originY}
                  width={fieldMetersW * pxPerMeter}
                  height={fieldMetersH * pxPerMeter}
                  fill="#FFFFFF"
                  stroke="#94A3B8"
                  strokeWidth={1}
                  strokeDasharray="5 3"
                />

                {/* Grid Lines */}
                {Array.from({ length: 26 }, (_, i) => {
                  const gx = originX + i * 2 * pxPerMeter;
                  if (gx < 22 || gx > 515) return null;
                  return (
                    <line
                      key={`vx-${i}`}
                      x1={gx}
                      y1={36 + ruler}
                      x2={gx}
                      y2={394}
                      stroke={i % 2 === 0 ? '#D5DDD0' : '#E9EEE6'}
                      strokeWidth={0.8}
                    />
                  );
                })}
                {Array.from({ length: 18 }, (_, i) => {
                  const gy = originY + i * 2 * pxPerMeter;
                  if (gy < 36 + ruler || gy > 394) return null;
                  return (
                    <line
                      key={`hy-${i}`}
                      x1={ruler}
                      y1={gy}
                      x2={515}
                      y2={gy}
                      stroke={i % 2 === 0 ? '#D5DDD0' : '#E9EEE6'}
                      strokeWidth={0.8}
                    />
                  );
                })}

                {/* Drawn Lawn Preview / Final Lawn */}
                {showRectDrawPreview &&
                  (() => {
                    const p1 = toScreen(2, 2);
                    const w = 14 * rectDrawT * pxPerMeter;
                    const h = 9 * rectDrawT * pxPerMeter;
                    return (
                      <g>
                        <rect
                          x={p1.x}
                          y={p1.y}
                          width={w}
                          height={h}
                          fill="rgba(21, 128, 61, 0.18)"
                          stroke="#15803D"
                          strokeWidth={1.8}
                          strokeDasharray="5 3"
                        />
                        {w > 35 && (
                          <g transform={`translate(${p1.x + w / 2}, ${p1.y - 12})`}>
                            <rect
                              x={-24}
                              y={-8}
                              width={48}
                              height={16}
                              rx={3}
                              fill="#141C18"
                            />
                            <text
                              x={0}
                              y={3}
                              textAnchor="middle"
                              fill="#FFFFFF"
                              fontSize={9.5}
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {formatMeters(14 * rectDrawT)}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })()}

                {showFinalLawn &&
                  (() => {
                    const d = polygonToSvgPath(lawnPts, undefined, (pt) =>
                      toScreen(pt.x, pt.y)
                    );
                    const topLeft = toScreen(2, 2);
                    const topRight = toScreen(lawnTopRightX, 2);
                    const botRight = toScreen(16, 11);
                    const labelPt = toScreen(9.5, 5.2);

                    return (
                      <g>
                        <path
                          d={d}
                          fill="rgba(34, 197, 94, 0.16)"
                          stroke={chId === 1 || chId === 4 ? '#0F172A' : '#15803D'}
                          strokeWidth={1.8}
                          strokeLinejoin="round"
                        />
                        <path d={d} fill="url(#vt-lawn-hatch)" />

                        {/* Top CAD Dimension */}
                        <line
                          x1={topLeft.x}
                          y1={topLeft.y - 12}
                          x2={topRight.x}
                          y2={topRight.y - 12}
                          stroke="#0F172A"
                          strokeWidth={1}
                        />
                        <rect
                          x={(topLeft.x + topRight.x) / 2 - 22}
                          y={topLeft.y - 20}
                          width={44}
                          height={15}
                          rx={3}
                          fill="#FFFFFF"
                          stroke={
                            chId === 4 && (cueIdx === 1 || cueIdx === 2)
                              ? '#15803D'
                              : '#94A3B8'
                          }
                          strokeWidth={chId === 4 && cueIdx === 2 ? 1.4 : 0.9}
                        />
                        <text
                          x={(topLeft.x + topRight.x) / 2}
                          y={topLeft.y - 9.5}
                          textAnchor="middle"
                          fill="#0F172A"
                          fontSize={9.5}
                          fontWeight={600}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {formatMeters(lawnTopRightX - 2)}
                        </text>

                        {/* Right CAD Dimension */}
                        <line
                          x1={Math.max(topRight.x, botRight.x) + 14}
                          y1={topRight.y}
                          x2={Math.max(topRight.x, botRight.x) + 14}
                          y2={botRight.y}
                          stroke="#0F172A"
                          strokeWidth={1}
                        />
                        <rect
                          x={Math.max(topRight.x, botRight.x) + 2}
                          y={(topRight.y + botRight.y) / 2 - 8}
                          width={38}
                          height={15}
                          rx={3}
                          fill="#FFFFFF"
                          stroke="#94A3B8"
                          strokeWidth={0.9}
                        />
                        <text
                          x={Math.max(topRight.x, botRight.x) + 21}
                          y={(topRight.y + botRight.y) / 2 + 2.5}
                          textAnchor="middle"
                          fill="#0F172A"
                          fontSize={9.5}
                          fontWeight={600}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {formatMeters(side2Len)}
                        </text>

                        {/* Vertex handles in Ch1 */}
                        {chId === 1 &&
                          cueIdx >= 1 &&
                          lawnPts.map((pt, idx) => {
                            const sc = toScreen(pt.x, pt.y);
                            return (
                              <circle
                                key={`vt-v-${idx}`}
                                cx={sc.x}
                                cy={sc.y}
                                r={4.2}
                                fill="#FFFFFF"
                                stroke="#0F172A"
                                strokeWidth={1.6}
                              />
                            );
                          })}

                        {/* Lawn Name & Area */}
                        {isRenamingOnCanvas ? (
                          <g>
                            <rect
                              x={labelPt.x - 46}
                              y={labelPt.y - 12}
                              width={92}
                              height={20}
                              rx={3}
                              fill="#FFFFFF"
                              stroke="#15803D"
                              strokeWidth={1.6}
                            />
                            <text
                              x={labelPt.x}
                              y={labelPt.y + 1.5}
                              textAnchor="middle"
                              fill="#141C18"
                              fontSize={10}
                              fontWeight={600}
                            >
                              {lawnName}|
                            </text>
                          </g>
                        ) : (
                          <text
                            x={labelPt.x}
                            y={labelPt.y}
                            textAnchor="middle"
                            fill="#14532D"
                            fontSize={10.5}
                            fontWeight={600}
                          >
                            {lawnName}
                          </text>
                        )}
                        <text
                          x={labelPt.x}
                          y={labelPt.y + 14}
                          textAnchor="middle"
                          fill="#15803D"
                          fontSize={9.5}
                          fontWeight={600}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {formatArea(netAreaDisplay)}
                        </text>
                      </g>
                    );
                  })()}

                {/* House Draw Preview & Final House */}
                {showHousePreview &&
                  (() => {
                    const h1 = toScreen(2, 7);
                    return (
                      <rect
                        x={h1.x}
                        y={h1.y}
                        width={7 * houseDrawT * pxPerMeter}
                        height={4.5 * houseDrawT * pxPerMeter}
                        fill="rgba(71, 85, 105, 0.2)"
                        stroke="#334155"
                        strokeWidth={1.6}
                        strokeDasharray="4 3"
                      />
                    );
                  })()}

                {showFinalHouse &&
                  (() => {
                    const h1 = toScreen(2, 7);
                    const hw = 7 * pxPerMeter;
                    const hh = 4.5 * pxPerMeter;
                    return (
                      <g>
                        <rect
                          x={h1.x}
                          y={h1.y}
                          width={hw}
                          height={hh}
                          fill="#E2E8F0"
                          stroke="#475569"
                          strokeWidth={1.5}
                        />
                        <rect
                          x={h1.x}
                          y={h1.y}
                          width={hw}
                          height={hh}
                          fill="url(#vt-obs-hatch)"
                        />
                        <text
                          x={h1.x + hw / 2}
                          y={h1.y + hh / 2 - 2}
                          textAnchor="middle"
                          fill="#334155"
                          fontSize={10}
                          fontWeight={600}
                        >
                          Дом 1
                        </text>
                        <text
                          x={h1.x + hw / 2}
                          y={h1.y + hh / 2 + 11}
                          textAnchor="middle"
                          fill="#475569"
                          fontSize={9}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {formatArea(houseAreaDisplay)}
                        </text>
                      </g>
                    );
                  })()}

                {/* Path Poly Preview & Final Curved Path */}
                {showPathPolyPreview &&
                  (() => {
                    const visiblePts = pathPoints
                      .slice(0, pathClickStage)
                      .map((p) => toScreen(p.x, p.y));
                    return (
                      <g>
                        <polyline
                          points={visiblePts.map((p) => `${p.x},${p.y}`).join(' ')}
                          fill="none"
                          stroke="#334155"
                          strokeWidth={1.8}
                        />
                        {visiblePts.map((p, idx) => (
                          <circle
                            key={`pp-${idx}`}
                            cx={p.x}
                            cy={p.y}
                            r={3.5}
                            fill={idx === 0 ? '#334155' : '#FFFFFF'}
                            stroke="#0F172A"
                            strokeWidth={1.2}
                          />
                        ))}
                      </g>
                    );
                  })()}

                {showFinalPath &&
                  (() => {
                    const pathD = polygonToSvgPath(
                      pathPoints,
                      pathCurves,
                      (pt) => toScreen(pt.x, pt.y)
                    );
                    const cPt = pathCurves?.[1]
                      ? toScreen(pathCurves[1].x, pathCurves[1].y)
                      : toScreen(13.35, 7.6);
                    const sA = toScreen(pathPoints[1].x, pathPoints[1].y);
                    const sB = toScreen(pathPoints[2].x, pathPoints[2].y);
                    const ctrlPt =
                      pathCurves?.[1] &&
                      toScreen(
                        getQuadraticControlPoint(
                          pathPoints[1],
                          pathCurves[1],
                          pathPoints[2]
                        ).x,
                        getQuadraticControlPoint(
                          pathPoints[1],
                          pathCurves[1],
                          pathPoints[2]
                        ).y
                      );
                    return (
                      <g>
                        <path
                          d={pathD}
                          fill="#E2E8F0"
                          stroke={chId === 2 ? '#0F172A' : '#475569'}
                          strokeWidth={1.5}
                          strokeLinejoin="round"
                        />
                        <path d={pathD} fill="url(#vt-obs-hatch)" />

                        {pathEdgeHovered && (
                          <g>
                            {!ctrlPt && (
                              <line
                                x1={sA.x}
                                y1={sA.y}
                                x2={sB.x}
                                y2={sB.y}
                                stroke="#0284C7"
                                strokeWidth={2.5}
                              />
                            )}
                            {ctrlPt && (
                              <>
                                <line
                                  x1={sA.x}
                                  y1={sA.y}
                                  x2={ctrlPt.x}
                                  y2={ctrlPt.y}
                                  stroke="#0284C7"
                                  strokeWidth={1}
                                  strokeDasharray="3 3"
                                />
                                <line
                                  x1={ctrlPt.x}
                                  y1={ctrlPt.y}
                                  x2={sB.x}
                                  y2={sB.y}
                                  stroke="#0284C7"
                                  strokeWidth={1}
                                  strokeDasharray="3 3"
                                />
                              </>
                            )}
                            <circle
                              cx={cPt.x}
                              cy={cPt.y}
                              r={5}
                              fill="#0284C7"
                              stroke="#FFFFFF"
                              strokeWidth={1.6}
                            />
                          </g>
                        )}
                      </g>
                    );
                  })()}

                {/* Tree Top-Down Sketch & Rim Handles */}
                {showTree &&
                  (() => {
                    const tc = toScreen(19.5, 6.0);
                    const sr = treeRadius * pxPerMeter;
                    const canopyPath = buildTreeCanopyPath(tc.x, tc.y, sr);
                    const rimPoints = [
                      { x: tc.x + sr, y: tc.y },
                      { x: tc.x - sr, y: tc.y },
                      { x: tc.x, y: tc.y - sr },
                      { x: tc.x, y: tc.y + sr },
                    ];
                    return (
                      <g>
                        <ellipse
                          cx={tc.x + 3}
                          cy={tc.y + 4}
                          rx={sr * 0.96}
                          ry={sr * 0.94}
                          fill="rgba(20, 28, 24, 0.08)"
                        />
                        <path
                          d={canopyPath}
                          fill="rgba(22, 163, 74, 0.24)"
                          stroke={chId === 3 ? '#0F172A' : '#15803D'}
                          strokeWidth={1.6}
                        />
                        <circle
                          cx={tc.x}
                          cy={tc.y}
                          r={Math.max(3, sr * 0.14)}
                          fill="#5C4033"
                          stroke="#3E2723"
                          strokeWidth={1}
                        />
                        {chId === 3 &&
                          rimPoints.map((rp, idx) => (
                            <circle
                              key={`tr-${idx}`}
                              cx={rp.x}
                              cy={rp.y}
                              r={4.2}
                              fill="#15803D"
                              stroke="#FFFFFF"
                              strokeWidth={1.5}
                            />
                          ))}
                        <text
                          x={tc.x}
                          y={tc.y + sr + 13}
                          textAnchor="middle"
                          fill="#14532D"
                          fontSize={9}
                          fontWeight={600}
                        >
                          Дерево 1 · Ø {formatMeters(treeRadius * 2)}
                        </text>
                      </g>
                    );
                  })()}

                {/* Sprinklers Overlay */}
                {showSprinklers &&
                  demoSprinklers.map((sp, i) => {
                    const p = toScreen(sp.x, sp.y);
                    const rad = sp.r * pxPerMeter * sprinklerReveal;
                    const sector = describeArcSector(
                      p.x,
                      p.y,
                      rad,
                      sp.a1,
                      sp.a2
                    );
                    return (
                      <g key={`vt-sp-${i}`} opacity={sprinklerReveal}>
                        {sector && (
                          <path
                            d={sector}
                            fill="rgba(14, 165, 233, 0.16)"
                            stroke="#0284C7"
                            strokeWidth={0.9}
                            strokeDasharray="3 2"
                          />
                        )}
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={3.5}
                          fill="#0284C7"
                          stroke="#FFFFFF"
                          strokeWidth={1.2}
                        />
                      </g>
                    );
                  })}

                {/* Rulers (Top & Left) */}
                <rect x={0} y={36} width={515} height={ruler} fill="#F8FAFC" />
                <rect x={0} y={36} width={ruler} height={358} fill="#F8FAFC" />
                <line
                  x1={0}
                  y1={36 + ruler}
                  x2={515}
                  y2={36 + ruler}
                  stroke="#CBD5E1"
                  strokeWidth={1}
                />
                <line
                  x1={ruler}
                  y1={36}
                  x2={ruler}
                  y2={394}
                  stroke="#CBD5E1"
                  strokeWidth={1}
                />
                {Array.from({ length: 12 }, (_, i) => {
                  const m = i * 2;
                  const rx = originX + m * pxPerMeter;
                  if (rx < ruler + 8 || rx > 505) return null;
                  return (
                    <text
                      key={`rl-${i}`}
                      x={rx}
                      y={51}
                      textAnchor="middle"
                      fill="#64748B"
                      fontSize={8}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {m}
                    </text>
                  );
                })}

                {/* Bottom-left Field Size Pill */}
                <rect
                  x={28}
                  y={360}
                  width={158}
                  height={24}
                  rx={5}
                  fill="#FFFFFF"
                  stroke={
                    chId === 0 && cueIdx === 0 && cueT >= 0.3
                      ? '#15803D'
                      : '#CBD5E1'
                  }
                  strokeWidth={
                    chId === 0 && cueIdx === 0 && cueT >= 0.3 ? 1.5 : 1
                  }
                />
                <text
                  x={36}
                  y={375.5}
                  fill="#475569"
                  fontSize={8.5}
                  fontWeight={600}
                >
                  Поле (м):
                </text>
                <text
                  x={178}
                  y={375.5}
                  textAnchor="end"
                  fill="#0F172A"
                  fontSize={9}
                  fontWeight={700}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {fieldMetersW} × {fieldMetersH} ▾
                </text>

                {chId === 0 && cueIdx === 0 && cueT >= 0.3 && cueT <= 0.92 && (
                  <g>
                    <rect
                      x={82}
                      y={324}
                      width={104}
                      height={32}
                      rx={5}
                      fill="#FFFFFF"
                      stroke="#15803D"
                      strokeWidth={1.2}
                    />
                    <text
                      x={90}
                      y={337}
                      fill="#15803D"
                      fontSize={8.5}
                      fontWeight={700}
                    >
                      32 × 20 м ✓
                    </text>
                    <text x={90} y={349} fill="#64748B" fontSize={7.8}>
                      до 100 × 100 м
                    </text>
                  </g>
                )}

                {/* Right Simulated Inspector Panel (515..700) */}
                <rect x={515} y={36} width={185} height={358} fill="#FFFFFF" />
                <line
                  x1={515}
                  y1={36}
                  x2={515}
                  y2={394}
                  stroke="#DCE2D8"
                  strokeWidth={1}
                />

                {/* Summary Box */}
                <rect
                  x={527}
                  y={44}
                  width={161}
                  height={56}
                  rx={6}
                  fill="#F7F8F6"
                  stroke="#DCE2D8"
                />
                <text x={536} y={59} fill="#57665E" fontSize={8}>
                  Чистая площадь
                </text>
                <text
                  x={679}
                  y={59}
                  textAnchor="end"
                  fill="#15803D"
                  fontSize={9.5}
                  fontWeight={700}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {formatArea(netAreaDisplay)}
                </text>
                <text x={536} y={75} fill="#57665E" fontSize={8}>
                  Периметр полива
                </text>
                <text
                  x={679}
                  y={75}
                  textAnchor="end"
                  fill="#0369A1"
                  fontSize={9}
                  fontWeight={700}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {formatMeters(netPerimeterDisplay)}
                </text>
                <text x={536} y={91} fill="#57665E" fontSize={8}>
                  Исключённые зоны
                </text>
                <text
                  x={679}
                  y={91}
                  textAnchor="end"
                  fill="#475569"
                  fontSize={9}
                  fontWeight={600}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {formatArea(obstacleAreaDisplay)}
                </text>

                {/* Context Card in Simulated Inspector */}
                <rect
                  x={527}
                  y={104}
                  width={161}
                  height={165}
                  rx={6}
                  fill="#FFFFFF"
                  stroke="#DCE2D8"
                />
                <text
                  x={537}
                  y={122}
                  fill="#4A5850"
                  fontSize={9}
                  fontWeight={700}
                >
                  {chId === 3
                    ? 'Дерево 1 · Крона'
                    : chId === 5
                      ? 'Гидравлика участка'
                      : 'Стороны контура'}
                </text>

                {chId === 3 ? (
                  <g>
                    <text x={537} y={142} fill="#57665E" fontSize={8.5}>
                      Диаметр кроны
                    </text>
                    <rect
                      x={537}
                      y={148}
                      width={140}
                      height={22}
                      rx={4}
                      fill="#F7F8F6"
                      stroke="#DCE2D8"
                    />
                    <text
                      x={545}
                      y={162.5}
                      fill="#141C18"
                      fontSize={10}
                      fontWeight={600}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {formatMeters(treeRadius * 2)}
                    </text>

                    <text x={537} y={186} fill="#57665E" fontSize={8.5}>
                      Масштаб кроны (%)
                    </text>
                    <rect
                      x={537}
                      y={192}
                      width={74}
                      height={22}
                      rx={4}
                      fill="#FFFFFF"
                      stroke={cueIdx === 2 ? '#15803D' : '#DCE2D8'}
                      strokeWidth={cueIdx === 2 ? 1.4 : 1}
                    />
                    <text
                      x={545}
                      y={206.5}
                      fill="#141C18"
                      fontSize={10}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {treePercentDraft}%
                    </text>
                    <rect
                      x={617}
                      y={192}
                      width={60}
                      height={22}
                      rx={4}
                      fill={
                        cueIdx === 2 && cueT >= 0.72 ? '#15803D' : '#EEF1EC'
                      }
                      stroke={
                        cueIdx === 2 && cueT >= 0.72 ? '#15803D' : '#DCE2D8'
                      }
                    />
                    <text
                      x={647}
                      y={206}
                      textAnchor="middle"
                      fill={
                        cueIdx === 2 && cueT >= 0.72 ? '#FFFFFF' : '#141C18'
                      }
                      fontSize={8.5}
                      fontWeight={600}
                    >
                      Применить
                    </text>
                  </g>
                ) : chId === 5 ? (
                  <g>
                    {[
                      ['Дождевателей', '8 шт.', '#0369A1'],
                      ['Зон полива', '2', '#141C18'],
                      ['Расход воды', '2.15 м³/ч', '#141C18'],
                    ].map(([lbl, val, col], ri) => (
                      <g key={lbl}>
                        <text
                          x={537}
                          y={146 + ri * 26}
                          fill="#57665E"
                          fontSize={8.5}
                        >
                          {lbl}
                        </text>
                        <text
                          x={676}
                          y={146 + ri * 26}
                          textAnchor="end"
                          fill={col}
                          fontSize={9.5}
                          fontWeight={700}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {val}
                        </text>
                      </g>
                    ))}
                  </g>
                ) : (
                  <g>
                    {[
                      [
                        'Сторона 1',
                        chId === 4 && isEditingEdgeInput
                          ? edgeDraftText
                          : String(side1Len),
                        chId === 4 && (cueIdx === 1 || cueIdx === 2),
                      ],
                      ['Сторона 2', String(side2Len), false],
                      ['Сторона 3', String(side3Len), false],
                      ['Сторона 4', String(side4Len), false],
                    ].map(([lbl, val, active], ri) => (
                      <g key={String(lbl)}>
                        <text
                          x={537}
                          y={146 + ri * 26}
                          fill="#57665E"
                          fontSize={8.5}
                        >
                          {lbl}
                        </text>
                        <rect
                          x={614}
                          y={133 + ri * 26}
                          width={44}
                          height={18}
                          rx={3}
                          fill="#FFFFFF"
                          stroke={active ? '#15803D' : '#DCE2D8'}
                          strokeWidth={active ? 1.5 : 1}
                        />
                        <text
                          x={652}
                          y={145 + ri * 26}
                          textAnchor="end"
                          fill="#141C18"
                          fontSize={9.5}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {val}
                        </text>
                        <text
                          x={662}
                          y={145 + ri * 26}
                          fill="#57665E"
                          fontSize={8.5}
                        >
                          м
                        </text>
                      </g>
                    ))}
                  </g>
                )}

                {/* Bottom Simulated SVG Export Button */}
                <rect
                  x={527}
                  y={298}
                  width={161}
                  height={26}
                  rx={5}
                  fill={svgButtonHighlight ? '#EEF7F1' : '#FFFFFF'}
                  stroke={svgButtonHighlight ? '#15803D' : '#DCE2D8'}
                  strokeWidth={svgButtonHighlight ? 1.4 : 1}
                />
                <text
                  x={607.5}
                  y={314.5}
                  textAnchor="middle"
                  fill={svgButtonHighlight ? '#14532D' : '#2F3B34'}
                  fontSize={8.5}
                  fontWeight={600}
                >
                  {svgButtonHighlight
                    ? 'Скачан план-чертёж (.svg) ✓'
                    : 'Скачать план (SVG)'}
                </text>

                {/* Bottom Simulated CTA Button */}
                <rect
                  x={527}
                  y={332}
                  width={161}
                  height={28}
                  rx={6}
                  fill={sendButtonHighlight ? '#166534' : '#15803D'}
                  stroke={sendButtonHighlight ? '#86EFAC' : 'none'}
                  strokeWidth={sendButtonHighlight ? 2 : 0}
                />
                <text
                  x={607.5}
                  y={349.5}
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize={9}
                  fontWeight={600}
                >
                  {sendButtonHighlight
                    ? 'Передано инженеру на расчёт ✓'
                    : 'Отправить чертёж на расчёт'}
                </text>

                {/* Animated Virtual Mouse Cursor */}
                <g
                  transform={`translate(${cursorScreen.x}, ${cursorScreen.y})`}
                  className="pointer-events-none"
                >
                  {cursorRipple && (
                    <circle
                      cx={0}
                      cy={0}
                      r={13}
                      fill="rgba(21, 128, 61, 0.22)"
                      stroke="#15803D"
                      strokeWidth={1.5}
                    />
                  )}
                  <path
                    d="M 0 0 L 0 16 L 4.2 12.2 L 7.6 19 L 9.8 18 L 6.4 11.2 L 11.5 11.2 Z"
                    fill="#141C18"
                    stroke="#FFFFFF"
                    strokeWidth={1.4}
                    strokeLinejoin="round"
                  />
                  {cursorBadge && (
                    <g transform="translate(14, 14)">
                      <rect
                        x={0}
                        y={0}
                        width={Math.max(46, cursorBadge.length * 5.8 + 12)}
                        height={17}
                        rx={4}
                        fill="#141C18"
                      />
                      <text
                        x={6}
                        y={11.5}
                        fill="#FFFFFF"
                        fontSize={8.5}
                        fontWeight={600}
                      >
                        {cursorBadge}
                      </text>
                    </g>
                  )}
                </g>
              </svg>

              {/* Russian Live Synced Subtitles Overlay */}
              {showSubtitles && (
                <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
                  <div className="max-w-2xl bg-[#141C18]/90 text-white px-4 py-2 rounded-lg text-xs sm:text-sm leading-relaxed text-center shadow-lg">
                    {activeSubtitle}
                  </div>
                </div>
              )}

              {/* Voice Loading Overlay (holds stage cleanly before audio starts so voice & video stay synced) */}
              {isWaitingForAudio && (
                <div className="absolute inset-0 bg-[#141C18]/30 flex items-center justify-center">
                  <div className="inline-flex items-center gap-2.5 bg-[#141C18]/90 text-white px-4 py-2.5 rounded-lg text-xs sm:text-sm font-medium shadow-lg">
                    <Loader2 className="w-4 h-4 animate-spin text-[#86EFAC]" />
                    <span>Подготовка озвучки шага {currentChapterDef.code}…</span>
                  </div>
                </div>
              )}

              {/* Paused / Replay Overlay */}
              {!isPlaying && (
                <div className="absolute inset-0 bg-[#141C18]/25 flex items-center justify-center">
                  <div className="w-14 h-14 rounded-full bg-[#15803D] text-white flex items-center justify-center shadow-lg">
                    {isFinished ? (
                      <RotateCcw className="w-6 h-6" />
                    ) : (
                      <Play className="w-6 h-6 ml-0.5" />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Player Transport Controls */}
          <div className="px-4 sm:px-6 py-3 bg-[#F7F8F6] border-t border-b border-[#DCE2D8] space-y-2.5">
            {/* Scrubber Bar */}
            <div className="flex items-center gap-3">
              <span className="font-mono-tech tabular-nums text-xs text-[#2F3B34] w-9">
                {formatClock(globalTime)}
              </span>
              <div className="relative flex-1 flex items-center">
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, totalDuration)}
                  step={0.1}
                  aria-label="Перемотка видеоинструкции"
                  value={globalTime}
                  onChange={(e) => handleScrub(Number(e.target.value))}
                  className="w-full accent-[#15803D] cursor-pointer h-1.5"
                />
              </div>
              <span className="font-mono-tech tabular-nums text-xs text-[#57665E] w-9 text-right">
                {formatClock(totalDuration)}
              </span>
            </div>

            {/* Buttons Row */}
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
                  title="Предыдущий шаг"
                  aria-label="Предыдущий шаг"
                  className="p-1.5 rounded-md border border-[#DCE2D8] bg-white text-[#2F3B34] hover:bg-[#EEF1EC] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => jumpToChapter(chapterId + 1)}
                  disabled={chapterId === TUTORIAL_CHAPTERS.length - 1}
                  title="Следующий шаг"
                  aria-label="Следующий шаг"
                  className="p-1.5 rounded-md border border-[#DCE2D8] bg-white text-[#2F3B34] hover:bg-[#EEF1EC] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {soundEnabled && (
                  <div
                    className="inline-flex items-center p-0.5 bg-white border border-[#DCE2D8] rounded-md"
                    role="group"
                    aria-label="Выбор голоса озвучки"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        stopAudioElement();
                        pendingSeekRef.current = 0;
                        setLocalSec(0);
                        setVoice('Kore');
                      }}
                      className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        voice === 'Kore'
                          ? 'bg-[#141C18] text-white'
                          : 'text-[#57665E] hover:text-[#141C18]'
                      }`}
                    >
                      Анна
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        stopAudioElement();
                        pendingSeekRef.current = 0;
                        setLocalSec(0);
                        setVoice('Charon');
                      }}
                      className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        voice === 'Charon'
                          ? 'bg-[#141C18] text-white'
                          : 'text-[#57665E] hover:text-[#141C18]'
                      }`}
                    >
                      Артём
                    </button>
                  </div>
                )}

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
                  <span>
                    {soundEnabled
                      ? isWaitingForAudio
                        ? 'Озвучка загружается…'
                        : 'Озвучка вкл'
                      : 'Озвучка выкл'}
                  </span>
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
                  title="Скорость воспроизведения"
                >
                  {speed}×
                </button>
              </div>
            </div>
            {audioError && (
              <p className="text-xs text-[#991B1B]" role="alert">
                {audioError}
              </p>
            )}
          </div>

          {/* 6 Clickable Chapters */}
          <div className="p-4 sm:px-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 bg-white">
            {TUTORIAL_CHAPTERS.map((ch, idx) => {
              const isCurrent = ch.id === chapterId;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => jumpToChapter(ch.id)}
                  className={`text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                    isCurrent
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

        {/* Footer Action */}
        <div className="px-4 sm:px-6 py-3 border-t border-[#DCE2D8] bg-[#F9FAF8] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#4A5850]">
            <MousePointer2 className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
            <span>
              Все показанные приёмы работают в конструкторе на этой странице
            </span>
          </div>
          <button
            type="button"
            onClick={onStartDrawing}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Перейти к чертежу
          </button>
        </div>
      </div>
    </div>
  );
}
