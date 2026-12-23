import { ByteWriter } from '../../../shared/lib/ByteWriter.ts';
import { alpha, blue, DEFAULT_DURATION, emptyPixels, green, red, rgba, TRANSPARENT } from './model.ts';

export interface GifFrame {
  pixels: Uint32Array;
  duration: number;
}

export interface GifAnimation {
  width: number;
  height: number;
  frames: GifFrame[];
  loop: number;
}

export type GifProblem = 'not-gif' | 'damaged';

export class GifError extends Error {
  constructor(readonly problem: GifProblem) {
    super(problem);
  }
}

const MAX_SIDE = 0xffff;
const MAX_CODES = 4096;
const MAX_CODE_SIZE = 12;
const MIN_DELAY = 2;
const EXTENSION = 0x21;
const IMAGE = 0x2c;
const TRAILER = 0x3b;
const CONTROL_LABEL = 0xf9;
const APPLICATION_LABEL = 0xff;
const KEEP = 1;
const CLEAR = 2;
const RESTORE = 3;
const LOOP_APPS = ['NETSCAPE2.0', 'ANIMEXTS1.0'];

const opaque = (pixel: number) => (pixel | 0xff000000) >>> 0;
const seeThrough = (pixel: number) => alpha(pixel) < 128;

class Writer extends ByteWriter {
  constructor() {
    super('little');
  }

  subBlocks(data: Uint8Array) {
    for (let at = 0; at < data.length; at += 255) {
      const part = data.subarray(at, at + 255);
      this.u8(part.length);
      this.bytes(part);
    }

    this.u8(0);
  }
}

function tableBits(count: number) {
  let bits = 1;
  while (1 << bits < count) bits++;

  return bits;
}

function writeTable(w: Writer, colors: ArrayLike<number>, offset: number, bits: number) {
  for (let i = 0; i < 1 << bits; i++) {
    const color = colors[i - offset] ?? 0;
    w.u8(red(color));
    w.u8(green(color));
    w.u8(blue(color));
  }
}

function lzwEncode(indices: Uint8Array, minSize: number, table: Int16Array, keys: Int32Array): Uint8Array {
  const out = new Writer();
  const clear = 1 << minSize;
  const end = clear + 1;
  let next = end + 1;
  let size = minSize + 1;
  let pending = 0;
  let bits = 0;
  const emit = (code: number) => {
    pending |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.u8(pending & 0xff);
      pending >>>= 8;
      bits -= 8;
    }
  };

  const reset = () => {
    for (let code = end + 1; code < next; code++) table[keys[code]] = 0;
    next = end + 1;
    size = minSize + 1;
  };

  emit(clear);
  if (indices.length) {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const index = indices[i];
      const key = (prefix << 8) | index;
      const known = table[key];
      if (known) {
        prefix = known;
        continue;
      }

      emit(prefix);
      if (next === MAX_CODES) {
        emit(clear);
        reset();
      } else {
        if (next >= 1 << size) {
          size++;
        }
        table[key] = next;
        keys[next++] = key;
      }

      prefix = index;
    }

    emit(prefix);
    if (next >= 1 << size && size < MAX_CODE_SIZE) {
      size++;
    }
  }

  emit(end);
  if (bits) {
    out.u8(pending & 0xff);
  }
  reset();

  return out.result();
}

interface Palette {
  colors: ArrayLike<number>;
  used: Uint32Array;
  index: Uint8Array;
}

function exactPalette(used: Uint32Array, offset: number): Palette {
  return { colors: used, used, index: Uint8Array.from(used, (_, i) => i + offset) };
}

function tableIndex(palette: Palette, color: number) {
  const { used } = palette;
  let low = 0;
  let high = used.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (used[middle] < color) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return palette.index[low];
}

function sharedColors(frames: GifFrame[], limit: number): Uint32Array | null {
  const colors = new Set<number>();
  let last = -1;
  for (const { pixels } of frames) {
    for (const pixel of pixels) {
      if (pixel === last || seeThrough(pixel)) {
        continue;
      }

      last = pixel;
      colors.add(opaque(pixel));
      if (colors.size > limit) {
        return null;
      }
    }
  }

  return Uint32Array.from(colors).sort();
}

