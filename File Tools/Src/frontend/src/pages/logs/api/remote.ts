import { streamUrl } from '../../../shared/api/stream.ts';

export const CHUNK_BYTES = 4 * 1024 * 1024;

export interface ByteChunk {
  bytes: Uint8Array;
  start: number;
  total: number;
}

export class NothingInRange extends Error {}

async function request(serverUuid: string, path: string, range?: string, signal?: AbortSignal): Promise<ByteChunk> {
  const response = await fetch(streamUrl(serverUuid, path), {
    headers: range ? { Range: range } : undefined,
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (response.status === 416) {
    throw new NothingInRange('range not satisfiable');
  }
  if (!response.ok) {
    let message = `HTTP ${response.status}`;

    try {
      const body = await response.json();
      message = body?.errors?.[0] ?? message;
    } catch {
      void 0;
    }

    throw new Error(message);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const contentRange = response.headers.get('Content-Range');
  const match = contentRange ? /bytes (\d+)-(\d+)\/(\d+|\*)/.exec(contentRange) : null;
  if (response.status === 206 && match) {
    return { bytes, start: Number(match[1]), total: match[3] === '*' ? Number(match[2]) + 1 : Number(match[3]) };
  }

  return { bytes, start: 0, total: bytes.length };
}

export const readWhole = (serverUuid: string, path: string, signal?: AbortSignal) =>
  request(serverUuid, path, undefined, signal);

export async function readTail(serverUuid: string, path: string, signal?: AbortSignal): Promise<ByteChunk> {
  try {
    const chunk = await request(serverUuid, path, `bytes=-${CHUNK_BYTES}`, signal);
    return chunk.start > 0 ? afterFirstLineBreak(chunk) : chunk;
  } catch (error) {
    if (error instanceof NothingInRange) {
      return { bytes: new Uint8Array(), start: 0, total: 0 };
    }

    throw error;
  }
}

export async function readBefore(serverUuid: string, path: string, end: number, signal?: AbortSignal) {
  const start = Math.max(0, end - CHUNK_BYTES);
  const chunk = await request(serverUuid, path, `bytes=${start}-${end - 1}`, signal);
  return chunk.start > 0 ? afterFirstLineBreak(chunk) : chunk;
}

export async function readAfter(serverUuid: string, path: string, offset: number, signal?: AbortSignal) {
  try {
    return await request(serverUuid, path, `bytes=${offset}-`, signal);
  } catch (error) {
    if (error instanceof NothingInRange) {
      return null;
    }

    throw error;
  }
}

export async function readSize(serverUuid: string, path: string, signal?: AbortSignal) {
  try {
    return (await request(serverUuid, path, 'bytes=0-0', signal)).total;
  } catch (error) {
    if (error instanceof NothingInRange) {
      return 0;
    }

    throw error;
  }
}

function afterFirstLineBreak(chunk: ByteChunk): ByteChunk {
  const index = chunk.bytes.indexOf(0x0a);
  if (index < 0) {
    return chunk;
  }

  return { bytes: chunk.bytes.subarray(index + 1), start: chunk.start + index + 1, total: chunk.total };
}

export const isCompressed = (path: string) => /\.gz$/i.test(path);
