import type { BlendMode } from './editorState.ts';
import { ByteWriter } from '../../../shared/lib/ByteWriter.ts';

export interface PsdLayer {
  name: string;
  top: number;
  left: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  visible: boolean;
  opacity: number;
  blend: BlendMode;
  extra: Uint8Array | null;
}

export interface PsdDocument {
  width: number;
  height: number;
  layers: PsdLayer[];
  composite: Uint8ClampedArray | null;
}

export type PsdProblem = 'not-psd' | 'too-large' | 'depth' | 'color-mode';

export class PsdError extends Error {
  constructor(readonly problem: PsdProblem) {
    super(problem);
  }
}

const BLEND_KEYS: Record<BlendMode, string> = {
  normal: 'norm',
  multiply: 'mul ',
  screen: 'scrn',
  overlay: 'over',
  darken: 'dark',
  lighten: 'lite',
  'color-dodge': 'div ',
  'color-burn': 'idiv',
  'hard-light': 'hLit',
  'soft-light': 'sLit',
  difference: 'diff',
  exclusion: 'smud',
  hue: 'hue ',
  saturation: 'sat ',
  color: 'colr',
  luminosity: 'lum ',
};
const BLEND_FROM_KEY = new Map(Object.entries(BLEND_KEYS).map(([mode, key]) => [key, mode as BlendMode]));
const EXTRA_KEY = 'dTfT';
const HIDDEN_FLAG = 0x02;
const MAX_SIDE = 30000;

class Writer extends ByteWriter {
  constructor() {
    super('big');
  }

  pad(from: number, step: number) {
    while ((this.length - from) % step) this.u8(0);
  }

  lengthOf(write: () => void, step = 1) {
    const at = this.length;
    this.u32(0);
    write();
    this.pad(at + 4, step);
    this.view.setUint32(at, this.length - at - 4, this.littleEndian);
  }
}

function packBits(source: Uint8Array, out: Uint8Array): number {
  let at = 0;
  let i = 0;
  const n = source.length;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 128 && source[i + run] === source[i]) run++;
    if (run >= 3 || (run === 2 && i + 2 >= n)) {
      out[at++] = 257 - run;
      out[at++] = source[i];
      i += run;
      continue;
    }

    let literal = 0;
    while (i + literal < n && literal < 128) {
      const next = i + literal;
      if (next + 2 < n && source[next] === source[next + 1] && source[next] === source[next + 2]) {
        break;
      }

      literal++;
    }

    out[at++] = literal - 1;
    out.set(source.subarray(i, i + literal), at);
    at += literal;
    i += literal;
  }

  return at;
}

function codeChannel(pixels: Uint8ClampedArray, width: number, height: number, channel: number) {
  const row = new Uint8Array(width);
  const scratch = new Uint8Array(width + Math.ceil(width / 128) + 2);
  const lengths = new Uint16Array(height);
  const parts: Uint8Array[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) row[x] = pixels[(y * width + x) * 4 + channel];
    const size = packBits(row, scratch);
    lengths[y] = size;
    parts.push(scratch.slice(0, size));
  }

  return { lengths, parts };
}

const CHANNELS: [id: number, offset: number][] = [
  [-1, 3],
  [0, 0],
  [1, 1],
  [2, 2],
];

