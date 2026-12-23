export const SPRITE_BLENDS = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
  'addition',
  'subtract',
  'divide',
] as const;
export type SpriteBlend = (typeof SPRITE_BLENDS)[number];

export interface ImageCel {
  kind: 'image';
  pixels: Uint32Array;
  opacity: number;
}

export const TILE_ID_MASK = 0x1fffffff;
export const TILE_FLIP_X = 0x20000000;
export const TILE_FLIP_Y = 0x40000000;
export const TILE_FLIP_D = 0x80000000;

export interface TilemapCel {
  kind: 'tilemap';
  x: number;
  y: number;
  cols: number;
  rows: number;
  tiles: Uint32Array;
  opacity: number;
}

export type Cel = ImageCel | TilemapCel;

export type LayerKind = 'image' | 'tilemap' | 'group';

export interface SpriteLayer {
  id: string;
  name: string;
  kind: LayerKind;
  level: number;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blend: SpriteBlend;
  background: boolean;
  collapsed: boolean;
  tileset: number;
  cels: (Cel | null)[];
}

export interface Frame {
  duration: number;
}

export type TagDirection = 'forward' | 'reverse' | 'pingpong' | 'pingpong-reverse';

export interface Tag {
  name: string;
  from: number;
  to: number;
  direction: TagDirection;
  repeat: number;
  color: string;
}

export interface Tileset {
  name: string;
  tileWidth: number;
  tileHeight: number;
  baseIndex: number;
  tiles: Uint32Array[];
}

export interface Sprite {
  width: number;
  height: number;
  layers: SpriteLayer[];
  frames: Frame[];
  tags: Tag[];
  palette: number[];
  tilesets: Tileset[];
  grid: { x: number; y: number; width: number; height: number };
}

export const MAX_SPRITE_SIZE = 1024;
export const DEFAULT_DURATION = 100;

export const rgba = (r: number, g: number, b: number, a = 255) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
export const red = (pixel: number) => pixel & 255;
export const green = (pixel: number) => (pixel >>> 8) & 255;
export const blue = (pixel: number) => (pixel >>> 16) & 255;
export const alpha = (pixel: number) => pixel >>> 24;
export const TRANSPARENT = 0;

const hex2 = (value: number) => value.toString(16).padStart(2, '0');

export function pixelToHex(pixel: number) {
  const base = `#${hex2(red(pixel))}${hex2(green(pixel))}${hex2(blue(pixel))}`;
  return alpha(pixel) === 255 ? base : `${base}${hex2(alpha(pixel))}`;
}

export function hexToPixel(hex: string): number | null {
  const match = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex.trim());
  if (!match) {
    return null;
  }

  const value = Number.parseInt(match[1], 16);
  const a = match[2] ? Number.parseInt(match[2], 16) : 255;
  return rgba((value >> 16) & 255, (value >> 8) & 255, value & 255, a);
}

let idCounter = 0;
export const nextLayerId = () => {
  idCounter += 1;
  return `l${idCounter}`;
};

export function emptyPixels(width: number, height: number) {
  return new Uint32Array(width * height);
}

export function createLayer(name: string, frames: number, patch: Partial<Omit<SpriteLayer, 'id'>> = {}): SpriteLayer {
  return {
    id: nextLayerId(),
    name,
    kind: 'image',
    level: 0,
    visible: true,
    locked: false,
    opacity: 1,
    blend: 'normal',
    background: false,
    collapsed: false,
    tileset: 0,
    cels: Array.from({ length: frames }, () => null),
    ...patch,
  };
}

export function createSprite(width: number, height: number, palette: number[], layerName: string): Sprite {
  return {
    width,
    height,
    layers: [createLayer(layerName, 1)],
    frames: [{ duration: DEFAULT_DURATION }],
    tags: [],
    palette,
    tilesets: [],
    grid: { x: 0, y: 0, width: 16, height: 16 },
  };
}

export function spriteFromPixels(
  width: number,
  height: number,
  pixels: Uint32Array,
  palette: number[],
  layerName: string,
) {
  const sprite = createSprite(width, height, palette, layerName);
  sprite.layers[0].cels[0] = { kind: 'image', pixels, opacity: 1 };

  return sprite;
}

export function createTileset(name: string, tileWidth: number, tileHeight: number): Tileset {
  return { name, tileWidth, tileHeight, baseIndex: 1, tiles: [emptyPixels(tileWidth, tileHeight)] };
}

export function emptyTilemap(width: number, height: number, tileset: Tileset): TilemapCel {
  const cols = Math.ceil(width / tileset.tileWidth);
  const rows = Math.ceil(height / tileset.tileHeight);
  return { kind: 'tilemap', x: 0, y: 0, cols, rows, tiles: new Uint32Array(cols * rows), opacity: 1 };
}

