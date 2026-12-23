import { emptyPixels, rgba } from './model.ts';

export interface PngImage {
  width: number;
  height: number;
  pixels: Uint32Array;
}

export type PngProblem = 'not-png' | 'damaged' | 'unsupported';

export class PngError extends Error {
  constructor(readonly problem: PngProblem) {
    super(problem);
  }
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const GRAY = 0;
const RGB = 2;
const PALETTE = 3;
const GRAY_ALPHA = 4;
const RGBA = 6;
const CHANNELS: Record<number, number> = { [GRAY]: 1, [RGB]: 3, [PALETTE]: 1, [GRAY_ALPHA]: 2, [RGBA]: 4 };
const DEPTHS: Record<number, number[]> = {
  [GRAY]: [1, 2, 4, 8, 16],
  [RGB]: [8, 16],
  [PALETTE]: [1, 2, 4, 8],
  [GRAY_ALPHA]: [8, 16],
  [RGBA]: [8, 16],
};
const MAX_PIXELS = 1 << 28;
const MAX_SIDE = 0x7fffffff;

type Pass = [x: number, y: number, dx: number, dy: number];
const WHOLE: Pass[] = [[0, 0, 1, 1]];
const ADAM7: Pass[] = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }

  return table;
})();

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);

  return (crc ^ 0xffffffff) >>> 0;
}

function paeth(a: number, b: number, c: number) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function predict(filter: number, left: number, up: number, upLeft: number) {
  switch (filter) {
    case 1:
      return left;
    case 2:
      return up;
    case 3:
      return (left + up) >> 1;
    case 4:
      return paeth(left, up, upLeft);
    default:
      return 0;
  }
}

function filterRows(width: number, height: number, pixels: Uint32Array) {
  const stride = width * 4;
  const out = new Uint8Array(height * (stride + 1));
  let previous = new Uint8Array(stride);
  let current = new Uint8Array(stride);
  const trial = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = pixels[y * width + x];
      current[x * 4] = pixel & 255;
      current[x * 4 + 1] = (pixel >>> 8) & 255;
      current[x * 4 + 2] = (pixel >>> 16) & 255;
      current[x * 4 + 3] = pixel >>> 24;
    }

    const at = y * (stride + 1);
    let best = Number.POSITIVE_INFINITY;
    for (let filter = 0; filter < 5; filter++) {
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const left = i >= 4 ? current[i - 4] : 0;
        const upLeft = i >= 4 ? previous[i - 4] : 0;
        const value = (current[i] - predict(filter, left, previous[i], upLeft)) & 255;
        trial[i] = value;
        score += value < 128 ? value : 256 - value;
      }
      if (score < best) {
        best = score;
        out[at] = filter;
        out.set(trial, at + 1);
      }
    }

    [previous, current] = [current, previous];
  }

  return out;
}

function chunk(out: Uint8Array, at: number, type: string, data: Uint8Array) {
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(at, data.length);
  for (let i = 0; i < 4; i++) out[at + 4 + i] = type.charCodeAt(i);
  out.set(data, at + 8);
  view.setUint32(at + 8 + data.length, crc32(out.subarray(at + 4, at + 8 + data.length)));

  return at + 12 + data.length;
}

export async function encodePng(width: number, height: number, pixels: Uint32Array): Promise<Uint8Array<ArrayBuffer>> {
  const sizeOk = (side: number) => Number.isInteger(side) && side >= 1 && side <= MAX_SIDE;
  if (!sizeOk(width) || !sizeOk(height)) {
    throw new RangeError(`A PNG cannot be ${width} × ${height} pixels.`);
  }
  if (pixels.length < width * height) {
    throw new RangeError('There are fewer pixels than the size needs.');
  }

  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = RGBA;
  const rows = new Blob([filterRows(width, height, pixels)]).stream().pipeThrough(new CompressionStream('deflate'));
  const data = new Uint8Array(await new Response(rows).arrayBuffer());
  const out = new Uint8Array(SIGNATURE.length + 12 + header.length + 12 + data.length + 12);
  out.set(SIGNATURE);
  let at = chunk(out, SIGNATURE.length, 'IHDR', header);
  at = chunk(out, at, 'IDAT', data);
  chunk(out, at, 'IEND', new Uint8Array(0));

  return out;
}

