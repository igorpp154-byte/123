import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import fs from 'fs';
import nodemailer from 'nodemailer';
import path from 'path';
import { QUOTE_VIDEO_CHAPTERS } from './src/data/quoteVideoScript.ts';
import {
  TUTORIAL_CHAPTERS,
  type TutorialChapterDef,
  type TutorialCueDef,
} from './src/data/tutorialScript.ts';
import type { LawnShape, Point, SiteSummary } from './src/types/planner.ts';
import {
  buildTreeCanopyPath,
  calculateSiteSummary,
  formatArea,
  formatMeters,
  getEffectiveShapeArea,
  polygonToSvgPath,
  rectToPoints,
  roundTo,
  shapeEdges,
} from './src/utils/geometry.ts';

const PORT = Number(process.env.PORT) || 3000;
const SAMPLE_RATE = 24000;
const CACHE_VERSION = 'v3';
const CACHE_DIR = path.resolve(import.meta.dirname, '.tts-cache');

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export interface SynthesizedCueTiming {
  id: string;
  startSec: number;
  endSec: number;
  subtitle: string;
}

export interface SynthesizedChapterPayload {
  chapterId: number;
  voice: string;
  durationSec: number;
  cues: SynthesizedCueTiming[];
  audioBase64: string;
  mimeType: 'audio/wav';
}

type ScriptKind = 'tutorial' | 'quote';

const SCRIPT_REGISTRY: Record<
  ScriptKind,
  {
    chapters: TutorialChapterDef[];
    batchGroups: number[][];
    cachePrefix: string;
    voiceStyle: string;
  }
> = {
  tutorial: {
    chapters: TUTORIAL_CHAPTERS,
    batchGroups: [
      [0, 1, 2],
      [3, 4, 5],
    ],
    cachePrefix: 'ch',
    voiceStyle:
      'Warm, natural Russian engineering instructor speaking clearly at a calm, steady pace with a brief natural pause between paragraphs',
  },
  quote: {
    chapters: QUOTE_VIDEO_CHAPTERS,
    batchGroups: [
      [0, 1],
      [2, 3],
    ],
    cachePrefix: 'quote-ch',
    voiceStyle:
      'Friendly, confident Russian irrigation installer speaking warmly over a calm explanation to a homeowner, clear natural pace with a brief pause between paragraphs',
  },
};

const ALLOWED_VOICES = new Set(['Kore', 'Charon', 'Puck', 'Fenrir', 'Zephyr']);
const chapterCache = new Map<string, SynthesizedChapterPayload>();
const inFlightBatch = new Map<string, Promise<void>>();

function extractRawL16Pcm(rawBuffer: Buffer): { pcm: Buffer; sampleRate: number } {
  if (
    rawBuffer.length >= 44 &&
    rawBuffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    rawBuffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    const parsedRate = rawBuffer.readUInt32LE(24) || SAMPLE_RATE;
    let offset = 12;
    while (offset + 8 <= rawBuffer.length) {
      const chunkId = rawBuffer.subarray(offset, offset + 4).toString('ascii');
      const chunkSize = rawBuffer.readUInt32LE(offset + 4);
      if (chunkId === 'data') {
        const start = offset + 8;
        const end = Math.min(rawBuffer.length, start + chunkSize);
        const evenLen = (end - start) & ~1;
        return {
          pcm: rawBuffer.subarray(start, start + evenLen),
          sampleRate: parsedRate,
        };
      }
      offset += 8 + chunkSize + (chunkSize & 1);
    }
    const evenLen = (rawBuffer.length - 44) & ~1;
    return {
      pcm: rawBuffer.subarray(44, 44 + evenLen),
      sampleRate: parsedRate,
    };
  }
  const evenLen = rawBuffer.length & ~1;
  return { pcm: rawBuffer.subarray(0, evenLen), sampleRate: SAMPLE_RATE };
}