export function coverCanvas(cel: TilemapCel, width: number, height: number, tileset: Tileset): TilemapCel {
  const { tileWidth: tw, tileHeight: th } = tileset;
  const x = -(((-cel.x % tw) + tw) % tw);
  const y = -(((-cel.y % th) + th) % th);
  const cols = Math.ceil((width - x) / tw);
  const rows = Math.ceil((height - y) / th);
  if (x === cel.x && y === cel.y && cols === cel.cols && rows === cel.rows) {
    return cel;
  }

  const tiles = new Uint32Array(cols * rows);
  const shiftX = (cel.x - x) / tw;
  const shiftY = (cel.y - y) / th;
  for (let row = 0; row < cel.rows; row++) {
    for (let col = 0; col < cel.cols; col++) {
      const toCol = col + shiftX;
      const toRow = row + shiftY;
      if (toCol < 0 || toRow < 0 || toCol >= cols || toRow >= rows) {
        continue;
      }

      tiles[toRow * cols + toCol] = cel.tiles[row * cel.cols + col];
    }
  }

  return { ...cel, x, y, cols, rows, tiles };
}

export function tilePixel(tileset: Tileset, tile: number, tx: number, ty: number): number {
  const id = tile & TILE_ID_MASK;
  const source = tileset.tiles[id];
  if (!id || !source) {
    return TRANSPARENT;
  }

  let x = tx;
  let y = ty;
  const w = tileset.tileWidth;
  const h = tileset.tileHeight;
  if (tile & TILE_FLIP_D) {
    [x, y] = [y, x];
  }
  if (tile & TILE_FLIP_X) {
    x = w - 1 - x;
  }
  if (tile & TILE_FLIP_Y) {
    y = h - 1 - y;
  }
  if (x < 0 || y < 0 || x >= w || y >= h) {
    return TRANSPARENT;
  }

  return source[y * w + x];
}

export function renderTilemap(cel: TilemapCel, tileset: Tileset | undefined, width: number, height: number) {
  const out = emptyPixels(width, height);
  if (!tileset) {
    return out;
  }

  const { tileWidth: tw, tileHeight: th } = tileset;
  for (let row = 0; row < cel.rows; row++) {
    for (let col = 0; col < cel.cols; col++) {
      const tile = cel.tiles[row * cel.cols + col];
      if (!(tile & TILE_ID_MASK)) {
        continue;
      }

      const left = cel.x + col * tw;
      const top = cel.y + row * th;
      for (let ty = 0; ty < th; ty++) {
        const y = top + ty;
        if (y < 0 || y >= height) {
          continue;
        }

        for (let tx = 0; tx < tw; tx++) {
          const x = left + tx;
          if (x < 0 || x >= width) {
            continue;
          }

          const pixel = tilePixel(tileset, tile, tx, ty);
          if (pixel >>> 24) {
            out[y * width + x] = pixel;
          }
        }
      }
    }
  }

  return out;
}

export function celPixels(sprite: Sprite, layer: SpriteLayer, cel: Cel): Uint32Array {
  return cel.kind === 'image'
    ? cel.pixels
    : renderTilemap(cel, sprite.tilesets[layer.tileset], sprite.width, sprite.height);
}

const separable: Partial<Record<SpriteBlend, (b: number, s: number) => number>> = {
  multiply: (b, s) => b * s,
  screen: (b, s) => b + s - b * s,
  overlay: (b, s) => (b <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),
  darken: (b, s) => Math.min(b, s),
  lighten: (b, s) => Math.max(b, s),
  'color-dodge': (b, s) => (b === 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s))),
  'color-burn': (b, s) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s)),
  'hard-light': (b, s) => (s <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),

  'soft-light': (b, s) => {
    if (s <= 0.5) {
      return b - (1 - 2 * s) * b * (1 - b);
    }

    const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
    return b + (2 * s - 1) * (d - b);
  },

  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
  addition: (b, s) => Math.min(1, b + s),
  subtract: (b, s) => Math.max(0, b - s),
  divide: (b, s) => (b === 0 ? 0 : s === 0 ? 1 : Math.min(1, b / s)),
};

