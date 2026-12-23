import { useEffect, useState } from 'react';
import type { ByteSource } from '../../../shared/lib/audioMetadata.ts';
import type { Lyrics } from '../lib/lrc.ts';
import { analyzeVocalsInBackground } from '../lib/songAnalysis.ts';
import { loadSongAudio, songKey } from '../lib/songAudio.ts';
import { readVocals, saveVocals } from '../lib/vocalCache.ts';
import { matchWordsAsync, type VocalTrack } from '../lib/wordMatch.ts';
import { useSongAnalysis } from './useSongAnalysis.ts';

export type WordMatchStatus = 'off' | 'working' | 'done' | 'unavailable';

const SETTING_KEY = 'dev.tomaxikz.filetools:lyrics-match';
const cache = new Map<string, VocalTrack>();

async function analyze(src: string, source: Blob | ByteSource, signal: AbortSignal) {
  const key = songKey(src, source);
  const cached = await readVocals(key);
  if (cached || signal.aborted) {
    return cached;
  }

  const audio = await loadSongAudio(src, source);
  if (!audio || signal.aborted) {
    return null;
  }

  const track = await analyzeVocalsInBackground(audio.left, audio.right, audio.sampleRate, signal);
  void saveVocals(key, track);
  return track;
}

export const readWordMatching = () => {
  try {
    return localStorage.getItem(SETTING_KEY) !== 'off';
  } catch {
    return true;
  }
};

export const saveWordMatching = (on: boolean) => {
  try {
    localStorage.setItem(SETTING_KEY, on ? 'on' : 'off');
  } catch {
    void 0;
  }
};

export const needsWordMatch = (lyrics: Lyrics | null) =>
  !!lyrics?.synced && lyrics.lines.some((line) => line.time !== null && line.text.trim() && !line.words?.length);

export function useWordMatch(
  lyrics: Lyrics | null,
  source: Blob | ByteSource | null,
  src: string | null,
  enabled: boolean,
): { lyrics: Lyrics | null; status: WordMatchStatus } {
  const active = enabled && !!src && !!source && needsWordMatch(lyrics);
  const track = useSongAnalysis(active ? src : null, source, cache, analyze);
  const [matched, setMatched] = useState<{ lyrics: Lyrics; track: VocalTrack; result: Lyrics | null } | null>(null);

  useEffect(() => {
    if (!track || !lyrics) {
      return;
    }

    const controller = new AbortController();
    matchWordsAsync(lyrics, track, controller.signal)
      .catch(() => null)
      .then((result) => {
        if (!controller.signal.aborted) {
          setMatched({ lyrics, track, result });
        }
      });

    return () => controller.abort();
  }, [track, lyrics]);

  if (!active) {
    return { lyrics: null, status: 'off' };
  }
  if (track === null) {
    return { lyrics: null, status: 'unavailable' };
  }
  if (!matched || matched.track !== track || matched.lyrics !== lyrics) {
    return { lyrics: null, status: 'working' };
  }

  return { lyrics: matched.result, status: matched.result ? 'done' : 'unavailable' };
}
