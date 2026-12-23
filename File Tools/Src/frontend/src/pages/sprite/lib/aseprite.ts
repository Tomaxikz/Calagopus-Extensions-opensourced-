import { ByteWriter } from '../../../shared/lib/ByteWriter.ts';
import {
  alpha,
  blue,
  type Cel,
  coverCanvas,
  createLayer,
  createTileset,
  DEFAULT_DURATION,
  emptyPixels,
  type Frame,
  green,
  hexToPixel,
  type LayerKind,
  MAX_SPRITE_SIZE,
  pixelToHex,
  red,
  rgba,
  SPRITE_BLENDS,
  type Sprite,
  type SpriteLayer,
  type Tag,
  type TagDirection,
  TILE_FLIP_D,
  TILE_FLIP_X,
  TILE_FLIP_Y,
  TILE_ID_MASK,
  type TilemapCel,
  type Tileset,
} from './model.ts';

export type AsepriteProblem = 'not-aseprite' | 'too-large' | 'damaged';

export class AsepriteError extends Error {
  constructor(readonly problem: AsepriteProblem) {
    super(problem);
  }
}

const FILE_MAGIC = 0xa5e0;
const FRAME_MAGIC = 0xf1fa;
const HEADER_SIZE = 128;
const FRAME_HEADER_SIZE = 16;
const CHUNK_HEADER_SIZE = 6;

const CHUNK_OLD_PALETTE = 0x0004;
const CHUNK_OLD_PALETTE_64 = 0x0011;
const CHUNK_LAYER = 0x2004;
const CHUNK_CEL = 0x2005;
const CHUNK_COLOR_PROFILE = 0x2007;
const CHUNK_TAGS = 0x2018;
const CHUNK_PALETTE = 0x2019;
const CHUNK_TILESET = 0x2023;

const HEADER_LAYER_OPACITY = 1;
const HEADER_GROUP_OPACITY = 2;
const HEADER_LAYER_UUID = 4;

const LAYER_VISIBLE = 1;
const LAYER_EDITABLE = 2;
const LAYER_LOCK_MOVE = 4;
const LAYER_BACKGROUND = 8;
const LAYER_COLLAPSED = 32;
const LAYER_KINDS: LayerKind[] = ['image', 'group', 'tilemap'];

const CEL_RAW = 0;
const CEL_LINKED = 1;
const CEL_IMAGE = 2;
const CEL_TILEMAP = 3;

const TILESET_EXTERNAL = 1;
const TILESET_INSIDE = 2;
const TILESET_ZERO_EMPTY = 4;

const DIRECTIONS: TagDirection[] = ['forward', 'reverse', 'pingpong', 'pingpong-reverse'];
const COLOR_HAS_NAME = 1;
const SRGB_PROFILE = 1;
const BLACK = rgba(0, 0, 0);
const MAX_IMAGE_PIXELS = 1 << 24;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

class Writer extends ByteWriter {
  constructor() {
    super('little');
  }

  zeros(count: number) {
    this.reserve(count);
    this.buffer.fill(0, this.length, this.length + count);
    this.length += count;
  }

  text(value: string) {
    const data = encoder.encode(value).subarray(0, 0xffff);
    this.u16(data.length);
    this.bytes(data);
  }

  setU16(at: number, value: number) {
    this.view.setUint16(at, value, this.littleEndian);
  }

