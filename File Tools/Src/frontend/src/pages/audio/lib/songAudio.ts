import type { ByteSource } from '../../../shared/lib/audioMetadata.ts';
import { readSeekTable, type SeekTable } from './seekTable.ts';
import { SONG_ANALYSIS_RATE } from './songMap.ts';

const MAX_DECODE_BYTES = 60 * 1024 * 1024;
const KEEP_MS = 10000;

export interface SongAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  seekTable: SeekTable;
}

const pending = new Map<string, Promise<SongAudio | null>>();

async function decode(blob: Blob): Promise<SongAudio> {
  const context = new OfflineAudioContext(2, 1, SONG_ANALYSIS_RATE);
  const bytes = await blob.arrayBuffer();
  const seekTable = readSeekTable(new Uint8Array(bytes));
  const decoded = await context.decodeAudioData(bytes);
  const left = decoded.getChannelData(0);
  return {
    left,
    right: decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left,
    sampleRate: decoded.sampleRate,
    seekTable,
  };
}

export const songKey = (src: string, source: Blob | ByteSource) => `${src}\n${source.size}`;

async function readSongAudio(src: string, source: Blob | ByteSource) {
  if (source instanceof Blob) {
    return decode(source);
  }
  if (source.size > MAX_DECODE_BYTES) {
    return null;
  }

  const response = await fetch(src, { credentials: 'same-origin' });
  return response.ok ? decode(await response.blob()) : null;
}

export function loadSongAudio(src: string, source: Blob | ByteSource): Promise<SongAudio | null> {
  const key = songKey(src, source);
  const cached = pending.get(key);
  if (cached) {
    return cached;
  }

  const loading = readSongAudio(src, source);
  pending.set(key, loading);
  const forget = () => pending.delete(key);
  loading.then((audio) => {
    if (audio) {
      window.setTimeout(forget, KEEP_MS);
    } else {
      forget();
    }
  }, forget);

  return loading;
}

export function mixToMono(audio: SongAudio): Float32Array {
  if (audio.right === audio.left) {
    return audio.left;
  }

  const mono = new Float32Array(audio.left.length);
  for (let i = 0; i < mono.length; i++) mono[i] = (audio.left[i] + audio.right[i]) / 2;

  return mono;
}
