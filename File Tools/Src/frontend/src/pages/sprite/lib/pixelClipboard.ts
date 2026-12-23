import type { Rect } from './draw.ts';

export const PIXELS_TYPE = 'application/x-dev-tomaxikz-filetools-pixels';

interface Clip {
  token: string;
  pixels: Uint32Array;
  bounds: Rect;
  onSystem: boolean;
}

let clip: Clip | null = null;

export function copyPixels(pixels: Uint32Array, width: number, bounds: Rect, onSystem: boolean): string {
  const area = new Uint32Array(bounds.width * bounds.height);
  for (let y = 0; y < bounds.height; y++) {
    const from = (bounds.y + y) * width + bounds.x;
    area.set(pixels.subarray(from, from + bounds.width), y * bounds.width);
  }

  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  clip = { token, pixels: area, bounds, onSystem };

  return token;
}

export const hasPixelClip = () => !!clip;

export const pixelClipOnlyHere = () => !!clip && !clip.onSystem;

export function pastePixels(token: string | null, width: number, height: number): Uint32Array | null {
  if (!clip || (token !== null && clip.token !== token)) {
    return null;
  }

  const { bounds, pixels } = clip;
  const fits = bounds.x + bounds.width <= width && bounds.y + bounds.height <= height;
  const left = fits ? bounds.x : 0;
  const top = fits ? bounds.y : 0;
  const out = new Uint32Array(width * height);
  for (let y = 0; y < bounds.height && top + y < height; y++) {
    const count = Math.min(bounds.width, width - left);
    out.set(pixels.subarray(y * bounds.width, y * bounds.width + count), (top + y) * width + left);
  }

  return out;
}