  setU32(at: number, value: number) {
    this.view.setUint32(at, value, this.littleEndian);
  }
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const byte = (fraction: number) => Math.round(Math.min(1, Math.max(0, fraction)) * 255);
const word = (value: number) => Math.round(Math.min(0xffff, Math.max(0, value)));
const short = (value: number) => Math.round(Math.min(0x7fff, Math.max(-0x8000, value)));

function startFrame(w: Writer, duration: number) {
  const at = w.length;
  w.u32(0);
  w.u16(FRAME_MAGIC);
  w.u16(0);
  w.u16(Math.max(1, word(duration)));
  w.zeros(2);
  w.u32(0);
  let count = 0;
  return {
    chunk(type: number, write: () => void) {
      const start = w.length;
      w.u32(0);
      w.u16(type);
      write();
      w.setU32(start, w.length - start);
      count++;
    },

    end() {
      w.setU32(at, w.length - at);
      w.setU16(at + 6, Math.min(count, 0xffff));
      w.setU32(at + 12, count);
    },
  };
}

function opaqueBounds(pixels: Uint32Array, width: number, height: number) {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!(pixels[y * width + x] >>> 24)) {
        continue;
      }

      if (x < left) {
        left = x;
      }
      if (x > right) {
        right = x;
      }
      if (y < top) {
        top = y;
      }
      bottom = y;
    }
  }

  return right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

function rgbaBytes(pixels: Uint32Array, stride: number, left: number, top: number, width: number, height: number) {
  const out = new Uint8Array(width * height * 4);
  let at = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = pixels[(top + y) * stride + left + x] ?? 0;
      out[at++] = red(pixel);
      out[at++] = green(pixel);
      out[at++] = blue(pixel);
      out[at++] = alpha(pixel);
    }
  }

  return out;
}

function tilesetBytes(tileset: Tileset) {
  const { tileWidth, tileHeight } = tileset;
  const count = Math.max(1, tileset.tiles.length);
  const out = new Uint8Array(tileWidth * tileHeight * count * 4);
  for (let t = 1; t < count; t++) {
    out.set(rgbaBytes(tileset.tiles[t], tileWidth, 0, 0, tileWidth, tileHeight), t * tileWidth * tileHeight * 4);
  }

  return { count, data: out };
}

