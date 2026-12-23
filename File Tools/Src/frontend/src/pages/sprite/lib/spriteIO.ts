import { readAseprite, writeAseprite } from './aseprite.ts';
import { scalePixels } from './draw.ts';
import { decodeGif, encodeGif } from './gif.ts';
import {
  compositeFrame,
  createLayer,
  createSprite,
  hexToPixel,
  MAX_SPRITE_SIZE,
  type Sprite,
  spriteFromPixels,
  usedColors,
} from './model.ts';
import { decodePng, encodePng } from './png.ts';
import { buildSheet, type SheetLayout, sheetJson } from './sheet.ts';
import { parseMcmeta, spriteToStrip, stripToSprite } from './texture.ts';

export const DEFAULT_PALETTE = [
  '#000000',
  '#222034',
  '#45283c',
  '#663931',
  '#8f563b',
  '#df7126',
  '#d9a066',
  '#eec39a',
  '#fbf236',
  '#99e550',
  '#6abe30',
  '#37946e',
  '#4b692f',
  '#524b24',
  '#323c39',
  '#3f3f74',
  '#306082',
  '#5b6ee1',
  '#639bff',
  '#5fcde4',
  '#cbdbfc',
  '#ffffff',
  '#9badb7',
  '#847e87',
  '#696a6a',
  '#595652',
  '#76428a',
  '#ac3232',
  '#d95763',
  '#d77bba',
  '#8f974a',
  '#8a6f30',
].map((hex) => hexToPixel(hex) as number);

export const SPRITE_EXTENSIONS = new Set(['aseprite', 'ase']);

export type SpriteFormat = 'aseprite' | 'png' | 'gif' | 'sheet' | 'texture';

export const SPRITE_FORMATS: { value: SpriteFormat; extension: string }[] = [
  { value: 'aseprite', extension: 'aseprite' },
  { value: 'png', extension: 'png' },
  { value: 'gif', extension: 'gif' },
  { value: 'sheet', extension: 'png' },
  { value: 'texture', extension: 'png' },
];

export class SpriteLoadError extends Error {
  constructor(
    public problem: 'too-large' | 'unreadable',
    public size: [number, number] | null = null,
  ) {
    super(problem);
  }
}

export interface LoadedSprite {
  sprite: Sprite;
  mcmeta: Record<string, unknown> | null;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

export async function decodeImage(blob: Blob): Promise<{ width: number; height: number; pixels: Uint32Array }> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (PNG_SIGNATURE.every((value, i) => bytes[i] === value)) {
    try {
      return await decodePng(bytes);
    } catch {
      void 0;
    }
  }

  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });

  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('canvas');
    }

    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: bitmap.width, height: bitmap.height, pixels: new Uint32Array(data.data.buffer) };
  } finally {
    bitmap.close();
  }
}

export function blankSprite(width: number, height: number, layerName: string) {
  const sprite = createSprite(width, height, DEFAULT_PALETTE, layerName);
  if (width % 16 || height % 16) {
    sprite.grid = { x: 0, y: 0, width: 8, height: 8 };
  }

  return sprite;
}

export function paletteFor(sprite: Sprite) {
  const colors = usedColors(sprite, 257);
  return colors.length && colors.length <= 256 ? colors : DEFAULT_PALETTE;
}

const checkSize = (width: number, height: number) => {
  if (width > MAX_SPRITE_SIZE || height > MAX_SPRITE_SIZE) {
    throw new SpriteLoadError('too-large', [width, height]);
  }
};

