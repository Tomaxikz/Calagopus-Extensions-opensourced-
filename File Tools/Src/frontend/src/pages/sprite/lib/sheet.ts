import type { Rect } from './draw.ts';
import type { Sprite } from './model.ts';

export type SheetLayout = 'horizontal' | 'vertical' | 'grid';

export function buildSheet(
  frames: Uint32Array[],
  width: number,
  height: number,
  layout: SheetLayout,
): { width: number; height: number; pixels: Uint32Array; rects: Rect[] } {
  const count = Math.max(1, frames.length);
  const columns = layout === 'horizontal' ? count : layout === 'vertical' ? 1 : Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const sheetWidth = columns * width;
  const sheetHeight = rows * height;
  const pixels = new Uint32Array(sheetWidth * sheetHeight);
  const rects = frames.map((frame, i) => {
    const x = (i % columns) * width;
    const y = Math.floor(i / columns) * height;
    for (let row = 0; row < height; row++) {
      pixels.set(frame.subarray(row * width, (row + 1) * width), (y + row) * sheetWidth + x);
    }

    return { x, y, width, height };
  });

  return { width: sheetWidth, height: sheetHeight, pixels, rects };
}

export function sheetJson(sprite: Sprite, rects: Rect[], image: string, size: { w: number; h: number }, scale: number) {
  const base = image.replace(/\.[^.]+$/, '');
  return `${JSON.stringify(
    {
      frames: rects.map((rect, i) => ({
        filename: `${base} ${i}`,
        frame: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: rect.width, h: rect.height },
        sourceSize: { w: rect.width, h: rect.height },
        duration: sprite.frames[i]?.duration ?? 100,
      })),
      meta: {
        app: 'dev.tomaxikz.filetools',
        image,
        format: 'RGBA8888',
        size,
        scale: String(scale),
        frameTags: sprite.tags.map((tag) => ({
          name: tag.name,
          from: tag.from,
          to: tag.to,
          direction: tag.direction.replace('-', '_'),
          color: tag.color,
        })),
      },
    },
    null,
    2,
  )}\n`;
}