export async function writeAseprite(sprite: Sprite): Promise<Uint8Array<ArrayBuffer>> {
  const { width, height, grid } = sprite;
  const w = new Writer();
  w.u32(0);
  w.u16(FILE_MAGIC);
  w.u16(sprite.frames.length);
  w.u16(width);
  w.u16(height);
  w.u16(32);
  w.u32(HEADER_LAYER_OPACITY | HEADER_GROUP_OPACITY);
  w.u16(word(sprite.frames[0]?.duration ?? DEFAULT_DURATION));
  w.zeros(8);
  w.u8(0);
  w.zeros(3);
  w.u16(Math.min(sprite.palette.length, 0xffff));
  w.u8(1);
  w.u8(1);
  w.i16(short(grid.x));
  w.i16(short(grid.y));
  w.u16(word(grid.width));
  w.u16(word(grid.height));
  w.zeros(HEADER_SIZE - w.length);

  const tilesets = await Promise.all(
    sprite.tilesets.map(async (tileset) => {
      const { count, data } = tilesetBytes(tileset);
      return { tileset, count, data: await deflate(data) };
    }),
  );
  const written = sprite.layers.map(() => new Map<Cel, { frame: number; x: number; y: number } | null>());
  const celStart = (layer: number, x: number, y: number, opacity: number, type: number) => {
    w.u16(layer);
    w.i16(x);
    w.i16(y);
    w.u8(byte(opacity));
    w.u16(type);
    w.zeros(7);
  };

  for (let frame = 0; frame < sprite.frames.length; frame++) {
    const f = startFrame(w, sprite.frames[frame].duration);
    if (frame === 0) {
      f.chunk(CHUNK_COLOR_PROFILE, () => {
        w.u16(SRGB_PROFILE);
        w.u16(0);
        w.u32(0);
        w.zeros(8);
      });
      const palette = sprite.palette;
      if (palette.length) {
        f.chunk(CHUNK_PALETTE, () => {
          w.u32(palette.length);
          w.u32(0);
          w.u32(palette.length - 1);
          w.zeros(8);
          for (const color of palette) {
            w.u16(0);
            w.u8(red(color));
            w.u8(green(color));
            w.u8(blue(color));
            w.u8(alpha(color));
          }
        });
      }

      tilesets.forEach(({ tileset, count, data }, index) => {
        f.chunk(CHUNK_TILESET, () => {
          w.u32(index);
          w.u32(TILESET_INSIDE | TILESET_ZERO_EMPTY);
          w.u32(count);
          w.u16(tileset.tileWidth);
          w.u16(tileset.tileHeight);
          w.i16(short(tileset.baseIndex));
          w.zeros(14);
          w.text(tileset.name);
          w.u32(data.length);
          w.bytes(data);
        });
      });
      for (const layer of sprite.layers) {
        f.chunk(CHUNK_LAYER, () => {
          let flags = 0;
          if (layer.visible) {
            flags |= LAYER_VISIBLE;
          }
          if (!layer.locked) {
            flags |= LAYER_EDITABLE;
          }
          if (layer.background) {
            flags |= LAYER_BACKGROUND | LAYER_LOCK_MOVE;
          }
          if (layer.collapsed) {
            flags |= LAYER_COLLAPSED;
          }
          w.u16(flags);
          w.u16(Math.max(0, LAYER_KINDS.indexOf(layer.kind)));
          w.u16(layer.level);
          w.u16(0);
          w.u16(0);
          w.u16(Math.max(0, SPRITE_BLENDS.indexOf(layer.blend)));
          w.u8(byte(layer.opacity));
          w.zeros(3);
          w.text(layer.name);
          if (layer.kind === 'tilemap') {
            w.u32(layer.tileset);
          }
        });
      }
      if (sprite.tags.length) {
        f.chunk(CHUNK_TAGS, () => {
          w.u16(sprite.tags.length);
          w.zeros(8);
          for (const tag of sprite.tags) {
            w.u16(word(tag.from));
            w.u16(word(tag.to));
            w.u8(Math.max(0, DIRECTIONS.indexOf(tag.direction)));
            w.u16(word(tag.repeat));
            w.zeros(6);
            const color = hexToPixel(tag.color) ?? BLACK;
            w.u8(red(color));
            w.u8(green(color));
            w.u8(blue(color));
            w.u8(0);
            w.text(tag.name);
          }
        });
      }
    }

    for (let index = 0; index < sprite.layers.length; index++) {
      const layer = sprite.layers[index];
      const cel = layer.cels[frame];
      if (!cel || layer.kind === 'group' || (cel.kind === 'tilemap') !== (layer.kind === 'tilemap')) {
        continue;
      }

      const seen = written[index];
      const first = seen.get(cel);
      if (first === null) {
        continue;
      }
      if (first) {
        f.chunk(CHUNK_CEL, () => {
          celStart(index, first.x, first.y, cel.opacity, CEL_LINKED);
          w.u16(first.frame);
        });
        continue;
      }
      if (cel.kind === 'tilemap') {
        const tiles = new Uint8Array(cel.tiles.length * 4);
        const view = new DataView(tiles.buffer);
        cel.tiles.forEach((tile, i) => view.setUint32(i * 4, tile, true));
        const data = await deflate(tiles);
        const x = short(cel.x);
        const y = short(cel.y);
        seen.set(cel, { frame, x, y });
        f.chunk(CHUNK_CEL, () => {
          celStart(index, x, y, cel.opacity, CEL_TILEMAP);
          w.u16(cel.cols);
          w.u16(cel.rows);
          w.u16(32);
          w.u32(TILE_ID_MASK);
          w.u32(TILE_FLIP_X);
          w.u32(TILE_FLIP_Y);
          w.u32(TILE_FLIP_D);
          w.zeros(10);
          w.bytes(data);
        });
        continue;
      }

      const bounds = opaqueBounds(cel.pixels, width, height);
      if (!bounds) {
        seen.set(cel, null);
        continue;
      }

      const box = layer.background ? { left: 0, top: 0, width, height } : bounds;
      const data = await deflate(rgbaBytes(cel.pixels, width, box.left, box.top, box.width, box.height));
      seen.set(cel, { frame, x: box.left, y: box.top });
      f.chunk(CHUNK_CEL, () => {
        celStart(index, box.left, box.top, cel.opacity, CEL_IMAGE);
        w.u16(box.width);
        w.u16(box.height);
        w.bytes(data);
      });
    }

    f.end();
  }

  w.setU32(0, w.length);

  return w.result();
}