const lum = (c: number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const clipColor = (c: number[]) => {
  const l = lum(c);
  const n = Math.min(c[0], c[1], c[2]);
  const x = Math.max(c[0], c[1], c[2]);
  return c.map((v) => {
    let out = v;
    if (n < 0) {
      out = l + ((out - l) * l) / (l - n);
    }
    if (x > 1) {
      out = l + ((out - l) * (1 - l)) / (x - l);
    }

    return out;
  });
};

const setLum = (c: number[], l: number) => {
  const d = l - lum(c);
  return clipColor(c.map((v) => v + d));
};
const sat = (c: number[]) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
const setSat = (c: number[], s: number) => {
  const max = Math.max(c[0], c[1], c[2]);
  const min = Math.min(c[0], c[1], c[2]);
  return c.map((v) => (max === min ? 0 : ((v - min) * s) / (max - min)));
};

const nonSeparable: Partial<Record<SpriteBlend, (b: number[], s: number[]) => number[]>> = {
  hue: (b, s) => setLum(setSat(s, sat(b)), lum(b)),
  saturation: (b, s) => setLum(setSat(b, sat(s)), lum(b)),
  color: (b, s) => setLum(s, lum(b)),
  luminosity: (b, s) => setLum(b, lum(s)),
};

export function blendPixel(backdrop: number, source: number, opacity: number, blend: SpriteBlend): number {
  const sa = (alpha(source) / 255) * opacity;
  if (sa <= 0) {
    return backdrop;
  }

  const ba = alpha(backdrop) / 255;
  let sr = red(source) / 255;
  let sg = green(source) / 255;
  let sb = blue(source) / 255;
  const br = red(backdrop) / 255;
  const bg = green(backdrop) / 255;
  const bb = blue(backdrop) / 255;
  if (blend !== 'normal' && ba > 0) {
    let mixed: number[] | null = null;
    const one = separable[blend];
    if (one) {
      mixed = [one(br, sr), one(bg, sg), one(bb, sb)];
    }
    const many = nonSeparable[blend];
    if (many) {
      mixed = many([br, bg, bb], [sr, sg, sb]);
    }
    if (mixed) {
      sr = (1 - ba) * sr + ba * mixed[0];
      sg = (1 - ba) * sg + ba * mixed[1];
      sb = (1 - ba) * sb + ba * mixed[2];
    }
  }

  const oa = sa + ba * (1 - sa);
  const mix = (s: number, b: number) => Math.round(((s * sa + b * ba * (1 - sa)) / oa) * 255);
  return rgba(mix(sr, br), mix(sg, bg), mix(sb, bb), Math.round(oa * 255));
}

export function blendInto(target: Uint32Array, source: Uint32Array, opacity: number, blend: SpriteBlend) {
  if (opacity <= 0) {
    return;
  }

  const fast = blend === 'normal' && opacity >= 1;
  for (let i = 0; i < target.length; i++) {
    const pixel = source[i];
    const a = pixel >>> 24;
    if (!a) {
      continue;
    }

    if (fast && a === 255) {
      target[i] = pixel;
    } else {
      target[i] = blendPixel(target[i], pixel, opacity, blend);
    }
  }
}

export function layerShown(sprite: Sprite, index: number) {
  let level = sprite.layers[index].level;
  if (!sprite.layers[index].visible) {
    return false;
  }

  for (let i = index - 1; i >= 0 && level > 0; i--) {
    const layer = sprite.layers[i];
    if (layer.kind === 'group' && layer.level < level) {
      if (!layer.visible) {
        return false;
      }

      level = layer.level;
    }
  }

  return true;
}

export function layerOpacity(sprite: Sprite, index: number) {
  let level = sprite.layers[index].level;
  let opacity = sprite.layers[index].opacity;
  for (let i = index - 1; i >= 0 && level > 0; i--) {
    const layer = sprite.layers[i];
    if (layer.kind === 'group' && layer.level < level) {
      opacity *= layer.opacity;
      level = layer.level;
    }
  }

  return opacity;
}

export interface CompositeOptions {
  override?: { layer: number; pixels: Uint32Array };
  skip?: (index: number) => boolean;
}

export function compositeFrame(sprite: Sprite, frame: number, options: CompositeOptions = {}): Uint32Array {
  const out = emptyPixels(sprite.width, sprite.height);
  sprite.layers.forEach((layer, index) => {
    if (layer.kind === 'group' || options.skip?.(index) || !layerShown(sprite, index)) {
      return;
    }

    const cel = layer.cels[frame];
    const pixels =
      options.override?.layer === index ? options.override.pixels : cel ? celPixels(sprite, layer, cel) : null;
    if (!pixels) {
      return;
    }

    blendInto(out, pixels, layerOpacity(sprite, index) * (cel?.opacity ?? 1), layer.blend);
  });

  return out;
}

export function playOrder(sprite: Sprite, tag: Tag | null): number[] {
  const from = tag ? Math.max(0, tag.from) : 0;
  const to = tag ? Math.min(sprite.frames.length - 1, tag.to) : sprite.frames.length - 1;
  const forward = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  switch (tag?.direction ?? 'forward') {
    case 'reverse':
      return forward.reverse();
    case 'pingpong':
      return [...forward, ...forward.slice(1, -1).reverse()];
    case 'pingpong-reverse': {
      const back = forward.slice().reverse();
      return [...back, ...back.slice(1, -1).reverse()];
    }
    default:
      return forward;
  }
}

export function* spriteResources(sprite: Sprite): Iterable<readonly [object, number]> {
  for (const layer of sprite.layers) {
    for (const cel of layer.cels) {
      if (!cel) {
        continue;
      }

      const data = cel.kind === 'image' ? cel.pixels : cel.tiles;
      yield [data, data.byteLength] as const;
    }
  }

  for (const tileset of sprite.tilesets) for (const tile of tileset.tiles) yield [tile, tile.byteLength] as const;
}

export function usedColors(sprite: Sprite, limit = 256): number[] {
  const counts = new Map<number, number>();
  for (let frame = 0; frame < sprite.frames.length; frame++) {
    const pixels = compositeFrame(sprite, frame);
    for (const pixel of pixels)
      if (pixel >>> 24) {
        counts.set(pixel, (counts.get(pixel) ?? 0) + 1);
      }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([pixel]) => pixel);
}