export function writePsd(doc: PsdDocument): Uint8Array {
  if (doc.width > MAX_SIDE || doc.height > MAX_SIDE) {
    throw new PsdError('too-large');
  }

  const w = new Writer();
  w.ascii('8BPS');
  w.u16(1);
  for (let i = 0; i < 6; i++) w.u8(0);
  w.u16(4);
  w.u32(doc.height);
  w.u32(doc.width);
  w.u16(8);
  w.u16(3);
  w.u32(0);
  w.u32(0);

  const coded = doc.layers.map((layer) =>
    CHANNELS.map(([id, offset]) => {
      if (!layer.width || !layer.height) {
        return { id, lengths: new Uint16Array(0), parts: [] as Uint8Array[], size: 2 };
      }

      const { lengths, parts } = codeChannel(layer.pixels, layer.width, layer.height, offset);
      const size = 2 + lengths.length * 2 + parts.reduce((sum, part) => sum + part.length, 0);
      return { id, lengths, parts, size };
    }),
  );

  w.lengthOf(() => {
    w.lengthOf(() => {
      w.i16(-doc.layers.length);
      doc.layers.forEach((layer, index) => {
        w.i32(layer.top);
        w.i32(layer.left);
        w.i32(layer.top + layer.height);
        w.i32(layer.left + layer.width);
        w.u16(CHANNELS.length);
        for (const channel of coded[index]) {
          w.i16(channel.id);
          w.u32(channel.size);
        }

        w.ascii('8BIM');
        w.ascii(BLEND_KEYS[layer.blend] ?? 'norm');
        w.u8(Math.round(Math.min(1, Math.max(0, layer.opacity)) * 255));
        w.u8(0);
        w.u8(layer.visible ? 0 : HIDDEN_FLAG);
        w.u8(0);
        w.lengthOf(() => {
          w.u32(0);
          w.u32(0);
          const plain = layer.name.replace(/[^\x20-\x7e]/g, '?').slice(0, 255);
          const nameStart = w.length;
          w.u8(plain.length);
          w.ascii(plain);
          w.pad(nameStart, 4);
          w.ascii('8BIM');
          w.ascii('luni');
          w.lengthOf(() => {
            w.u32(layer.name.length);
            for (let i = 0; i < layer.name.length; i++) w.u16(layer.name.charCodeAt(i));
          }, 4);
          if (layer.extra) {
            const extra = layer.extra;
            w.ascii('8BIM');
            w.ascii(EXTRA_KEY);
            w.lengthOf(() => {
              w.u32(extra.length);
              w.bytes(extra);
            }, 4);
          }
        });
      });
      for (const channels of coded) {
        for (const channel of channels) {
          w.u16(1);
          for (const length of channel.lengths) w.u16(length);
          for (const part of channel.parts) w.bytes(part);
        }
      }
    }, 2);
    w.u32(0);
  });

  const composite = doc.composite ?? new Uint8ClampedArray(doc.width * doc.height * 4);
  const merged = [0, 1, 2, 3].map((channel) => codeChannel(composite, doc.width, doc.height, channel));
  w.u16(1);
  for (const channel of merged) for (const length of channel.lengths) w.u16(length);
  for (const channel of merged) for (const part of channel.parts) w.bytes(part);

  return w.result();
}

class Reader {
  readonly view: DataView;
  at = 0;

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  u8() {
    return this.view.getUint8(this.at++);
  }

  u16() {
    const value = this.view.getUint16(this.at);
    this.at += 2;

    return value;
  }

  i16() {
    const value = this.view.getInt16(this.at);
    this.at += 2;

    return value;
  }

  u32() {
    const value = this.view.getUint32(this.at);
    this.at += 4;

    return value;
  }

  i32() {
    const value = this.view.getInt32(this.at);
    this.at += 4;

    return value;
  }

  ascii(count: number) {
    let text = '';
    for (let i = 0; i < count; i++) text += String.fromCharCode(this.u8());

    return text;
  }

