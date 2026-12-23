import { type Compression, compress, decompress, NbtError, type NbtTag, readNamedTag, writeNamedTag } from './nbt.ts';

const SECTOR = 4096;
export const REGION_SIZE = 32;
const CHUNK_COUNT = REGION_SIZE * REGION_SIZE;
const EXTERNAL_FLAG = 128;

export interface RegionChunk {
  x: number;
  z: number;
  timestamp: number;
  compression: number;
  external: boolean;
  payload: Uint8Array;
}

export type RegionChunks = (RegionChunk | null)[];

export interface ChunkDocument {
  name: string;
  root: NbtTag;
  compression: Compression;
}

const COMPRESSION_BY_ID: Record<number, Compression> = { 1: 'gzip', 2: 'zlib', 3: 'none' };
const ID_BY_COMPRESSION: Record<Compression, number> = { gzip: 1, zlib: 2, none: 3 };

export const chunkIndex = (x: number, z: number) => x + z * REGION_SIZE;

export const regionCoordinates = (fileName: string): [number, number] | null => {
  const match = /^r\.(-?\d+)\.(-?\d+)\.mc[ar]$/i.exec(fileName);
  return match ? [Number(match[1]), Number(match[2])] : null;
};

export const parseRegion = (data: Uint8Array): RegionChunks => {
  const chunks: RegionChunks = Array.from({ length: CHUNK_COUNT }, () => null);
  if (!data.length) {
    return chunks;
  }
  if (data.length < SECTOR * 2) {
    throw new NbtError('This region file is too short.');
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < CHUNK_COUNT; i++) {
    const location = view.getUint32(i * 4);
    const start = (location >>> 8) * SECTOR;
    if (!location || start < SECTOR * 2 || start + 5 > data.length) {
      continue;
    }

    const length = view.getUint32(start);
    if (length < 1 || start + 4 + length > data.length) {
      continue;
    }

    const type = data[start + 4];
    chunks[i] = {
      x: i % REGION_SIZE,
      z: Math.floor(i / REGION_SIZE),
      timestamp: view.getUint32(SECTOR + i * 4),
      compression: type & ~EXTERNAL_FLAG,
      external: (type & EXTERNAL_FLAG) !== 0,
      payload: data.slice(start + 5, start + 4 + length),
    };
  }

  return chunks;
};

export const decodeChunk = async (chunk: RegionChunk): Promise<ChunkDocument> => {
  if (chunk.external) {
    throw new NbtError('external');
  }

  const compression = COMPRESSION_BY_ID[chunk.compression];
  if (!compression) {
    throw new NbtError(chunk.compression === 4 ? 'lz4' : 'unknownCompression');
  }

  const { name, root } = readNamedTag(await decompress(chunk.payload, compression), false);
  return { name, root, compression };
};

export const encodeChunk = async (chunk: RegionChunk, document: ChunkDocument): Promise<RegionChunk> => ({
  ...chunk,
  timestamp: Math.floor(Date.now() / 1000),
  compression: ID_BY_COMPRESSION[document.compression],
  external: false,
  payload: await compress(writeNamedTag(document.name, document.root, false), document.compression),
});

export async function encodeRegionChanges(chunks: RegionChunks, pending: Map<number, ChunkDocument>) {
  const edits = [...pending];
  const next = chunks.slice();
  for (const [index, document] of edits) {
    const chunk = chunks[index];
    if (!chunk) {
      throw new NbtError('The selected chunk is missing.');
    }

    next[index] = await encodeChunk(chunk, document);
  }

  const bytes = buildRegion(next);
  for (const [index, document] of edits) {
    if (pending.get(index) === document) {
      pending.delete(index);
    }
  }

  return { chunks: next, bytes };
}

export const buildRegion = (chunks: RegionChunks): Uint8Array => {
  let sectors = 2;
  const placed = chunks.map((chunk) => {
    if (!chunk) {
      return null;
    }

    const count = Math.ceil((chunk.payload.length + 5) / SECTOR);
    if (count > 255) {
      throw new NbtError('tooLarge');
    }

    const offset = sectors;
    sectors += count;

    return { chunk, offset, count };
  });
  const out = new Uint8Array(sectors * SECTOR);
  const view = new DataView(out.buffer);
  placed.forEach((entry, i) => {
    if (!entry) {
      return;
    }

    const { chunk, offset, count } = entry;
    view.setUint32(i * 4, (offset << 8) | count);
    view.setUint32(SECTOR + i * 4, chunk.timestamp);
    const start = offset * SECTOR;
    view.setUint32(start, chunk.payload.length + 1);
    out[start + 4] = chunk.compression | (chunk.external ? EXTERNAL_FLAG : 0);
    out.set(chunk.payload, start + 5);
  });

  return out;
};
