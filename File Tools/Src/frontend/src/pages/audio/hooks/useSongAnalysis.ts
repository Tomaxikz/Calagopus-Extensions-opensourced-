import { useEffect, useState } from 'react';
import type { ByteSource } from '../../../shared/lib/audioMetadata.ts';
import { songKey } from '../lib/songAudio.ts';

const MAX_CACHED = 24;

export function useSongAnalysis<T>(
  src: string | null,
  source: Blob | ByteSource | null,
  cache: Map<string, T>,
  analyze: (src: string, source: Blob | ByteSource, signal: AbortSignal) => Promise<T | null>,
) {
  const key = src && source ? songKey(src, source) : null;
  const [result, setResult] = useState<{ key: string; value: T | null } | null>(null);

  useEffect(() => {
    if (!key || !src || !source) {
      return;
    }

    const cached = cache.get(key);
    if (cached !== undefined) {
      setResult({ key, value: cached });
      return;
    }

    const controller = new AbortController();
    setResult(null);
    analyze(src, source, controller.signal)
      .catch(() => null)
      .then((value) => {
        if (controller.signal.aborted) {
          return;
        }

        if (value !== null) {
          cache.set(key, value);
          if (cache.size > MAX_CACHED) {
            cache.delete(cache.keys().next().value!);
          }
        }

        setResult({ key, value });
      });

    return () => controller.abort();
  }, [key, src, source, cache, analyze]);

  return result?.key === key ? result.value : undefined;
}
