import { compositeFrame, createLayer, DEFAULT_DURATION, type ImageCel, type Sprite } from './model.ts';

export const TICK_MS = 50;

type FrameEntry = number | { index?: unknown; time?: unknown };

interface Animation {
  frametime?: unknown;
  width?: unknown;
  height?: unknown;
  frames?: unknown;
  [key: string]: unknown;
}

const positive = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : null;

export function parseMcmeta(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const animationOf = (meta: Record<string, unknown> | null): Animation | null => {
  const value = meta?.animation;
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Animation) : null;
};

export function frameSize(animation: Animation, width: number, height: number): [number, number] {
  const w = positive(animation.width);
  const h = positive(animation.height);
  if (w && h) {
    return [w, h];
  }
  if (w) {
    return [w, height];
  }
  if (h) {
    return [width, h];
  }

  const side = Math.min(width, height);
  return [side, side];
}

export function stripToSprite(
  pixels: Uint32Array,
  width: number,
  height: number,
  meta: Record<string, unknown> | null,
  palette: number[],
  layerName: string,
): Sprite | null {
  const animation = animationOf(meta);
  if (!animation) {
    return null;
  }

  const [fw, fh] = frameSize(animation, width, height);
  if (fw > width || fh > height || width % fw || height % fh) {
    return null;
  }

  const across = width / fw;
  const count = across * (height / fh);
  const frametime = positive(animation.frametime) ?? 1;

  const cels = new Map<number, ImageCel>();
  const celOf = (index: number) => {
    let cel = cels.get(index);
    if (!cel) {
      const out = new Uint32Array(fw * fh);
      const left = (index % across) * fw;
      const top = Math.floor(index / across) * fh;
      for (let y = 0; y < fh; y++)
        out.set(pixels.subarray((top + y) * width + left, (top + y) * width + left + fw), y * fw);
      cel = { kind: 'image', pixels: out, opacity: 1 };
      cels.set(index, cel);
    }

    return cel;
  };

  const order: { index: number; time: number }[] = [];
  if (Array.isArray(animation.frames)) {
    for (const entry of animation.frames as FrameEntry[]) {
      const index = typeof entry === 'number' ? entry : (positive(entry?.index) ?? (entry?.index === 0 ? 0 : null));
      const time = typeof entry === 'object' ? positive(entry?.time) : null;
      if (index === null || index < 0 || index >= count) {
        continue;
      }

      order.push({ index, time: time ?? frametime });
    }
  }
  if (!order.length) {
    for (let index = 0; index < count; index++) order.push({ index, time: frametime });
  }

  const layer = createLayer(layerName, order.length, { cels: order.map(({ index }) => celOf(index)) });
  return {
    width: fw,
    height: fh,
    layers: [layer],
    frames: order.map(({ time }) => ({ duration: time * TICK_MS })),
    tags: [],
    palette,
    tilesets: [],
    grid: { x: 0, y: 0, width: Math.min(16, fw), height: Math.min(16, fh) },
  };
}

const sameImage = (a: Uint32Array, b: Uint32Array) => a.length === b.length && a.every((pixel, i) => pixel === b[i]);

export function spriteToStrip(
  sprite: Sprite,
  meta: Record<string, unknown> | null,
): { width: number; height: number; pixels: Uint32Array; mcmeta: string } {
  const unique: Uint32Array[] = [];
  const indexes = sprite.frames.map((_, frame) => {
    const image = compositeFrame(sprite, frame);
    let index = unique.findIndex((item) => sameImage(item, image));
    if (index < 0) {
      unique.push(image);
      index = unique.length - 1;
    }

    return index;
  });

  const { width, height } = sprite;
  const pixels = new Uint32Array(width * height * unique.length);
  unique.forEach((image, i) => pixels.set(image, i * width * height));

  const ticks = sprite.frames.map((frame) => Math.max(1, Math.round((frame.duration || DEFAULT_DURATION) / TICK_MS)));
  const counts = new Map<number, number>();
  for (const tick of ticks) counts.set(tick, (counts.get(tick) ?? 0) + 1);
  const frametime = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];

  const animation: Animation = { ...animationOf(meta) };
  delete animation.frames;
  delete animation.width;
  delete animation.height;
  if (width !== height) {
    animation.height = height;
  }
  if (frametime === 1) {
    delete animation.frametime;
  } else {
    animation.frametime = frametime;
  }
  const plain = indexes.every((index, i) => index === i) && ticks.every((tick) => tick === frametime);
  if (!plain) {
    animation.frames = indexes.map((index, i) => (ticks[i] === frametime ? index : { index, time: ticks[i] }));
  }

  const out = { ...meta, animation };
  return { width, height: height * unique.length, pixels, mcmeta: `${JSON.stringify(out, null, 2)}\n` };
}
