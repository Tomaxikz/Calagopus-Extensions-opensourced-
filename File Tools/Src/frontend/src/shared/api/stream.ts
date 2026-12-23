import { type ByteSource, blobSource } from '../lib/audioMetadata.ts';

const chunkSize = 256 * 1024;

export function streamUrl(serverUuid: string, path: string) {
  return `/api/client/servers/${serverUuid}/extensions/dev.tomaxikz.filetools/stream?file=${encodeURIComponent(path)}`;
}

async function fetchRange(url: string, start: number, end: number, signal?: AbortSignal) {
  const response = await fetch(url, {
    headers: { Range: `bytes=${start}-${end - 1}` },
    credentials: 'same-origin',
    signal,
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response;
}

export async function openRemoteSource(url: string, signal?: AbortSignal): Promise<ByteSource> {
  const first = await fetchRange(url, 0, chunkSize, signal);
  if (first.status !== 206) {
    return blobSource(await first.blob());
  }

  const total = Number(first.headers.get('Content-Range')?.split('/')[1]);
  if (!Number.isFinite(total)) {
    return blobSource(await first.blob());
  }

  const chunks = new Map<number, Promise<Uint8Array>>();
  const chunk = (index: number, initial?: Response) => {
    const cached = chunks.get(index);
    if (cached) {
      return cached;
    }

    const start = index * chunkSize;
    const end = Math.min(total, start + chunkSize);
    const request = initial ? Promise.resolve(initial) : fetchRange(url, start, end, signal);
    const pending = request.then(async (response) => {
      const data = new Uint8Array(await response.arrayBuffer());
      if (response.status === 200 && data.length === total) {
        return data.slice(start, end);
      }
      if (data.length !== end - start) {
        throw new Error('The audio stream returned an incomplete range.');
      }

      return data;
    });
    chunks.set(index, pending);
    pending.catch(() => chunks.delete(index));

    return pending;
  };
  chunk(0, first);

  return {
    size: total,
    read: async (start, end) => {
      const from = Math.max(0, start);
      const to = Math.min(total, end);
      const out = new Uint8Array(Math.max(0, to - from));
      if (!out.length) {
        return out;
      }

      const firstIndex = Math.floor(from / chunkSize);
      const lastIndex = Math.floor((to - 1) / chunkSize);
      const parts = await Promise.all(
        Array.from({ length: lastIndex - firstIndex + 1 }, (_, i) => chunk(firstIndex + i)),
      );

      parts.forEach((data, i) => {
        const chunkStart = (firstIndex + i) * chunkSize;
        const copyFrom = Math.max(from, chunkStart);
        const copyTo = Math.min(to, chunkStart + data.length);
        if (copyTo > copyFrom) {
          out.set(data.subarray(copyFrom - chunkStart, copyTo - chunkStart), copyFrom - from);
        }
      });

      return out;
    },
  };
}