function histogram(pixels: Uint32Array) {
  const colors = new Uint32Array(pixels.length);
  let count = 0;
  for (const pixel of pixels)
    if (!seeThrough(pixel)) {
      colors[count++] = opaque(pixel);
    }
  colors.subarray(0, count).sort();
  const counts = new Uint32Array(count);
  let distinct = 0;
  for (let i = 0; i < count; i++) {
    if (distinct && colors[distinct - 1] === colors[i]) {
      counts[distinct - 1]++;
    } else {
      colors[distinct] = colors[i];
      counts[distinct++] = 1;
    }
  }

  return { colors: colors.slice(0, distinct), counts: counts.subarray(0, distinct) };
}

const STATS = 7;

function addColor(stats: Float64Array, at: number, color: number, weight: number) {
  stats[at] += weight;
  for (let c = 0; c < 3; c++) {
    const value = (color >>> (c * 8)) & 0xff;
    stats[at + 1 + c] += value * weight;
    stats[at + 4 + c] += value * value * weight;
  }
}

const spread = (stats: Float64Array, c: number) => stats[4 + c] - (stats[1 + c] * stats[1 + c]) / stats[0];
const boxError = (stats: Float64Array) => (stats[0] ? spread(stats, 0) + spread(stats, 1) + spread(stats, 2) : 0);

function medianCut(colors: Uint32Array, counts: Uint32Array, size: number) {
  const order = new Uint32Array(colors.length);
  for (let i = 0; i < order.length; i++) order[i] = i;
  const sorted = new Uint32Array(colors.length);
  const bins = new Float64Array(256 * STATS);
  const tally = new Uint32Array(256);
  const left = new Float64Array(STATS);
  const right = new Float64Array(STATS);
  const bestLeft = new Float64Array(STATS);

  const cutAlong = (start: number, end: number, stats: Float64Array, channel: number) => {
    const shift = channel * 8;
    bins.fill(0);
    tally.fill(0);
    for (let i = start; i < end; i++) {
      const color = colors[order[i]];
      const value = (color >>> shift) & 0xff;
      tally[value]++;
      addColor(bins, value * STATS, color, counts[order[i]]);
    }

    left.fill(0);
    let cut = -1;
    let least = Number.POSITIVE_INFINITY;
    let below = start;
    for (let value = 0; value < 256; value++) {
      if (!tally[value]) {
        continue;
      }

      below += tally[value];
      if (below === end) {
        break;
      }

      for (let k = 0; k < STATS; k++) {
        left[k] += bins[value * STATS + k];
        right[k] = stats[k] - left[k];
      }

      const total = boxError(left) + boxError(right);
      if (total < least) {
        least = total;
        cut = below;
        bestLeft.set(left);
      }
    }
    if (cut < 0) {
      return -1;
    }

    let at = start;
    for (let value = 0; value < 256; value++) {
      const count = tally[value];
      tally[value] = at;
      at += count;
    }

    for (let i = start; i < end; i++) sorted[tally[(colors[order[i]] >>> shift) & 0xff]++] = order[i];
    order.set(sorted.subarray(start, end), start);

    return cut;
  };

  const whole = new Float64Array(STATS);
  for (let i = 0; i < colors.length; i++) addColor(whole, 0, colors[i], counts[i]);
  const boxes = [{ start: 0, end: colors.length, stats: whole, error: boxError(whole) }];
  while (boxes.length < size) {
    let pick = -1;
    boxes.forEach(({ start, end, error }, i) => {
      if (end - start > 1 && error > 0 && (pick < 0 || error > boxes[pick].error)) {
        pick = i;
      }
    });
    if (pick < 0) {
      break;
    }

    const box = boxes[pick];
    const channels = [0, 1, 2].sort((a, b) => spread(box.stats, b) - spread(box.stats, a));
    let cut = -1;
    for (const channel of channels) {
      cut = cutAlong(box.start, box.end, box.stats, channel);
      if (cut >= 0) {
        break;
      }
    }
    if (cut < 0) {
      box.error = 0;
      continue;
    }

    const lower = bestLeft.slice();
    const upper = box.stats.map((value, k) => value - lower[k]);
    boxes[pick] = { start: box.start, end: cut, stats: lower, error: boxError(lower) };
    boxes.push({ start: cut, end: box.end, stats: upper, error: boxError(upper) });
  }

  const boxOf = new Uint8Array(colors.length);
  boxes.forEach(({ start, end }, b) => {
    for (let i = start; i < end; i++) boxOf[order[i]] = b;
  });
  const palette = boxes.map(({ stats }) =>
    rgba(Math.round(stats[1] / stats[0]), Math.round(stats[2] / stats[0]), Math.round(stats[3] / stats[0])),
  );

  return { palette, boxOf };
}