function encodeWavFromL16(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * 2;
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function applyEdgeFade(pcm: Buffer, sampleRate: number): Buffer {
  const out = Buffer.from(pcm);
  const totalSamples = Math.floor(out.length / 2);
  const fadeSamples = Math.min(
    Math.round(sampleRate * 0.006),
    Math.floor(totalSamples / 4)
  );
  for (let i = 0; i < fadeSamples; i++) {
    const gIn = i / fadeSamples;
    out.writeInt16LE(Math.round(out.readInt16LE(i * 2) * gIn), i * 2);
    const idxOut = totalSamples - 1 - i;
    const gOut = i / fadeSamples;
    out.writeInt16LE(Math.round(out.readInt16LE(idxOut * 2) * gOut), idxOut * 2);
  }
  return out;
}

interface SilenceGap {
  startSec: number;
  endSec: number;
  midSec: number;
  durationSec: number;
  minRms: number;
}

function analyzePcmEnvelope(
  pcm: Buffer,
  sampleRate: number
): {
  totalSec: number;
  speechStartSec: number;
  speechEndSec: number;
  gaps: SilenceGap[];
  frameRms: number[];
  frameSec: number;
} {
  const frameSec = 0.01;
  const samplesPerFrame = Math.round(sampleRate * frameSec);
  const totalSamples = Math.floor(pcm.length / 2);
  const totalSec = totalSamples / sampleRate;
  const frameCount = Math.floor(totalSamples / samplesPerFrame);
  const frameRms: number[] = [];

  for (let f = 0; f < frameCount; f++) {
    let sumSq = 0;
    const base = f * samplesPerFrame;
    for (let i = 0; i < samplesPerFrame; i++) {
      const s = pcm.readInt16LE((base + i) * 2);
      sumSq += s * s;
    }
    frameRms.push(Math.sqrt(sumSq / samplesPerFrame));
  }

  const silenceThreshold = 260;
  let speechStartFrame = 0;
  for (let f = 0; f < frameCount; f++) {
    if (frameRms[f] >= silenceThreshold) {
      speechStartFrame = f;
      break;
    }
  }
  let speechEndFrame = frameCount - 1;
  for (let f = frameCount - 1; f >= 0; f--) {
    if (frameRms[f] >= silenceThreshold) {
      speechEndFrame = f;
      break;
    }
  }

  const rawGaps: SilenceGap[] = [];
  let gapStart = -1;
  for (let f = speechStartFrame; f <= speechEndFrame; f++) {
    if (frameRms[f] < silenceThreshold) {
      if (gapStart === -1) gapStart = f;
    } else if (gapStart !== -1) {
      const gapFrames = f - gapStart;
      if (gapFrames >= 10) {
        let minRms = Infinity;
        for (let k = gapStart; k < f; k++) {
          if (frameRms[k] < minRms) minRms = frameRms[k];
        }
        const startSec = gapStart * frameSec;
        const endSec = f * frameSec;
        rawGaps.push({
          startSec,
          endSec,
          midSec: (startSec + endSec) / 2,
          durationSec: endSec - startSec,
          minRms,
        });
      }
      gapStart = -1;
    }
  }

  // Merge silence gaps separated by tiny (< 90ms) breath/click artifacts
  const gaps: SilenceGap[] = [];
  for (const g of rawGaps) {
    const prev = gaps[gaps.length - 1];
    if (prev && g.startSec - prev.endSec <= 0.09) {
      prev.endSec = g.endSec;
      prev.midSec = (prev.startSec + prev.endSec) / 2;
      prev.durationSec = prev.endSec - prev.startSec;
      prev.minRms = Math.min(prev.minRms, g.minRms);
    } else {
      gaps.push({ ...g });
    }
  }

  return {
    totalSec,
    speechStartSec: Math.max(0, speechStartFrame * frameSec - 0.03),
    speechEndSec: Math.min(totalSec, (speechEndFrame + 1) * frameSec + 0.08),
    gaps: gaps.filter((g) => g.durationSec >= 0.14),
    frameRms,
    frameSec,
  };
}

function findLowestEnergyTime(
  frameRms: number[],
  frameSec: number,
  targetSec: number,
  radiusSec: number
): number {
  const minF = Math.max(0, Math.floor((targetSec - radiusSec) / frameSec));
  const maxF = Math.min(
    frameRms.length - 1,
    Math.ceil((targetSec + radiusSec) / frameSec)
  );
  let bestF = Math.max(
    0,
    Math.min(frameRms.length - 1, Math.round(targetSec / frameSec))
  );
  let bestVal = Infinity;
  for (let f = minF; f <= maxF; f++) {
    if (frameRms[f] < bestVal) {
      bestVal = frameRms[f];
      bestF = f;
    }
  }
  return bestF * frameSec;
}

async function alignCuesWithAudio(
  wavBuffer: Buffer,
  cues: TutorialCueDef[],
  envelope: ReturnType<typeof analyzePcmEnvelope>
): Promise<Array<{ id: string; startSec: number; endSec: number }>> {
  const totalChars = cues.reduce((s, c) => s + c.narration.length, 0);
  const activeSpan = Math.max(
    1,
    envelope.speechEndSec - envelope.speechStartSec
  );

  // Build proportional fallback boundaries
  const proportionalBoundaries: number[] = [envelope.speechStartSec];
  let accChars = 0;
  for (let i = 0; i < cues.length - 1; i++) {
    accChars += cues[i].narration.length;
    proportionalBoundaries.push(
      envelope.speechStartSec + (accChars / totalChars) * activeSpan
    );
  }
  proportionalBoundaries.push(envelope.speechEndSec);

  let selectedBoundaryGapIdx: number[] | null = null;
  let llmBoundariesSec: number[] | null = null;

  try {
    const cueListText = cues
      .map((c, idx) => `${idx + 1}. [${c.id}] "${c.narration}"`)
      .join('\n');
    const gapListText = envelope.gaps
      .map(
        (g, idx) =>
          `gap#${idx}: at ${g.midSec.toFixed(2)}s (silence ${g.durationSec.toFixed(2)}s)`
      )
      .join('\n');

    const alignmentInteraction = await ai.interactions.create({
      model: 'gemini-helium',
      input: [
        {
          type: 'audio',
          mime_type: 'audio/wav',
          data: wavBuffer.toString('base64'),
        },
        {
          type: 'text',
          text:
            `Listen to this Russian audio (${envelope.totalSec.toFixed(2)}s). It speaks ${cues.length} sentences in exact order, with longer paragraph pauses between sentences.\n\n` +
            `Sentences:\n${cueListText}\n\n` +
            `Detected silence pauses in the audio:\n${gapListText}\n\n` +
            `Return the exact ${cues.length - 1} boundaryPauseGapIndices (one integer gap index from the list above for the pause immediately AFTER sentences 1..${cues.length - 1}) and boundarySeconds.`,
        },
      ],
      generation_config: { thinking_level: 'minimal' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            boundaryPauseGapIndices: {
              type: 'array',
              items: { type: 'integer' },
            },
            boundarySeconds: {
              type: 'array',
              items: { type: 'number' },
            },
          },
          required: ['boundaryPauseGapIndices', 'boundarySeconds'],
        },
      },
      store: false,
    });

    const parsed = JSON.parse(alignmentInteraction.output_text?.trim() || '{}') as {
      boundaryPauseGapIndices?: number[];
      boundarySeconds?: number[];
    };
    if (
      Array.isArray(parsed.boundaryPauseGapIndices) &&
      parsed.boundaryPauseGapIndices.length === cues.length - 1
    ) {
      selectedBoundaryGapIdx = parsed.boundaryPauseGapIndices;
    }
    if (
      Array.isArray(parsed.boundarySeconds) &&
      parsed.boundarySeconds.length === cues.length - 1
    ) {
      llmBoundariesSec = parsed.boundarySeconds;
    }
  } catch (err) {
    console.warn('Audio timestamp alignment fallback:', err);
  }

  // Resolve exact monotonic boundaries favoring long paragraph gaps (>= 0.48s)
  const boundaries: number[] = [envelope.speechStartSec];
  for (let i = 0; i < cues.length - 1; i++) {
    const prevBound = boundaries[i];
    const minValid = prevBound + 1.0;
    const maxValid = envelope.speechEndSec - (cues.length - 1 - i) * 1.0;

    const gapPick =
      selectedBoundaryGapIdx &&
      selectedBoundaryGapIdx[i] >= 0 &&
      selectedBoundaryGapIdx[i] < envelope.gaps.length
        ? envelope.gaps[selectedBoundaryGapIdx[i]]
        : null;

    const rawTarget =
      gapPick && gapPick.midSec >= minValid && gapPick.midSec <= maxValid
        ? gapPick.midSec
        : llmBoundariesSec &&
            llmBoundariesSec[i] >= minValid &&
            llmBoundariesSec[i] <= maxValid
          ? llmBoundariesSec[i]
          : proportionalBoundaries[i + 1];

    const clampedTarget = Math.max(minValid, Math.min(maxValid, rawTarget));

    // If gapPick is already a strong paragraph gap (>= 0.48s), keep it directly;
    // otherwise look within +/- 1.1s for a stronger paragraph gap
    let snapped = clampedTarget;
    if (gapPick && gapPick.midSec === clampedTarget && gapPick.durationSec >= 0.48) {
      snapped = gapPick.midSec;
    } else {
      const nearbyGaps = envelope.gaps.filter(
        (g) =>
          g.midSec >= Math.max(minValid, clampedTarget - 1.1) &&
          g.midSec <= Math.min(maxValid, clampedTarget + 1.1)
      );
      const longGaps = nearbyGaps.filter((g) => g.durationSec >= 0.48);
      const pool = longGaps.length > 0 ? longGaps : nearbyGaps;
      if (pool.length > 0) {
        pool.sort(
          (a, b) =>
            Math.abs(a.midSec - clampedTarget) -
            Math.abs(b.midSec - clampedTarget) -
            (b.durationSec - a.durationSec) * 0.6
        );
        snapped = pool[0].midSec;
      } else {
        snapped = findLowestEnergyTime(
          envelope.frameRms,
          envelope.frameSec,
          clampedTarget,
          0.35
        );
        snapped = Math.max(minValid, Math.min(maxValid, snapped));
      }
    }

    boundaries.push(snapped);
  }
  boundaries.push(envelope.speechEndSec);

  return cues.map((cue, idx) => ({
    id: cue.id,
    startSec: Number(boundaries[idx].toFixed(3)),
    endSec: Number(boundaries[idx + 1].toFixed(3)),
  }));
}