class Reader {
  readonly view: DataView;
  at = 0;

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private need(count: number) {
    if (count < 0 || this.at + count > this.bytes.length) {
      throw new AsepriteError('damaged');
    }
  }

  u8() {
    this.need(1);
    return this.view.getUint8(this.at++);
  }

  u16() {
    this.need(2);
    const value = this.view.getUint16(this.at, true);
    this.at += 2;

    return value;
  }

  i16() {
    this.need(2);
    const value = this.view.getInt16(this.at, true);
    this.at += 2;

    return value;
  }

  u32() {
    this.need(4);
    const value = this.view.getUint32(this.at, true);
    this.at += 4;

    return value;
  }

  skip(count: number) {
    this.need(count);
    this.at += count;
  }

  take(count: number) {
    this.need(count);
    const part = this.bytes.subarray(this.at, this.at + count);
    this.at += count;

    return part;
  }

  rest() {
    return this.take(this.bytes.length - this.at);
  }

  text() {
    return decoder.decode(this.take(this.u16()));
  }
}

async function inflate(data: Uint8Array, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  if (!size) {
    return out;
  }

  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let at = 0;

  try {
    while (at < size) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      const count = Math.min(value.length, size - at);
      out.set(value.subarray(0, count), at);
      at += count;
    }
  } catch {
    void 0;
  }

  reader.cancel().catch(() => undefined);
  if (at < size) {
    throw new AsepriteError('damaged');
  }

  return out;
}

function checkArea(pixels: number) {
  if (pixels > MAX_IMAGE_PIXELS) {
    throw new AsepriteError('too-large');
  }
}

type PixelReader = (data: Uint8Array, i: number) => number;

function pixelReader(depth: number, palette: number[], transparent: number): PixelReader {
  if (depth === 32) {
    return (data, i) => {
      const a = data[i * 4 + 3];
      return a ? rgba(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], a) : 0;
    };
  }
  if (depth === 16) {
    return (data, i) => {
      const a = data[i * 2 + 1];
      const value = data[i * 2];
      return a ? rgba(value, value, value, a) : 0;
    };
  }

  return (data, i) => {
    const index = data[i];
    const color = index === transparent ? 0 : (palette[index] ?? 0);
    return color >>> 24 ? color : 0;
  };
}

interface TileLayout {
  id: number;
  flipX: number;
  flipY: number;
  flipD: number;
  empty: number;
}

function convertTiles(values: Uint32Array, layout: TileLayout, shifted: boolean) {
  const idMask = layout.id || TILE_ID_MASK;
  const shift = 31 - Math.clz32(idMask & -idMask);
  const out = new Uint32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (shifted && value === layout.empty) {
      continue;
    }

    const id = ((value & idMask) >>> shift) + (shifted ? 1 : 0);
    let tile = Math.min(id, TILE_ID_MASK);
    if (value & layout.flipX) {
      tile |= TILE_FLIP_X;
    }
    if (value & layout.flipY) {
      tile |= TILE_FLIP_Y;
    }
    if (value & layout.flipD) {
      tile |= TILE_FLIP_D;
    }
    out[i] = tile >>> 0;
  }

  return out;
}

interface ReadTileset {
  tileset: Tileset;
  shifted: boolean;
}