function nearestIndices(colors: Uint32Array, boxOf: Uint8Array, palette: number[], offset: number) {
  const byRed = palette.map((_, i) => i).sort((a, b) => red(palette[a]) - red(palette[b]));
  const reds = byRed.map((i) => red(palette[i]));
  const greens = byRed.map((i) => green(palette[i]));
  const blues = byRed.map((i) => blue(palette[i]));
  const index = new Uint8Array(colors.length);
  for (let c = 0; c < colors.length; c++) {
    const r = red(colors[c]);
    const g = green(colors[c]);
    const b = blue(colors[c]);
    let found = boxOf[c];
    const own = palette[found];
    let best = (red(own) - r) ** 2 + (green(own) - g) ** 2 + (blue(own) - b) ** 2;
    let low = 0;
    let high = byRed.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (reds[middle] < r) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    for (let j = low; j < byRed.length && (reds[j] - r) ** 2 < best; j++) {
      const distance = (reds[j] - r) ** 2 + (greens[j] - g) ** 2 + (blues[j] - b) ** 2;
      if (distance < best) {
        best = distance;
        found = byRed[j];
      }
    }

    for (let j = low - 1; j >= 0 && (reds[j] - r) ** 2 < best; j--) {
      const distance = (reds[j] - r) ** 2 + (greens[j] - g) ** 2 + (blues[j] - b) ** 2;
      if (distance < best) {
        best = distance;
        found = byRed[j];
      }
    }

    index[c] = found + offset;
  }

  return index;
}

function framePalette(pixels: Uint32Array, slots: number, offset: number): Palette {
  const { colors, counts } = histogram(pixels);
  if (colors.length <= slots) {
    return exactPalette(colors, offset);
  }

  const { palette, boxOf } = medianCut(colors, counts, slots);
  return { colors: palette, used: colors, index: nearestIndices(colors, boxOf, palette, offset) };
}

export function encodeGif(width: number, height: number, frames: GifFrame[], loop = 0): Uint8Array<ArrayBuffer> {
  if (!frames.length) {
    throw new RangeError('A GIF needs at least one frame');
  }
  if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) {
    throw new RangeError('GIF size out of range');
  }

  for (const frame of frames)
    if (frame.pixels.length !== width * height) {
      throw new RangeError('Frame pixels do not match the GIF size');
    }

  const clears = frames.map(({ pixels }) => pixels.some(seeThrough));
  const anyClear = clears.includes(true);
  const shared = sharedColors(frames, anyClear ? 255 : 256);
  const sharedOffset = anyClear ? 1 : 0;
  const sharedPalette = shared ? exactPalette(shared, sharedOffset) : null;
  const sharedBits = shared ? tableBits(shared.length + sharedOffset) : 0;

  const w = new Writer();
  w.ascii('GIF89a');
  w.u16(width);
  w.u16(height);
  w.u8(shared ? 0xf0 | (sharedBits - 1) : 0);
  w.u8(0);
  w.u8(0);
  if (shared) {
    writeTable(w, shared, sharedOffset, sharedBits);
  }

  const plays = Math.max(0, Math.round(loop));
  if (frames.length > 1 && plays !== 1) {
    w.u8(EXTENSION);
    w.u8(APPLICATION_LABEL);
    w.u8(11);
    w.ascii(LOOP_APPS[0]);
    w.u8(3);
    w.u8(1);
    w.u16(plays ? Math.min(plays - 1, 0xffff) : 0);
    w.u8(0);
  }

  const table = new Int16Array(MAX_CODES << 8);
  const keys = new Int32Array(MAX_CODES);
  const indices = new Uint8Array(width * height);
  frames.forEach((frame, f) => {
    const clear = clears[f];
    const offset = clear ? 1 : 0;
    const palette = sharedPalette ?? framePalette(frame.pixels, 256 - offset, offset);
    const local = palette !== sharedPalette;
    let last = -1;
    let lastIndex = 0;
    for (let p = 0; p < frame.pixels.length; p++) {
      const pixel = frame.pixels[p];
      if (seeThrough(pixel)) {
        indices[p] = 0;
        continue;
      }

      if (pixel !== last) {
        last = pixel;
        lastIndex = tableIndex(palette, opaque(pixel));
      }

      indices[p] = lastIndex;
    }

    const disposal = clear || clears[(f + 1) % frames.length] ? CLEAR : KEEP;
    const delay = Math.min(0xffff, Math.max(MIN_DELAY, Math.round(frame.duration / 10)));
    w.u8(EXTENSION);
    w.u8(CONTROL_LABEL);
    w.u8(4);
    w.u8((disposal << 2) | offset);
    w.u16(delay);
    w.u8(0);
    w.u8(0);

    const localBits = local ? tableBits(palette.colors.length + offset) : 0;
    w.u8(IMAGE);
    w.u16(0);
    w.u16(0);
    w.u16(width);
    w.u16(height);
    w.u8(local ? 0x80 | (localBits - 1) : 0);
    if (local) {
      writeTable(w, palette.colors, offset, localBits);
    }
    const minSize = Math.max(2, local ? localBits : sharedBits);
    w.u8(minSize);
    w.subBlocks(lzwEncode(indices, minSize, table, keys));
  });
  w.u8(TRAILER);

  return w.result();
}

