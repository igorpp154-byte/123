export interface StaticAudioCue {
  id: string;
  startSec: number;
  endSec: number;
  subtitle: string;
}

export interface StaticAudioEntry {
  chapterId: number;
  voice: string;
  durationSec: number;
  cues: StaticAudioCue[];
  file: string;
}

export interface StaticAudioManifest {
  tutorial: Record<string, StaticAudioEntry>;
  quote: Record<string, StaticAudioEntry>;
}

let manifestPromise: Promise<StaticAudioManifest | null> | null = null;

export function loadStaticAudioManifest(): Promise<StaticAudioManifest | null> {
  if (!manifestPromise) {
    manifestPromise = fetch('./audio/manifest.json')
      .then((res) => {
        if (!res.ok) return null;
        return res.json() as Promise<StaticAudioManifest>;
      })
      .catch(() => null);
  }
  return manifestPromise;
}