function getCacheFilePath(
  kind: ScriptKind,
  chapterId: number,
  voice: string
): string {
  const prefix = SCRIPT_REGISTRY[kind].cachePrefix;
  const ver = kind === 'tutorial' ? CACHE_VERSION : 'v2';
  return path.join(CACHE_DIR, `${prefix}-${chapterId}-${voice}-${ver}.json`);
}

function readDiskCachedChapter(
  kind: ScriptKind,
  chapterId: number,
  voice: string
): SynthesizedChapterPayload | null {
  try {
    const filePath = getCacheFilePath(kind, chapterId, voice);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as SynthesizedChapterPayload;
    if (
      parsed &&
      parsed.chapterId === chapterId &&
      typeof parsed.audioBase64 === 'string' &&
      Array.isArray(parsed.cues)
    ) {
      return parsed;
    }
  } catch {
    // Ignore corrupted cache file
  }
  return null;
}

function writeDiskCachedChapter(
  kind: ScriptKind,
  payload: SynthesizedChapterPayload
): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
    }
    const filePath = getCacheFilePath(kind, payload.chapterId, payload.voice);
    fs.writeFileSync(filePath, JSON.stringify(payload), 'utf8');
  } catch (err) {
    console.warn('Failed to write TTS disk cache:', err);
  }
}

