import { useEffect, useState } from 'react';
import type { ByteSource } from '../../../shared/lib/audioMetadata.ts';
import { computeVocalEnvelope, estimateLyricTimings } from '../lib/autoSync.ts';
import { formatTimestamp, type Lyrics } from '../lib/lrc.ts';

export type AutoSyncStatus = 'idle' | 'working' | 'done' | 'unavailable';

const MAX_DECODE_BYTES = 60 * 1024 * 1024;
const cache = new Map<string, Lyrics | null>();

export function lyricsToLrc(lyrics: Lyrics) {
  return lyrics.lines.map((line) => `${formatTimestamp(line.time ?? 0)}${line.text}`).join('\n');
}

export function useAutoSync(
  lyrics: Lyrics | null,
  source: Blob | ByteSource | null,
  src: string | null,
  enabled: boolean,
) {
  const [result, setResult] = useState<{ key: string; lyrics: Lyrics | null; status: AutoSyncStatus }>({
    key: '',
    lyrics: null,
    status: 'idle',
  });

  const key = lyrics && !lyrics.synced && src ? `${src}\n${lyrics.lines.map((line) => line.text).join('\n')}` : '';

  useEffect(() => {
    if (!enabled || !key || !lyrics || !source) {
      return;
    }
    if (cache.has(key)) {
      const cached = cache.get(key) ?? null;
      setResult({ key, lyrics: cached, status: cached ? 'done' : 'unavailable' });
      return;
    }

    const controller = new AbortController();
    setResult({ key, lyrics: null, status: 'working' });

    const blob: Promise<Blob | null> =
      source instanceof Blob
        ? Promise.resolve(source)
        : source.size <= MAX_DECODE_BYTES && src
          ? fetch(src, { credentials: 'same-origin', signal: controller.signal }).then((response) =>
              response.ok ? response.blob() : null,
            )
          : Promise.resolve(null);

    blob
      .then((data) => (data ? computeVocalEnvelope(data) : null))
      .then((envelope) => {
        if (controller.signal.aborted) {
          return;
        }
        if (!envelope) {
          cache.set(key, null);
          setResult({ key, lyrics: null, status: 'unavailable' });
          return;
        }

        const timings = estimateLyricTimings(
          lyrics.lines.map((line) => line.text),
          envelope,
        );

        const estimated: Lyrics = {
          synced: true,
          lines: lyrics.lines.map((line, index) => ({ time: timings[index], text: line.text })),
        };
        cache.set(key, estimated);
        setResult({ key, lyrics: estimated, status: 'done' });
      })
      .catch(() => {
        if (controller.signal.aborted) {
          return;
        }

        setResult({ key, lyrics: null, status: 'unavailable' });
      });

    return () => controller.abort();
  }, [enabled, key, source]);

  if (result.key !== key) {
    return { lyrics: null, status: 'idle' as AutoSyncStatus };
  }

  return { lyrics: result.lyrics, status: result.status };
}
