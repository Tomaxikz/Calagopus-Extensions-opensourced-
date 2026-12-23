import type { Rect } from './editorState.ts';

export function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));

  return canvas;
}

export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas is not available');
  }

  return ctx;
}

export function cloneCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = createCanvas(source.width, source.height);
  context2d(canvas).drawImage(source, 0, 0);

  return canvas;
}

export function bitmapToCanvas(bitmap: ImageBitmap): HTMLCanvasElement {
  try {
    const canvas = createCanvas(bitmap.width, bitmap.height);
    context2d(canvas).drawImage(bitmap, 0, 0);

    return canvas;
  } finally {
    bitmap.close();
  }
}

export async function decodeImageBitmap(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return createImageBitmap(blob);
  }
}

export function rotate90(source: HTMLCanvasElement, direction: 1 | -1): HTMLCanvasElement {
  const canvas = createCanvas(source.height, source.width);
  const ctx = context2d(canvas);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((direction * Math.PI) / 2);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);

  return canvas;
}

export function flipCanvas(source: HTMLCanvasElement, axis: 'horizontal' | 'vertical'): HTMLCanvasElement {
  const canvas = createCanvas(source.width, source.height);
  const ctx = context2d(canvas);
  if (axis === 'horizontal') {
    ctx.translate(source.width, 0);
    ctx.scale(-1, 1);
  } else {
    ctx.translate(0, source.height);
    ctx.scale(1, -1);
  }

  ctx.drawImage(source, 0, 0);

  return canvas;
}

export function straightenCanvas(source: HTMLCanvasElement, degrees: number, expand: boolean): HTMLCanvasElement {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const width = expand ? Math.ceil(source.width * cos + source.height * sin) : source.width;
  const height = expand ? Math.ceil(source.width * sin + source.height * cos) : source.height;
  const canvas = createCanvas(width, height);
  const ctx = context2d(canvas);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);

  return canvas;
}

export function cropCanvas(source: HTMLCanvasElement, rect: Rect): HTMLCanvasElement {
  const canvas = createCanvas(rect.width, rect.height);
  context2d(canvas).drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);

  return canvas;
}

export function resizeCanvas(source: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  const targetWidth = Math.max(1, Math.round(width));
  const targetHeight = Math.max(1, Math.round(height));
  let current = source;
  while (Math.floor(current.width / 2) >= targetWidth && Math.floor(current.height / 2) >= targetHeight) {
    const half = createCanvas(Math.floor(current.width / 2), Math.floor(current.height / 2));
    const ctx = context2d(half);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(current, 0, 0, half.width, half.height);
    current = half;
  }

  const out = createCanvas(targetWidth, targetHeight);
  const ctx = context2d(out);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(current, 0, 0, targetWidth, targetHeight);

  return out;
}

export function extendCanvas(
  source: HTMLCanvasElement,
  width: number,
  height: number,
  offsetX: number,
  offsetY: number,
  fill: string | null,
): HTMLCanvasElement {
  const canvas = createCanvas(width, height);
  const ctx = context2d(canvas);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  ctx.drawImage(source, offsetX, offsetY);

  return canvas;
}

export function thumbnailCanvas(source: HTMLCanvasElement, side: number): HTMLCanvasElement {
  const factor = Math.min(1, side / Math.max(source.width, source.height));
  return resizeCanvas(
    source,
    Math.max(1, Math.round(source.width * factor)),
    Math.max(1, Math.round(source.height * factor)),
  );
}

let checkerUrl: string | null = null;

export function checkerPattern(): string {
  if (checkerUrl) {
    return checkerUrl;
  }

  const canvas = createCanvas(16, 16);
  const ctx = context2d(canvas);
  ctx.fillStyle = '#c4c4c4';
  ctx.fillRect(0, 0, 16, 16);
  ctx.fillStyle = '#a6a6a6';
  ctx.fillRect(0, 0, 8, 8);
  ctx.fillRect(8, 8, 8, 8);
  checkerUrl = canvas.toDataURL();

  return checkerUrl;
}