export async function readAseprite(bytes: Uint8Array): Promise<Sprite> {
  const r = new Reader(bytes);
  if (bytes.length < 6 || r.view.getUint16(4, true) !== FILE_MAGIC) {
    throw new AsepriteError('not-aseprite');
  }
  if (bytes.length < HEADER_SIZE) {
    throw new AsepriteError('damaged');
  }

  r.at = 6;
  const frameCount = r.u16();
  const width = r.u16();
  const height = r.u16();
  const depth = r.u16();
  const flags = r.u32();
  const speed = r.u16();
  r.skip(8);
  const transparentIndex = r.u8();
  r.skip(7);
  const gridX = r.i16();
  const gridY = r.i16();
  const gridWidth = r.u16();
  const gridHeight = r.u16();
  r.at = HEADER_SIZE;
  if (width > MAX_SPRITE_SIZE || height > MAX_SPRITE_SIZE) {
    throw new AsepriteError('too-large');
  }
  if (!width || !height || !frameCount || (depth !== 8 && depth !== 16 && depth !== 32)) {
    throw new AsepriteError('damaged');
  }

  const pixelSize = depth / 8;

  const layers: SpriteLayer[] = [];
  const frames: Frame[] = [];
  let tags: Tag[] = [];
  let palette: number[] = [];
  let paletteRead = false;
  let newPaletteRead = false;
  let spritePalette: number[] | null = null;
  const tilesets = new Map<number, ReadTileset>();
  const layouts = new Map<TilemapCel, TileLayout>();

  const setColor = (index: number, color: number) => {
    while (palette.length < index) palette.push(BLACK);
    palette[index] = color;
  };

  for (let frame = 0; frame < frameCount; frame++) {
    const start = r.at;
    const size = r.u32();
    if (r.u16() !== FRAME_MAGIC || size < FRAME_HEADER_SIZE || start + size > bytes.length) {
      throw new AsepriteError('damaged');
    }

    const end = start + size;
    const oldCount = r.u16();
    const duration = r.u16();
    r.skip(2);
    const newCount = r.u32();
    const count = oldCount === 0xffff && newCount ? newCount : oldCount;
    frames.push({ duration: duration || speed || DEFAULT_DURATION });
    const paint: ((palette: number[]) => void)[] = [];

    for (let i = 0; i < count && r.at < end; i++) {
      const chunkStart = r.at;
      if (chunkStart + CHUNK_HEADER_SIZE > end) {
        throw new AsepriteError('damaged');
      }

      const chunkSize = r.u32();
      const type = r.u16();
      const chunkEnd = chunkStart + chunkSize;
      if (chunkSize < CHUNK_HEADER_SIZE || chunkEnd > end) {
        throw new AsepriteError('damaged');
      }

      const c = new Reader(bytes.subarray(r.at, chunkEnd));
      r.at = chunkEnd;

      switch (type) {
        case CHUNK_LAYER: {
          const layerFlags = c.u16();
          const kind = LAYER_KINDS[c.u16()] ?? 'image';
          const level = c.u16();
          c.skip(4);
          const blend = c.u16();
          const opacity = c.u8();
          c.skip(3);
          const name = c.text();
          const tileset = kind === 'tilemap' ? c.u32() : 0;
          if (flags & HEADER_LAYER_UUID) {
            c.skip(16);
          }
          const kept = kind !== 'group' || (flags & HEADER_GROUP_OPACITY) !== 0;
          const previous = layers.at(-1);
          const deepest = previous ? previous.level + (previous.kind === 'group' ? 1 : 0) : 0;
          layers.push(
            createLayer(name, frameCount, {
              kind,
              level: Math.min(level, deepest),
              visible: (layerFlags & LAYER_VISIBLE) !== 0,
              locked: !(layerFlags & LAYER_EDITABLE),
              opacity: kept && flags & HEADER_LAYER_OPACITY ? opacity / 255 : 1,
              blend: (kept && SPRITE_BLENDS[blend]) || 'normal',
              background: (layerFlags & LAYER_BACKGROUND) !== 0,
              collapsed: (layerFlags & LAYER_COLLAPSED) !== 0,
              tileset,
            }),
          );
          break;
        }

        case CHUNK_CEL: {
          const layer: SpriteLayer | undefined = layers[c.u16()];
          const x = c.i16();
          const y = c.i16();
          const opacity = c.u8() / 255;
          const celType = c.u16();
          c.skip(7);
          if (!layer || layer.kind === 'group') {
            break;
          }

          if (celType === CEL_LINKED) {
            const linked = c.u16();
            layer.cels[frame] = linked < frame ? layer.cels[linked] : null;
          } else if (celType === CEL_TILEMAP && layer.kind === 'tilemap') {
            const cols = c.u16();
            const rows = c.u16();
            const bits = c.u16();
            const layout: TileLayout = {
              id: c.u32(),
              flipX: c.u32(),
              flipY: c.u32(),
              flipD: c.u32(),
              empty: bits === 32 ? 0xffffffff : (1 << bits) - 1,
            };
            c.skip(10);
            if (bits !== 8 && bits !== 16 && bits !== 32) {
              throw new AsepriteError('damaged');
            }
            if (!cols || !rows) {
              layer.cels[frame] = null;
              break;
            }

            checkArea(cols * rows);
            const tileBytes = bits / 8;
            const data = await inflate(c.rest(), cols * rows * tileBytes);
            const view = new DataView(data.buffer);
            const tiles = new Uint32Array(cols * rows);
            for (let t = 0; t < tiles.length; t++) {
              const at = t * tileBytes;
              tiles[t] = bits === 32 ? view.getUint32(at, true) : bits === 16 ? view.getUint16(at, true) : data[at];
            }

            const cel: TilemapCel = { kind: 'tilemap', x, y, cols, rows, tiles, opacity };
            layouts.set(cel, layout);
            layer.cels[frame] = cel;
          } else if ((celType === CEL_RAW || celType === CEL_IMAGE) && layer.kind === 'image') {
            const w = c.u16();
            const h = c.u16();
            if (!w || !h) {
              layer.cels[frame] = null;
              break;
            }

            checkArea(w * h);
            const size = w * h * pixelSize;
            const data = celType === CEL_RAW ? c.take(size) : await inflate(c.rest(), size);
            const pixels = emptyPixels(width, height);
            const transparent = layer.background ? -1 : transparentIndex;
            paint.push((colors) => {
              const read = pixelReader(depth, colors, transparent);
              const toRow = Math.min(h, height - y);
              const toCol = Math.min(w, width - x);
              for (let row = Math.max(0, -y); row < toRow; row++) {
                for (let col = Math.max(0, -x); col < toCol; col++) {
                  pixels[(y + row) * width + x + col] = read(data, row * w + col);
                }
              }
            });
            layer.cels[frame] = { kind: 'image', pixels, opacity };
          }
          break;
        }

        case CHUNK_TILESET: {
          const id = c.u32();
          const tilesetFlags = c.u32();
          const tileCount = c.u32();
          const tileWidth = c.u16();
          const tileHeight = c.u16();
          const baseIndex = c.i16();
          c.skip(14);
          const name = c.text();
          if (!tileWidth || !tileHeight) {
            throw new AsepriteError('damaged');
          }

          const tileset = createTileset(name, tileWidth, tileHeight);
          tileset.baseIndex = baseIndex;
          const shifted = !(tilesetFlags & TILESET_ZERO_EMPTY);
          if (tilesetFlags & TILESET_EXTERNAL) {
            c.skip(8);
          }
          if (tilesetFlags & TILESET_INSIDE) {
            const length = c.u32();
            const area = tileWidth * tileHeight;
            checkArea(area * tileCount);
            const data = await inflate(c.take(length), area * tileCount * pixelSize);
            const tiles = Array.from({ length: tileCount }, () => emptyPixels(tileWidth, tileHeight));
            paint.push((colors) => {
              const read = pixelReader(depth, colors, transparentIndex);
              tiles.forEach((tile, t) => {
                for (let i = 0; i < area; i++) tile[i] = read(data, t * area + i);
              });
            });
            tileset.tiles = shifted || !tiles.length ? [emptyPixels(tileWidth, tileHeight), ...tiles] : tiles;
          }
          if (shifted) {
            tileset.baseIndex = 0;
          }
          tilesets.set(id, { tileset, shifted });
          break;
        }

        case CHUNK_PALETTE: {
          const newSize = c.u32();
          const from = c.u32();
          const to = c.u32();
          c.skip(8);
          if (newSize > 0x10000 || (to >= from && to >= 0x10000)) {
            throw new AsepriteError('damaged');
          }

          if (newSize) {
            palette = palette.slice(0, newSize);
            while (palette.length < newSize) palette.push(BLACK);
          }

          for (let index = from; index <= to; index++) {
            const entryFlags = c.u16();
            setColor(index, rgba(c.u8(), c.u8(), c.u8(), c.u8()));
            if (entryFlags & COLOR_HAS_NAME) {
              c.text();
            }
          }

          paletteRead = true;
          newPaletteRead = true;
          break;
        }

        case CHUNK_OLD_PALETTE:
        case CHUNK_OLD_PALETTE_64: {
          if (newPaletteRead) {
            break;
          }

          const scale = type === CHUNK_OLD_PALETTE_64 ? (value: number) => (value << 2) | (value >> 4) : null;
          const packets = c.u16();
          let index = 0;
          for (let p = 0; p < packets; p++) {
            index += c.u8();
            const colors = c.u8() || 256;
            for (let n = 0; n < colors; n++) {
              const channels = [c.u8(), c.u8(), c.u8()].map((value) => (scale ? scale(value) : value));
              setColor(index++, rgba(channels[0], channels[1], channels[2]));
            }
          }

          paletteRead = true;
          break;
        }

        case CHUNK_TAGS: {
          const tagCount = c.u16();
          c.skip(8);
          tags = Array.from({ length: tagCount }, () => {
            const from = c.u16();
            const to = c.u16();
            const direction = DIRECTIONS[c.u8()] ?? 'forward';
            const repeat = c.u16();
            c.skip(6);
            const color = pixelToHex(rgba(c.u8(), c.u8(), c.u8()));
            c.skip(1);

            return { name: c.text(), from, to, direction, repeat, color };
          });
          break;
        }
      }
    }

    r.at = end;
    for (const step of paint) step(palette);
    if (paletteRead && !spritePalette) {
      spritePalette = palette.slice();
    }
  }

  const ids = [...tilesets.keys()].sort((a, b) => a - b);
  const tilesetIndex = new Map(ids.map((id, index) => [id, index]));
  const readTilesets = ids.flatMap((id) => tilesets.get(id) ?? []);
  const converted = new Map<Cel, Cel>();
  for (const layer of layers) {
    if (layer.kind !== 'tilemap') {
      continue;
    }

    const index = tilesetIndex.get(layer.tileset);
    if (index === undefined) {
      throw new AsepriteError('damaged');
    }

    layer.tileset = index;
    const { tileset, shifted } = readTilesets[index];
    layer.cels = layer.cels.map((cel) => {
      if (cel?.kind !== 'tilemap') {
        return null;
      }

      let done = converted.get(cel);
      if (!done) {
        const layout = layouts.get(cel);
        const tiles = layout ? convertTiles(cel.tiles, layout, shifted) : cel.tiles;
        done = coverCanvas({ ...cel, tiles }, width, height, tileset);
        converted.set(cel, done);
      }

      return done;
    });
  }

  return {
    width,
    height,
    layers,
    frames,
    tags,
    palette: spritePalette ?? [],
    tilesets: readTilesets.map(({ tileset }) => tileset),
    grid:
      gridWidth && gridHeight
        ? { x: gridX, y: gridY, width: gridWidth, height: gridHeight }
        : { x: 0, y: 0, width: 16, height: 16 },
  };
}