  take(count: number) {
    const part = this.bytes.subarray(this.at, this.at + count);
    this.at += count;

    return part;
  }
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function decodeChannel(data: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const out = new Uint8Array(width * height);
  if (data.length < 2 || !width || !height) {
    return out;
  }

  const coding = (data[0] << 8) | data[1];
  const body = data.subarray(2);
  if (coding === 0) {
    out.set(body.subarray(0, out.length));
  } else if (coding === 1) {
    let at = height * 2;
    let o = 0;
    for (let y = 0; y < height; y++) {
      const end = at + ((body[y * 2] << 8) | body[y * 2 + 1]);
      const rowEnd = (y + 1) * width;
      while (at < end && o < rowEnd) {
        const header = body[at++];
        if (header < 128) {
          const count = Math.min(header + 1, rowEnd - o);
          out.set(body.subarray(at, at + count), o);
          o += count;
          at += header + 1;
        } else if (header > 128) {
          const count = Math.min(257 - header, rowEnd - o);
          out.fill(body[at++], o, o + count);
          o += count;
        }
      }

      at = end;
      o = rowEnd;
    }
  } else if (coding === 2 || coding === 3) {
    const raw = await inflate(body);
    out.set(raw.subarray(0, out.length));
    if (coding === 3) {
      for (let y = 0; y < height; y++) for (let x = 1; x < width; x++) out[y * width + x] += out[y * width + x - 1];
    }
  }

  return out;
}

interface LayerRecord {
  top: number;
  left: number;
  bottom: number;
  right: number;
  channels: { id: number; length: number }[];
  blend: string;
  opacity: number;
  clipping: boolean;
  hidden: boolean;
  name: string;
  section: number;
  mask: { top: number; left: number; bottom: number; right: number; fill: number; off: boolean } | null;
  extra: Uint8Array | null;
}

function readRecord(r: Reader): LayerRecord {
  const top = r.i32();
  const left = r.i32();
  const bottom = r.i32();
  const right = r.i32();
  const count = r.u16();
  const channels = Array.from({ length: count }, () => ({ id: r.i16(), length: r.u32() }));
  r.ascii(4);
  const blend = r.ascii(4);
  const opacity = r.u8() / 255;
  const clipping = r.u8() === 1;
  const hidden = (r.u8() & HIDDEN_FLAG) !== 0;
  r.u8();
  const end = r.u32() + r.at;
  let mask: LayerRecord['mask'] = null;
  const maskLength = r.u32();
  const maskEnd = r.at + maskLength;
  if (maskLength >= 20) {
    mask = {
      top: r.i32(),
      left: r.i32(),
      bottom: r.i32(),
      right: r.i32(),
      fill: r.u8(),
      off: (r.u8() & 0x02) !== 0,
    };
  }

  r.at = maskEnd;
  const ranges = r.u32();
  r.at += ranges;
  const nameLength = r.u8();
  let name = r.ascii(nameLength);
  r.at += (4 - ((nameLength + 1) % 4)) % 4;
  let section = 0;
  let extra: Uint8Array | null = null;
  while (r.at + 12 <= end) {
    const signature = r.ascii(4);
    if (signature !== '8BIM' && signature !== '8B64') {
      break;
    }

    const key = r.ascii(4);
    const length = r.u32();
    const start = r.at;
    if (key === 'luni') {
      const characters = r.u32();
      let unicode = '';
      for (let i = 0; i < characters; i++) unicode += String.fromCharCode(r.u16());
      name = unicode.replace(/\0+$/, '');
    } else if (key === 'lsct' || key === 'lsdk') {
      section = r.u32();
    } else if (key === EXTRA_KEY && length >= 4) {
      const size = Math.min(r.u32(), length - 4);
      extra = r.bytes.slice(start + 4, start + 4 + size);
    }

    r.at = start + length;
  }

  r.at = end;

  return { top, left, bottom, right, channels, blend, opacity, clipping, hidden, name, section, mask, extra };
}

export async function readPsd(bytes: Uint8Array): Promise<PsdDocument> {
  const r = new Reader(bytes);
  if (bytes.length < 26 || r.ascii(4) !== '8BPS') {
    throw new PsdError('not-psd');
  }
  if (r.u16() !== 1) {
    throw new PsdError('too-large');
  }

  r.at += 6;
  const channelCount = r.u16();
  const height = r.u32();
  const width = r.u32();
  const depth = r.u16();
  const mode = r.u16();
  if (depth !== 8) {
    throw new PsdError('depth');
  }
  if (mode !== 3 && mode !== 1) {
    throw new PsdError('color-mode');
  }

  const gray = mode === 1;
  for (const _skipped of ['color mode data', 'image resources']) {
    const length = r.u32();
    r.at += length;
  }

  const sectionEnd = r.u32() + r.at;
  const records: LayerRecord[] = [];
  const data: Map<number, Uint8Array>[] = [];
  if (sectionEnd > r.at + 4) {
    const infoLength = r.u32();
    if (infoLength > 0) {
      const count = Math.abs(r.i16());
      for (let i = 0; i < count; i++) records.push(readRecord(r));
      for (const record of records) {
        const channels = new Map<number, Uint8Array>();
        for (const channel of record.channels) {
          const isMask = channel.id === -2;
          const w = isMask && record.mask ? record.mask.right - record.mask.left : record.right - record.left;
          const h = isMask && record.mask ? record.mask.bottom - record.mask.top : record.bottom - record.top;
          const part = r.take(channel.length);
          if (channel.id >= -2) {
            channels.set(channel.id, await decodeChannel(part, Math.max(0, w), Math.max(0, h)));
          }
        }

        data.push(channels);
      }
    }
  }

  r.at = sectionEnd;

  const layers: (PsdLayer & { clipping: boolean })[] = [];
  const groups: { hidden: boolean; opacity: number }[] = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    if (record.section === 1 || record.section === 2) {
      groups.push({ hidden: record.hidden, opacity: record.opacity });
      continue;
    }
    if (record.section === 3) {
      groups.pop();
      continue;
    }

    const w = Math.max(0, record.right - record.left);
    const h = Math.max(0, record.bottom - record.top);
    if ((!w || !h) && !record.extra) {
      continue;
    }

    const channels = data[i];
    const pixels = new Uint8ClampedArray(w * h * 4);
    const red = channels.get(0);
    const green = gray ? red : channels.get(1);
    const blue = gray ? red : channels.get(2);
    const alpha = channels.get(-1);
    for (let p = 0; p < w * h; p++) {
      pixels[p * 4] = red?.[p] ?? 0;
      pixels[p * 4 + 1] = green?.[p] ?? 0;
      pixels[p * 4 + 2] = blue?.[p] ?? 0;
      pixels[p * 4 + 3] = alpha ? alpha[p] : 255;
    }

    const mask = record.mask;
    const maskData = channels.get(-2);
    if (mask && maskData && !mask.off) {
      const maskWidth = mask.right - mask.left;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const mx = record.left + x - mask.left;
          const my = record.top + y - mask.top;
          const inside = mx >= 0 && my >= 0 && mx < maskWidth && my < mask.bottom - mask.top;
          const value = inside ? maskData[my * maskWidth + mx] : mask.fill;
          pixels[(y * w + x) * 4 + 3] = (pixels[(y * w + x) * 4 + 3] * value) / 255;
        }
    }