async function synthesizeBatchChapters(
  kind: ScriptKind,
  chapterIds: number[],
  voice: string
): Promise<void> {
  const config = SCRIPT_REGISTRY[kind];
  const chapters = chapterIds.map((id) => {
    const found = config.chapters.find((c) => c.id === id);
    if (!found) throw new Error(`Unknown chapter ${id}`);
    return found;
  });

  const allCues = chapters.flatMap((c) => c.cues);
  const fullScriptText = allCues.map((c) => c.narration).join('\n\n');

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-tts',
    input: [
      {
        type: 'text',
        text: fullScriptText,
        annotations: [
          {
            type: 'speech_metadata',
            style: config.voiceStyle,
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: 'ru-RU',
          voice,
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('Сервис озвучки не вернул аудиоданные.');
  }

  const rawBuffer = Buffer.from(audio.data, 'base64');
  const { pcm, sampleRate } = extractRawL16Pcm(rawBuffer);
  const fullWav = encodeWavFromL16(pcm, sampleRate);
  const envelope = analyzePcmEnvelope(pcm, sampleRate);
  const alignedCues = await alignCuesWithAudio(fullWav, allCues, envelope);

  // Split batch PCM cleanly into per-chapter WAV slices at chapter boundaries
  let cueOffset = 0;
  for (let idx = 0; idx < chapters.length; idx++) {
    const ch = chapters[idx];
    const chCues = alignedCues.slice(cueOffset, cueOffset + ch.cues.length);
    cueOffset += ch.cues.length;

    const sliceStartSec =
      idx === 0 ? Math.max(0, chCues[0].startSec - 0.03) : chCues[0].startSec;
    const isVeryLastChapter = ch.id === config.chapters.length - 1;
    const rawEnd = chCues[chCues.length - 1].endSec;
    const sliceEndSec = isVeryLastChapter
      ? Math.min(envelope.totalSec, rawEnd + 0.25)
      : Math.min(envelope.totalSec, rawEnd);

    const startByte = Math.round(sliceStartSec * sampleRate) * 2;
    const endByte = Math.max(
      startByte + 2,
      Math.min(pcm.length, Math.round(sliceEndSec * sampleRate) * 2)
    );
    const slicedPcm = applyEdgeFade(
      pcm.subarray(startByte, endByte),
      sampleRate
    );
    const finalPcm = isVeryLastChapter
      ? Buffer.concat([slicedPcm, Buffer.alloc(Math.round(sampleRate * 0.16) * 2)])
      : slicedPcm;

    const chapterWav = encodeWavFromL16(finalPcm, sampleRate);
    const durationSec = Number((finalPcm.length / (sampleRate * 2)).toFixed(3));

    const relativeCues: SynthesizedCueTiming[] = ch.cues.map((cueDef, ci) => {
      const aligned = chCues[ci];
      return {
        id: cueDef.id,
        startSec: Number(Math.max(0, aligned.startSec - sliceStartSec).toFixed(3)),
        endSec: Number(
          Math.min(durationSec, Math.max(0.1, aligned.endSec - sliceStartSec)).toFixed(3)
        ),
        subtitle: cueDef.subtitle,
      };
    });

    const payload: SynthesizedChapterPayload = {
      chapterId: ch.id,
      voice,
      durationSec,
      cues: relativeCues,
      audioBase64: chapterWav.toString('base64'),
      mimeType: 'audio/wav',
    };

    chapterCache.set(`${kind}:${ch.id}:${voice}`, payload);
    writeDiskCachedChapter(kind, payload);
  }
}

async function getOrSynthesizeChapter(
  kind: ScriptKind,
  chapterId: number,
  voice: string
): Promise<SynthesizedChapterPayload> {
  const key = `${kind}:${chapterId}:${voice}`;
  const mem = chapterCache.get(key);
  if (mem) return mem;

  const disk = readDiskCachedChapter(kind, chapterId, voice);
  if (disk) {
    chapterCache.set(key, disk);
    return disk;
  }

  const batchIds =
    SCRIPT_REGISTRY[kind].batchGroups.find((grp) => grp.includes(chapterId)) ?? [
      chapterId,
    ];
  const batchKey = `${kind}:${batchIds.join(',')}:${voice}`;

  let job = inFlightBatch.get(batchKey);
  if (!job) {
    job = synthesizeBatchChapters(kind, batchIds, voice);
    inFlightBatch.set(batchKey, job);
  }
  try {
    await job;
  } finally {
    inFlightBatch.delete(batchKey);
  }

  const loaded = chapterCache.get(key);
  if (!loaded) {
    throw new Error('Не удалось подготовить озвучку выбранного шага.');
  }
  return loaded;
}

const ALLOWED_WATER_SOURCES = new Set([
  'Скважина',
  'Водопровод',
  'Накопительная ёмкость',
]);

const quoteRateBuckets = new Map<string, number[]>();
const QUOTE_RATE_WINDOW_MS = 10 * 60 * 1000;
const QUOTE_RATE_MAX = 5;

function isQuoteRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (quoteRateBuckets.get(ip) ?? []).filter(
    (ts) => now - ts < QUOTE_RATE_WINDOW_MS
  );
  if (recent.length >= QUOTE_RATE_MAX) {
    quoteRateBuckets.set(ip, recent);
    return true;
  }
  recent.push(now);
  quoteRateBuckets.set(ip, recent);
  return false;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHeaderControls(text: string): string {
  return text.replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').trim();
}

function isFiniteCoord(n: unknown, min = -50, max = 300): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
}

function sanitizeShapes(raw: unknown): LawnShape[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
    return null;
  }
  const out: LawnShape[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') return null;

    const kind = item.kind;
    const zoneType = item.zoneType;
    if (
      zoneType !== 'lawn' &&
      zoneType !== 'obstacle' &&
      zoneType !== 'tree'
    ) {
      return null;
    }

    const obstacleKind =
      item.obstacleKind === 'house' || item.obstacleKind === 'path'
        ? item.obstacleKind
        : undefined;
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 64)
        : `shape-${i + 1}`;
    const name =
      typeof item.name === 'string' && item.name.trim()
        ? stripHeaderControls(item.name).slice(0, 80)
        : `Контур ${i + 1}`;

    if (
      kind === 'rect' &&
      (zoneType === 'lawn' || zoneType === 'obstacle') &&
      isFiniteCoord(item.x) &&
      isFiniteCoord(item.y) &&
      isFiniteCoord(item.width, 0.1, 250) &&
      isFiniteCoord(item.height, 0.1, 250)
    ) {
      out.push({
        id,
        kind: 'rect',
        zoneType,
        ...(obstacleKind ? { obstacleKind } : {}),
        name,
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
      });
      continue;
    }

    if (
      kind === 'circle' &&
      (zoneType === 'lawn' || zoneType === 'obstacle') &&
      isFiniteCoord(item.cx) &&
      isFiniteCoord(item.cy) &&
      isFiniteCoord(item.radius, 0.1, 150)
    ) {
      out.push({
        id,
        kind: 'circle',
        zoneType,
        ...(obstacleKind ? { obstacleKind } : {}),
        name,
        cx: item.cx,
        cy: item.cy,
        radius: item.radius,
      });
      continue;
    }

    if (
      kind === 'tree' &&
      zoneType === 'tree' &&
      isFiniteCoord(item.cx) &&
      isFiniteCoord(item.cy) &&
      isFiniteCoord(item.radius, 0.1, 50)
    ) {
      out.push({
        id,
        kind: 'tree',
        zoneType: 'tree',
        name,
        cx: item.cx,
        cy: item.cy,
        radius: item.radius,
      });
      continue;
    }

    if (
      kind === 'polygon' &&
      (zoneType === 'lawn' || zoneType === 'obstacle') &&
      Array.isArray(item.points) &&
      item.points.length >= 3 &&
      item.points.length <= 200
    ) {
      const pts: Point[] = [];
      for (const p of item.points) {
        if (
          !p ||
          typeof p !== 'object' ||
          !isFiniteCoord((p as Point).x) ||
          !isFiniteCoord((p as Point).y)
        ) {
          return null;
        }
        pts.push({ x: (p as Point).x, y: (p as Point).y });
      }
      let edgeCurves: (Point | null)[] | undefined;
      if (Array.isArray(item.edgeCurves)) {
        edgeCurves = item.edgeCurves.slice(0, pts.length).map((cp) => {
          if (
            cp &&
            typeof cp === 'object' &&
            isFiniteCoord((cp as Point).x) &&
            isFiniteCoord((cp as Point).y)
          ) {
            return { x: (cp as Point).x, y: (cp as Point).y };
          }
          return null;
        });
      }
      out.push({
        id,
        kind: 'polygon',
        zoneType,
        ...(obstacleKind ? { obstacleKind } : {}),
        name,
        points: pts,
        ...(edgeCurves ? { edgeCurves } : {}),
      });
      continue;
    }

    return null;
  }
  return out;
}