interface Header {
  width: number;
  height: number;
  depth: number;
  colorType: number;
  interlaced: boolean;
}

function readHeader(data: Uint8Array): Header {
  if (data.length !== 13) {
    throw new PngError('damaged');
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  const [depth, colorType, compression, filtering, interlace] = data.subarray(8);
  if (!width || !height || width > MAX_SIDE || height > MAX_SIDE) {
    throw new PngError('damaged');
  }
  if (!DEPTHS[colorType]?.includes(depth)) {
    throw new PngError('unsupported');
  }
  if (compression !== 0 || filtering !== 0 || interlace > 1) {
    throw new PngError('unsupported');
  }
  if (width * height > MAX_PIXELS) {
    throw new PngError('unsupported');
  }

  return { width, height, depth, colorType, interlaced: interlace === 1 };
}

async function inflate(parts: Uint8Array[], size: number): Promise<Uint8Array> {
  const reader = new Blob(parts as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const pieces: Uint8Array[] = [];
  let length = 0;

  try {
    while (length < size) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      pieces.push(value);
      length += value.length;
    }

    await reader.cancel();
  } catch {
    void 0;
  }
  if (length < size) {
    throw new PngError('damaged');
  }

  const out = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    if (at === size) {
      break;
    }

    const count = Math.min(piece.length, size - at);
    out.set(piece.subarray(0, count), at);
    at += count;
  }

  return out;
}

function unfilter(data: Uint8Array, start: number, rows: number, stride: number, bytesPerPixel: number) {
  for (let y = 0; y < rows; y++) {
    const at = start + y * (stride + 1);
    const filter = data[at];
    if (filter > 4) {
      throw new PngError('damaged');
    }
    if (filter === 0) {
      continue;
    }

    const row = at + 1;
    const up = row - stride - 1;
    for (let i = 0; i < stride; i++) {
      const left = i >= bytesPerPixel ? data[row + i - bytesPerPixel] : 0;
      const above = y > 0 ? data[up + i] : 0;
      const aboveLeft = y > 0 && i >= bytesPerPixel ? data[up + i - bytesPerPixel] : 0;
      data[row + i] = data[row + i] + predict(filter, left, above, aboveLeft);
    }
  }
}

interface Format extends Header {
  palette: Uint32Array | null;
  key: number[] | null;
}