class Reader {
  at = 0;

  constructor(readonly bytes: Uint8Array) {}

  get done() {
    return this.at >= this.bytes.length;
  }

  u8() {
    if (this.at >= this.bytes.length) {
      throw new GifError('damaged');
    }

    return this.bytes[this.at++];
  }

  u16() {
    const low = this.u8();
    return low | (this.u8() << 8);
  }

  ascii(count: number) {
    let text = '';
    for (let i = 0; i < count; i++) text += String.fromCharCode(this.u8());

    return text;
  }

  take(count: number) {
    if (this.at + count > this.bytes.length) {
      throw new GifError('damaged');
    }

    const part = this.bytes.subarray(this.at, this.at + count);
    this.at += count;

    return part;
  }

  subBlocks() {
    const parts: Uint8Array[] = [];
    for (let length = this.u8(); length; length = this.u8()) parts.push(this.take(length));

    return parts;
  }
}

function readTable(r: Reader, flags: number) {
  const colors = new Uint32Array(2 << (flags & 7));
  for (let i = 0; i < colors.length; i++) colors[i] = rgba(r.u8(), r.u8(), r.u8());

  return colors;
}

function join(parts: Uint8Array[]) {
  if (parts.length === 1) {
    return parts[0];
  }

  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }

  return out;
}

interface GifImage {
  left: number;
  top: number;
  width: number;
  height: number;
  interlaced: boolean;
  palette: Uint32Array | null;
  minSize: number;
  data: Uint8Array;
  duration: number;
  disposal: number;
  transparent: number;
}

function lzwDecode(data: Uint8Array, minSize: number, out: Uint16Array): number {
  const clear = 1 << minSize;
  const end = clear + 1;
  const prefix = new Uint16Array(MAX_CODES);
  const suffix = new Uint16Array(MAX_CODES);
  const first = new Uint16Array(MAX_CODES);
  const lengths = new Uint16Array(MAX_CODES);
  for (let code = 0; code < clear; code++) {
    suffix[code] = code;
    first[code] = code;
    lengths[code] = 1;
  }

  let size = minSize + 1;
  let next = end + 1;
  let previous = -1;
  let pending = 0;
  let bits = 0;
  let at = 0;
  let o = 0;
  while (o < out.length) {
    while (bits < size) {
      if (at >= data.length) {
        return o;
      }

      pending |= data[at++] << bits;
      bits += 8;
    }

    const code = pending & ((1 << size) - 1);
    pending >>>= size;
    bits -= size;
    if (code === clear) {
      size = minSize + 1;
      next = end + 1;
      previous = -1;
      continue;
    }
    if (code === end) {
      break;
    }
    if (previous < 0) {
      if (code > end) {
        break;
      }

      out[o++] = code;
      previous = code;
      continue;
    }
    if (code > next) {
      break;
    }

    if (next < MAX_CODES) {
      prefix[next] = previous;
      suffix[next] = code < next ? first[code] : first[previous];
      first[next] = first[previous];
      lengths[next] = lengths[previous] + 1;
      next++;
      if (next >= 1 << size && size < MAX_CODE_SIZE) {
        size++;
      }
    }

    const length = lengths[code];
    let walk = code;
    for (let k = length - 1; k >= 0; k--) {
      if (o + k < out.length) {
        out[o + k] = suffix[walk];
      }
      walk = prefix[walk];
    }

    o += length;
    previous = code;
  }

  return Math.min(o, out.length);
}