function buildLeadPlanSvg(
  shapes: LawnShape[],
  fieldSize: { width: number; height: number },
  summary: SiteSummary
): string {
  const rank = { lawn: 0, obstacle: 1, tree: 2 };
  const ordered = [...shapes].sort(
    (a, b) => rank[a.zoneType] - rank[b.zoneType]
  );

  const shapeSvgParts = ordered
    .map((s) => {
      const isObs = s.zoneType === 'obstacle';
      const fill = isObs ? '#CBD5E1' : 'rgba(21, 128, 61, 0.22)';
      const stroke = isObs ? '#475569' : '#15803D';

      if (s.kind === 'rect') {
        return `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" fill="${fill}" stroke="${stroke}" stroke-width="0.2" />`;
      }
      if (s.kind === 'circle') {
        return `<circle cx="${s.cx}" cy="${s.cy}" r="${s.radius}" fill="${fill}" stroke="${stroke}" stroke-width="0.2" />`;
      }
      if (s.kind === 'tree') {
        const canopyD = buildTreeCanopyPath(s.cx, s.cy, s.radius);
        const trunkR = Math.max(0.14, Math.min(0.32, s.radius * 0.12));
        return `<g><path d="${canopyD}" fill="rgba(22, 163, 74, 0.22)" stroke="#166534" stroke-width="0.2" /><circle cx="${s.cx}" cy="${s.cy}" r="${trunkR}" fill="#78350F" /></g>`;
      }
      const d = polygonToSvgPath(s.points, s.edgeCurves);
      return `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="0.2" stroke-linejoin="round" />`;
    })
    .join('\n    ');

  const sprinklerSvgParts = summary.sprinklers
    .map((sp) => {
      const sweep = Math.abs(sp.endAngle - sp.startAngle);
      if (sweep >= 359) {
        return `<g><circle cx="${sp.x}" cy="${sp.y}" r="${sp.radius}" fill="rgba(14, 165, 233, 0.10)" stroke="#0284C7" stroke-width="0.1" stroke-dasharray="0.35 0.25" /><circle cx="${sp.x}" cy="${sp.y}" r="0.22" fill="#0284C7" stroke="#FFFFFF" stroke-width="0.08" /></g>`;
      }
      const a1 = (sp.startAngle * Math.PI) / 180;
      const a2 = (sp.endAngle * Math.PI) / 180;
      const x1 = roundTo(sp.x + sp.radius * Math.cos(a1), 3);
      const y1 = roundTo(sp.y + sp.radius * Math.sin(a1), 3);
      const x2 = roundTo(sp.x + sp.radius * Math.cos(a2), 3);
      const y2 = roundTo(sp.y + sp.radius * Math.sin(a2), 3);
      const largeArc = sweep > 180 ? 1 : 0;
      const d = `M ${sp.x} ${sp.y} L ${x1} ${y1} A ${sp.radius} ${sp.radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
      return `<g><path d="${d}" fill="rgba(14, 165, 233, 0.12)" stroke="#0284C7" stroke-width="0.1" stroke-dasharray="0.35 0.25" /><circle cx="${sp.x}" cy="${sp.y}" r="0.22" fill="#0284C7" stroke="#FFFFFF" stroke-width="0.08" /></g>`;
    })
    .join('\n    ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fieldSize.width} ${fieldSize.height}" width="1200" height="${Math.round((1200 * fieldSize.height) / fieldSize.width)}">
  <rect x="0" y="0" width="${fieldSize.width}" height="${fieldSize.height}" fill="#FCFDFB" stroke="#DCE2D8" stroke-width="0.2" />
  <g id="shapes">
    ${shapeSvgParts}
  </g>
  <g id="sprinklers">
    ${sprinklerSvgParts}
  </g>
</svg>`;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  const createChapterHandler =
    (kind: ScriptKind, defaultVoice: string) =>
    async (req: express.Request, res: express.Response) => {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error:
            'API-ключ Gemini не настроен. Укажите GEMINI_API_KEY в настройках Secrets.',
        });
        return;
      }

      const chapterId = Number(req.body?.chapterId);
      const requestedVoice =
        typeof req.body?.voice === 'string' && ALLOWED_VOICES.has(req.body.voice)
          ? req.body.voice
          : defaultVoice;

      if (
        !Number.isInteger(chapterId) ||
        !SCRIPT_REGISTRY[kind].chapters.some((c) => c.id === chapterId)
      ) {
        res.status(400).json({ error: 'Некорректный номер шага инструкции.' });
        return;
      }

      try {
        const payload = await getOrSynthesizeChapter(
          kind,
          chapterId,
          requestedVoice
        );
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.json(payload);
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : 'Не удалось озвучить видеоинструкцию.';
        const status =
          typeof (err as { status?: number })?.status === 'number'
            ? (err as { status: number }).status
            : 500;
        res.status(status >= 400 && status < 600 ? status : 500).json({
          error: message,
        });
      }
    };

  app.post('/api/tutorial-chapter', createChapterHandler('tutorial', 'Kore'));
  app.post('/api/quote-video-chapter', createChapterHandler('quote', 'Charon'));

  app.post('/api/quote-request', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (isQuoteRateLimited(clientIp)) {
      res.status(429).json({
        error:
          'Слишком много отправок подряд. Пожалуйста, подождите несколько минут перед повторной заявкой.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawName = typeof body.name === 'string' ? stripHeaderControls(body.name) : '';
    const rawPhone = typeof body.phone === 'string' ? stripHeaderControls(body.phone) : '';
    const rawWaterSource =
      typeof body.waterSource === 'string' ? body.waterSource.trim() : '';
    const rawComment =
      typeof body.comment === 'string' ? body.comment.trim().slice(0, 1000) : '';

    const phoneDigits = rawPhone.replace(/\D/g, '');
    if (rawName.length < 2 || rawName.length > 100) {
      res.status(400).json({ error: 'Укажите корректное имя (от 2 до 100 символов).' });
      return;
    }
    if (phoneDigits.length < 10 || phoneDigits.length > 15 || rawPhone.length > 28) {
      res.status(400).json({ error: 'Введите корректный номер телефона для связи.' });
      return;
    }
    if (!ALLOWED_WATER_SOURCES.has(rawWaterSource)) {
      res.status(400).json({ error: 'Выберите корректный источник водоснабжения.' });
      return;
    }

    const fieldSizeRaw = body.fieldSize as { width?: unknown; height?: unknown } | undefined;
    if (
      !fieldSizeRaw ||
      !isFiniteCoord(fieldSizeRaw.width, 5, 200) ||
      !isFiniteCoord(fieldSizeRaw.height, 5, 200)
    ) {
      res.status(400).json({ error: 'Некорректный размер поля чертежа.' });
      return;
    }
    const fieldSize = {
      width: fieldSizeRaw.width,
      height: fieldSizeRaw.height,
    };

    const validatedShapes = sanitizeShapes(body.shapes);
    if (!validatedShapes) {
      res.status(400).json({
        error: 'Чертёж участка пуст или содержит некорректные фигуры.',
      });
      return;
    }

    const summary = calculateSiteSummary(validatedShapes);
    if (
      summary.netLawnArea <= 0 ||
      !validatedShapes.some((s) => s.zoneType === 'lawn')
    ) {
      res.status(400).json({
        error:
          'Сначала нарисуйте проект газона в конструкторе — пустой холст нельзя отправить на расчёт.',
      });
      return;
    }

    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    if (!smtpUser || !smtpPass) {
      res.status(503).json({
        error:
          'Серверная отправка через SMTP пока не настроена (укажите SMTP_USER и SMTP_PASS в настройках Secrets).',
        code: 'SMTP_NOT_CONFIGURED',
      });
      return;
    }

    const smtpHost = process.env.SMTP_HOST?.trim() || 'smtp.mail.ru';
    const smtpPort = Number(process.env.SMTP_PORT) || 465;
    const smtpSecure = (process.env.SMTP_SECURE ?? 'true') !== 'false';
    const leadsTo = process.env.LEADS_EMAIL_TO?.trim() || 'avpoliv@mail.ru';

    const shapeDescriptions = validatedShapes.map((s) => {
      const edges =
        s.kind === 'rect'
          ? shapeEdges({
              ...s,
              kind: 'polygon',
              points: rectToPoints(s),
            })
          : s.kind === 'polygon'
            ? shapeEdges(s)
            : [];
      const dimText =
        s.kind === 'rect'
          ? `${formatMeters(s.width)} × ${formatMeters(s.height)}`
          : s.kind === 'circle'
            ? `R ${formatMeters(s.radius)}`
            : s.kind === 'tree'
              ? `Крона Ø ${formatMeters(s.radius * 2)}`
              : `${edges.length} сторон (${edges
                  .slice(0, 6)
                  .map((e) => formatMeters(e.length))
                  .join(' · ')}${edges.length > 6 ? '…' : ''})`;
      const areaText = formatArea(getEffectiveShapeArea(s, validatedShapes));
      return { name: s.name, dimText, areaText };
    });

    const sotki = roundTo(summary.netLawnArea / 100, 2);
    const rotaryCount = summary.sprinklers.filter((sp) => sp.kind === 'rotary').length;
    const sprayCount = summary.sprinklers.length - rotaryCount;
    const headsBreakdown = `роторных: ${rotaryCount} шт., веерных: ${sprayCount} шт.`;
    const planSvg = buildLeadPlanSvg(validatedShapes, fieldSize, summary);

    const htmlBody = `
      <div style="font-family: Arial, sans-serif; color: #141C18; max-width: 680px; line-height: 1.5;">
        <h2 style="color: #15803D; margin-bottom: 12px;">Новая заявка с сайта AVpoliv.ru</h2>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 18px;">
          <tr><td style="padding: 8px; border: 1px solid #DCE2D8; background: #F7F8F6; width: 210px;"><strong>Имя клиента</strong></td><td style="padding: 8px; border: 1px solid #DCE2D8;">${escapeHtml(rawName)}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #DCE2D8; background: #F7F8F6;"><strong>Телефон</strong></td><td style="padding: 8px; border: 1px solid #DCE2D8;">${escapeHtml(rawPhone)}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #DCE2D8; background: #F7F8F6;"><strong>Водоисточник</strong></td><td style="padding: 8px; border: 1px solid #DCE2D8;">${escapeHtml(rawWaterSource)}</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #DCE2D8; background: #F7F8F6;"><strong>Комментарий</strong></td><td style="padding: 8px; border: 1px solid #DCE2D8;">${rawComment ? escapeHtml(rawComment).replace(/\n/g, '<br>') : '—'}</td></tr>
        </table>
        <h3 style="margin-bottom: 8px;">Параметры по чертежу</h3>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 18px;">
          <tr><td style="padding: 8px; border: 1px solid #DCE2D8; background: #F7F8F6; width: 210px;"><strong>Чистая площадь полива</strong></td><td style="padding: 8px; border: 1px solid #DCE2D8;">${summary.netLawnArea} м² (${sotki} сот.)</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #DCE2D8; background: #F7F8F6;"><strong>Суммарный периметр</strong></td><td style="padding: 8px; border: 1px solid #DCE2D8;">${summary.totalPerimeter} м</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #DCE2D8; background: #F7F8F6;"><strong>Дождевателей (предв.)</strong></td><td style="padding: 8px; border: 1px solid #DCE2D8;">${summary.sprinklers.length} шт. (${summary.zonesCount} зон, ${headsBreakdown})</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #DCE2D8; background: #F7F8F6;"><strong>Расчётный расход воды</strong></td><td style="padding: 8px; border: 1px solid #DCE2D8;">${summary.flowRateM3h} м³/ч</td></tr>
          <tr><td style="padding: 8px; border: 1px solid #DCE2D8; background: #F7F8F6;"><strong>Размер холста</strong></td><td style="padding: 8px; border: 1px solid #DCE2D8;">${fieldSize.width} × ${fieldSize.height} м</td></tr>
        </table>
        <h3 style="margin-bottom: 8px;">Контуры на чертеже</h3>
        <ul style="padding-left: 18px; margin-top: 0;">
          ${shapeDescriptions
            .map(
              (d) =>
                `<li><strong>${escapeHtml(d.name)}</strong>: ${escapeHtml(d.dimText)} · ${escapeHtml(d.areaText)}</li>`
            )
            .join('')}
        </ul>
        <p style="font-size: 12px; color: #57665E; margin-top: 18px;">Во вложении прикреплён векторный план участка <code>avpoliv-plan.svg</code>.</p>
      </div>
    `;

    const textBody = [
      'Новая заявка с сайта AVpoliv.ru',
      `Имя: ${rawName}`,
      `Телефон: ${rawPhone}`,
      `Источник водоснабжения: ${rawWaterSource}`,
      `Комментарий: ${rawComment || '—'}`,
      '',
      `Чистая площадь полива: ${summary.netLawnArea} м² (${sotki} сот.)`,
      `Суммарный периметр: ${summary.totalPerimeter} м`,
      `Дождевателей: ${summary.sprinklers.length} шт. (${summary.zonesCount} зон, ${headsBreakdown})`,
      `Расчётный расход воды: ${summary.flowRateM3h} м³/ч`,
      '',
      'Контуры на чертеже:',
      ...shapeDescriptions.map((d) => `- ${d.name}: ${d.dimText} · ${d.areaText}`),
    ].join('\n');

    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpSecure,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });

      await transporter.sendMail({
        from: `"AVpoliv.ru — Заявки" <${smtpUser}>`,
        to: leadsTo,
        subject: `Заявка AVpoliv.ru — ${rawName} (${summary.netLawnArea} м²)`,
        text: textBody,
        html: htmlBody,
        attachments: [
          {
            filename: 'avpoliv-plan.svg',
            content: planSvg,
            contentType: 'image/svg+xml',
          },
        ],
      });

      res.json({ ok: true, delivery: 'smtp' });
    } catch (err) {
      console.error('Failed to send quote email via SMTP:', err);
      res.status(502).json({
        error:
          'Не удалось отправить письмо через SMTP-сервер. Проверьте настройки почты.',
        code: 'SMTP_SEND_FAILED',
      });
    }
  });

  app.get('/api/export-tilda-html', (_req, res) => {
    const exportsDir = path.resolve(import.meta.dirname, 'exports');
    const filePath = path.resolve(exportsDir, 'avpoliv-tilda.html');
    if (
      !filePath.startsWith(exportsDir + path.sep) ||
      !fs.existsSync(filePath)
    ) {
      res.status(404).send('Экспортированный HTML-файл пока не сформирован.');
      return;
    }
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="avpoliv-tilda.html"'
    );
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.sendFile(filePath);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