export async function loadSprite(
  content: Blob,
  extension: string,
  layerName: string,
  readMcmeta: () => Promise<string | null>,
): Promise<LoadedSprite | null> {
  if (content.size === 0) {
    return null;
  }
  if (SPRITE_EXTENSIONS.has(extension)) {
    const sprite = await readAseprite(new Uint8Array(await content.arrayBuffer()));
    if (!sprite.palette.length) {
      sprite.palette = DEFAULT_PALETTE;
    }

    return { sprite, mcmeta: null };
  }
  if (extension === 'gif') {
    const bytes = new Uint8Array(await content.arrayBuffer());
    if (bytes.length >= 10) {
      const header = new DataView(bytes.buffer, bytes.byteOffset, 10);
      checkSize(header.getUint16(6, true), header.getUint16(8, true));
    }

    const gif = decodeGif(bytes);
    checkSize(gif.width, gif.height);
    const sprite = spriteFromPixels(gif.width, gif.height, gif.frames[0].pixels, [], layerName);
    const layer = createLayer(layerName, gif.frames.length);
    gif.frames.forEach((frame, i) => {
      const previous = layer.cels[i - 1];
      const same = previous?.kind === 'image' && previous.pixels.every((pixel, p) => pixel === frame.pixels[p]);
      layer.cels[i] = same ? previous : { kind: 'image', pixels: frame.pixels, opacity: 1 };
    });
    sprite.layers = [layer];
    sprite.frames = gif.frames.map((frame) => ({ duration: frame.duration }));
    sprite.palette = paletteFor(sprite);

    return { sprite, mcmeta: null };
  }

  const image = await decodeImage(content);
  if (extension === 'png') {
    const text = await readMcmeta().catch(() => null);
    const meta = text ? parseMcmeta(text) : null;
    const strip = meta ? stripToSprite(image.pixels, image.width, image.height, meta, [], layerName) : null;
    if (strip && meta) {
      checkSize(strip.width, strip.height);
      strip.palette = paletteFor(strip);

      return { sprite: strip, mcmeta: meta };
    }
  }

  checkSize(image.width, image.height);
  const sprite = spriteFromPixels(image.width, image.height, image.pixels, [], layerName);
  sprite.palette = paletteFor(sprite);
  if (image.width % 16 || image.height % 16) {
    sprite.grid = { x: 0, y: 0, width: 8, height: 8 };
  }

  return { sprite, mcmeta: null };
}

export interface EncodeOptions {
  frame: number;
  scale: number;
  layout: SheetLayout;
  json: boolean;
  name: string;
  mcmeta: Record<string, unknown> | null;
}

export interface Encoded {
  blob: Blob;
  companion: { suffix: string; text: string } | null;
}

const scaled = (pixels: Uint32Array, width: number, height: number, scale: number) =>
  scale === 1 ? pixels : scalePixels(pixels, width, height, width * scale, height * scale);

export async function encodeSprite(sprite: Sprite, format: SpriteFormat, options: EncodeOptions): Promise<Encoded> {
  const scale = Math.max(1, Math.round(options.scale));
  const { width, height } = sprite;
  const frames = () => sprite.frames.map((_, i) => scaled(compositeFrame(sprite, i), width, height, scale));

  switch (format) {
    case 'aseprite':
      return { blob: new Blob([await writeAseprite(sprite)], { type: 'application/octet-stream' }), companion: null };
    case 'gif': {
      const pictures = frames().map((pixels, i) => ({ pixels, duration: sprite.frames[i].duration }));
      return {
        blob: new Blob([encodeGif(width * scale, height * scale, pictures, 0)], { type: 'image/gif' }),
        companion: null,
      };
    }
    case 'sheet': {
      const sheet = buildSheet(frames(), width * scale, height * scale, options.layout);
      const png = await encodePng(sheet.width, sheet.height, sheet.pixels);
      const json = options.json
        ? {
            suffix: '.json',
            text: sheetJson(sprite, sheet.rects, options.name, { w: sheet.width, h: sheet.height }, scale),
          }
        : null;

      return { blob: new Blob([png], { type: 'image/png' }), companion: json };
    }
    case 'texture': {
      const strip = spriteToStrip(sprite, options.mcmeta);
      const png = await encodePng(strip.width, strip.height, strip.pixels);
      return { blob: new Blob([png], { type: 'image/png' }), companion: { suffix: '.mcmeta', text: strip.mcmeta } };
    }
    default: {
      const frame = Math.min(Math.max(0, options.frame), sprite.frames.length - 1);
      const pixels = scaled(compositeFrame(sprite, frame), width, height, scale);
      return {
        blob: new Blob([await encodePng(width * scale, height * scale, pixels)], { type: 'image/png' }),
        companion: null,
      };
    }
  }
}

export function saveFormatFor(extension: string, hasMcmeta: boolean): SpriteFormat | null {
  if (SPRITE_EXTENSIONS.has(extension)) {
    return 'aseprite';
  }
  if (extension === 'gif') {
    return 'gif';
  }
  if (extension === 'png') {
    return hasMcmeta ? 'texture' : 'png';
  }

  return null;
}