function rowOrder(height: number, interlaced: boolean) {
  const rows = new Uint32Array(height);
  if (!interlaced) {
    for (let y = 0; y < height; y++) rows[y] = y;
    return rows;
  }

  let at = 0;
  for (const [start, step] of [
    [0, 8],
    [4, 8],
    [2, 4],
    [1, 2],
  ])
    for (let y = start; y < height; y += step) rows[at++] = y;

  return rows;
}

function drawImage(canvas: Uint32Array, width: number, height: number, image: GifImage, palette: Uint32Array) {
  const { left, top, width: w, height: h } = image;
  if (!w || !h) {
    return;
  }

  const indices = new Uint16Array(w * h);
  const count = lzwDecode(image.data, image.minSize, indices);
  const rows = rowOrder(h, image.interlaced);
  for (let row = 0; row < h && row * w < count; row++) {
    const y = top + rows[row];
    if (y >= height) {
      continue;
    }

    const start = row * w;
    const stop = Math.min(w, width - left, count - start);
    for (let x = 0; x < stop; x++) {
      const index = indices[start + x];
      if (index === image.transparent || index >= palette.length) {
        continue;
      }

      canvas[y * width + left + x] = palette[index];
    }
  }
}

export function decodeGif(bytes: Uint8Array): GifAnimation {
  const r = new Reader(bytes);
  if (bytes.length < 6 || !/^GIF8[79]a$/.test(r.ascii(6))) {
    throw new GifError('not-gif');
  }

  let width = r.u16();
  let height = r.u16();
  const flags = r.u8();
  r.u8();
  r.u8();
  const global = flags & 0x80 ? readTable(r, flags) : null;

  const images: GifImage[] = [];
  let loop = 1;
  const noControl = { duration: DEFAULT_DURATION, disposal: 0, transparent: -1 };
  let control = noControl;
  while (!r.done) {
    const introducer = r.u8();
    if (introducer === TRAILER) {
      break;
    }
    if (introducer === EXTENSION) {
      const label = r.u8();
      const [head, ...rest] = r.subBlocks();
      if (label === CONTROL_LABEL && head && head.length >= 4) {
        const delay = head[1] | (head[2] << 8);
        const method = (head[0] >> 2) & 7;
        control = {
          duration: delay ? delay * 10 : DEFAULT_DURATION,
          disposal: method === 4 ? RESTORE : method,
          transparent: head[0] & 1 ? head[3] : -1,
        };
      } else if (label === APPLICATION_LABEL && head && LOOP_APPS.includes(String.fromCharCode(...head))) {
        const data = rest[0];
        if (data && data.length >= 3 && data[0] === 1) {
          const count = data[1] | (data[2] << 8);
          loop = count ? count + 1 : 0;
        }
      }
      continue;
    }
    if (introducer === IMAGE) {
      const left = r.u16();
      const top = r.u16();
      const w = r.u16();
      const h = r.u16();
      const imageFlags = r.u8();
      const palette = imageFlags & 0x80 ? readTable(r, imageFlags) : null;
      const minSize = r.u8();
      if (minSize < 1 || minSize >= MAX_CODE_SIZE) {
        throw new GifError('damaged');
      }

      const data = join(r.subBlocks());
      images.push({
        left,
        top,
        width: w,
        height: h,
        interlaced: (imageFlags & 0x40) !== 0,
        palette,
        minSize,
        data,
        ...control,
      });
      control = noControl;
      continue;
    }
    if (images.length) {
      break;
    }

    throw new GifError('damaged');
  }
  if (!images.length) {
    throw new GifError('damaged');
  }

  if (!width) {
    width = Math.max(...images.map((image) => image.left + image.width));
  }
  if (!height) {
    height = Math.max(...images.map((image) => image.top + image.height));
  }
  if (!width || !height) {
    throw new GifError('damaged');
  }

  const canvas = emptyPixels(width, height);
  const noColors = new Uint32Array(0);
  const frames: GifFrame[] = [];
  for (const image of images) {
    const before = image.disposal === RESTORE ? canvas.slice() : null;
    drawImage(canvas, width, height, image, image.palette ?? global ?? noColors);
    frames.push({ pixels: canvas.slice(), duration: image.duration });
    if (image.disposal === CLEAR) {
      const right = Math.min(width, image.left + image.width);
      for (let y = image.top; y < Math.min(height, image.top + image.height); y++)
        if (image.left < right) {
          canvas.fill(TRANSPARENT, y * width + image.left, y * width + right);
        }
    } else if (before) {
      canvas.set(before);
    }
  }

  return { width, height, frames, loop };
}