    const hidden = record.hidden || groups.some((group) => group.hidden);
    layers.push({
      name: record.name,
      top: record.top,
      left: record.left,
      width: w,
      height: h,
      pixels,
      visible: !hidden,
      opacity: groups.reduce((value, group) => value * group.opacity, record.opacity),
      blend: BLEND_FROM_KEY.get(record.blend) ?? 'normal',
      extra: record.extra,
      clipping: record.clipping,
    });
  }

  layers.reverse();

  let base: PsdLayer | null = null;
  for (const layer of layers) {
    if (!layer.clipping) {
      base = layer;
      continue;
    }

    for (let y = 0; y < layer.height; y++)
      for (let x = 0; x < layer.width; x++) {
        const bx = layer.left + x - (base?.left ?? 0);
        const by = layer.top + y - (base?.top ?? 0);
        const inside = base && bx >= 0 && by >= 0 && bx < base.width && by < base.height;
        const under = inside && base ? base.pixels[(by * base.width + bx) * 4 + 3] : 0;
        layer.pixels[(y * layer.width + x) * 4 + 3] = (layer.pixels[(y * layer.width + x) * 4 + 3] * under) / 255;
      }
  }

  let composite: Uint8ClampedArray | null = null;
  if (!layers.length && r.at + 2 <= bytes.length) {
    composite = new Uint8ClampedArray(width * height * 4);
    const coding = r.u16();
    const planes: Uint8Array[] = [];
    if (coding === 1) {
      const lengths = Array.from({ length: channelCount * height }, () => r.u16());
      for (let c = 0; c < channelCount; c++) {
        const rows = lengths.slice(c * height, (c + 1) * height);
        const size = rows.reduce((sum, length) => sum + length, 0);
        const header = new Uint8Array(2 + height * 2);
        header[1] = 1;
        rows.forEach((length, y) => {
          header[2 + y * 2] = length >> 8;
          header[3 + y * 2] = length & 0xff;
        });
        const joined = new Uint8Array(header.length + size);
        joined.set(header);
        joined.set(r.take(size), header.length);
        planes.push(await decodeChannel(joined, width, height));
      }
    } else {
      for (let c = 0; c < channelCount; c++) {
        const joined = new Uint8Array(2 + width * height);
        joined.set(r.take(width * height), 2);
        planes.push(await decodeChannel(joined, width, height));
      }
    }

    const colors = gray ? 1 : 3;
    for (let p = 0; p < width * height; p++) {
      composite[p * 4] = planes[0]?.[p] ?? 0;
      composite[p * 4 + 1] = planes[gray ? 0 : 1]?.[p] ?? 0;
      composite[p * 4 + 2] = planes[gray ? 0 : 2]?.[p] ?? 0;
      composite[p * 4 + 3] = planes.length > colors ? planes[colors][p] : 255;
    }
  }

  const decoded = layers.map((entry) => {
    const { clipping: _clipping, ...layer } = entry;
    return layer;
  });

  return { width, height, layers: decoded, composite };
}
