import { join } from 'pathe';
import { useEffect, useState } from 'react';
import getFileContent from '@/api/server/files/getFileContent.ts';
import { fileBaseName } from '../../../shared/lib/formats.ts';
import { toVtt } from '../lib/subtitles.ts';

export interface Subtitle {
  url: string;
  label: string;
}

export function useSidecarSubtitles(serverUuid: string, directory: string, file: string) {
  const [subtitles, setSubtitles] = useState<Subtitle[]>([]);

  useEffect(() => {
    if (!file) {
      return;
    }

    let cancelled = false;
    const urls: string[] = [];
    const base = fileBaseName(file);

    Promise.all(
      ['vtt', 'srt'].map((extension) =>
        getFileContent(serverUuid, join(directory, `${base}.${extension}`))
          .then((blob) => blob.text())
          .then((text) => {
            if (cancelled) {
              return null;
            }

            const url = URL.createObjectURL(new Blob([toVtt(text, extension)], { type: 'text/vtt' }));
            urls.push(url);

            return { url, label: `${base}.${extension}` };
          })
          .catch(() => null),
      ),
    ).then((found) => {
      if (!cancelled) {
        setSubtitles(found.filter((entry): entry is Subtitle => !!entry));
      }
    });

    return () => {
      cancelled = true;
      urls.forEach((url) => URL.revokeObjectURL(url));
      setSubtitles([]);
    };
  }, [serverUuid, directory, file]);

  return subtitles;
}
