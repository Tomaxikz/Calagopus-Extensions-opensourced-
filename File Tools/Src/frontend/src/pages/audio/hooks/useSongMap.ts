import type { ByteSource } from '../../../shared/lib/audioMetadata.ts';
import type { SongMap } from '../lib/songMap.ts';
import { analyzeSongInBackground } from '../lib/songAnalysis.ts';
import { loadSongAudio, mixToMono } from '../lib/songAudio.ts';
import { useSongAnalysis } from './useSongAnalysis.ts';

const cache = new Map<string, SongMap>();

async function analyze(src: string, source: Blob | ByteSource, signal: AbortSignal) {
  const audio = await loadSongAudio(src, source);
  if (!audio || signal.aborted) {
    return null;
  }

  const mono = mixToMono(audio);
  const map = await analyzeSongInBackground(mono, audio.sampleRate, signal, mono === audio.left);
  return { ...map, seekTable: audio.seekTable };
}

export function useSongMap(src: string | null, source: Blob | ByteSource | null) {
  return useSongAnalysis(src, source, cache, analyze) ?? null;
}