function readRow(
  data: Uint8Array,
  at: number,
  count: number,
  format: Format,
  samples: Uint16Array,
  out: Uint32Array,
  start: number,
  step: number,
) {
  const { depth, colorType, palette, key } = format;
  const channels = CHANNELS[colorType];
  const total = count * channels;
  if (depth === 16) {
    for (let k = 0; k < total; k++) samples[k] = (data[at + k * 2] << 8) | data[at + k * 2 + 1];
  } else if (depth === 8) {
    for (let k = 0; k < total; k++) samples[k] = data[at + k];
  } else {
    const mask = (1 << depth) - 1;
    for (let k = 0; k < total; k++) {
      const bit = k * depth;
      samples[k] = (data[at + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask;
    }
  }

  const shift = depth === 16 ? 8 : 0;
  const scale = depth < 8 ? 255 / ((1 << depth) - 1) : 1;
  const eight = (sample: number) => (sample >> shift) * scale;
  for (let i = 0; i < count; i++) {
    const s = i * channels;
    let pixel: number;
    if (colorType === PALETTE && palette) {
      pixel = palette[samples[s]];
    } else if (colorType === GRAY) {
      const gray = eight(samples[s]);
      pixel = rgba(gray, gray, gray, key && samples[s] === key[0] ? 0 : 255);
    } else if (colorType === GRAY_ALPHA) {
      const gray = eight(samples[s]);
      pixel = rgba(gray, gray, gray, eight(samples[s + 1]));
    } else if (colorType === RGB) {
      const keyed = key && samples[s] === key[0] && samples[s + 1] === key[1] && samples[s + 2] === key[2];
      pixel = rgba(eight(samples[s]), eight(samples[s + 1]), eight(samples[s + 2]), keyed ? 0 : 255);
    } else {
      pixel = rgba(eight(samples[s]), eight(samples[s + 1]), eight(samples[s + 2]), eight(samples[s + 3]));
    }

    out[start + i * step] = pixel;
  }
}

function readPalette(colors: Uint8Array, transparency: Uint8Array | null) {
  if (!colors.length || colors.length % 3 || colors.length > 256 * 3) {
    throw new PngError('damaged');
  }

  const palette = new Uint32Array(256).fill(rgba(0, 0, 0));
  for (let i = 0; i < colors.length / 3; i++) {
    palette[i] = rgba(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2], transparency?.[i] ?? 255);
  }

  return palette;
}

function readKey(transparency: Uint8Array | null, count: number) {
  if (!transparency || transparency.length < count * 2) {
    return null;
  }

  return Array.from({ length: count }, (_, i) => (transparency[i * 2] << 8) | transparency[i * 2 + 1]);
}

export async function decodePng(bytes: Uint8Array): Promise<PngImage> {
  if (bytes.length < SIGNATURE.length || SIGNATURE.some((byte, i) => bytes[i] !== byte)) {
    throw new PngError('not-png');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let header: Header | null = null;
  let colors: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const image: Uint8Array[] = [];
  let at = SIGNATURE.length;
  while (at < bytes.length) {
    if (at + 12 > bytes.length) {
      throw new PngError('damaged');
    }

    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (at + 12 + length > bytes.length) {
      throw new PngError('damaged');
    }

    const data = bytes.subarray(at + 8, at + 8 + length);
    at += 12 + length;
    if (!header) {
      if (type !== 'IHDR') {
        throw new PngError('damaged');
      }

      header = readHeader(data);
    } else if (type === 'PLTE') {
      colors = data;
    } else if (type === 'tRNS') {
      transparency = data;
    } else if (type === 'IDAT') {
      image.push(data);
    } else if (type === 'IEND') {
      break;
    } else if (!(type.charCodeAt(0) & 0x20)) {
      throw new PngError('unsupported');
    }
  }
  if (!header || !image.length) {
    throw new PngError('damaged');
  }
  if (header.colorType === PALETTE && !colors) {
    throw new PngError('damaged');
  }

  const { width, height, depth, colorType } = header;
  let key = null;
  if (colorType === GRAY) {
    key = readKey(transparency, 1);
  } else if (colorType === RGB) {
    key = readKey(transparency, 3);
  }

  const format: Format = {
    ...header,
    palette: colorType === PALETTE && colors ? readPalette(colors, transparency) : null,
    key,
  };
  const bitsPerPixel = depth * CHANNELS[colorType];
  const passes = (header.interlaced ? ADAM7 : WHOLE).map(([x, y, dx, dy]) => {
    const columns = width > x ? Math.ceil((width - x) / dx) : 0;
    const rows = height > y && columns ? Math.ceil((height - y) / dy) : 0;
    return { x, y, dx, dy, columns, rows, stride: Math.ceil((columns * bitsPerPixel) / 8) };
  });

  const data = await inflate(
    image,
    passes.reduce((sum, pass) => sum + pass.rows * (pass.stride + 1), 0),
  );

  const pixels = emptyPixels(width, height);
  const samples = new Uint16Array(width * CHANNELS[colorType]);
  let start = 0;
  for (const pass of passes) {
    if (!pass.rows) {
      continue;
    }

    unfilter(data, start, pass.rows, pass.stride, Math.ceil(bitsPerPixel / 8));
    for (let row = 0; row < pass.rows; row++) {
      const target = (pass.y + row * pass.dy) * width + pass.x;
      readRow(data, start + row * (pass.stride + 1) + 1, pass.columns, format, samples, pixels, target, pass.dx);
    }

    start += pass.rows * (pass.stride + 1);
  }

  return { width, height, pixels };
}
