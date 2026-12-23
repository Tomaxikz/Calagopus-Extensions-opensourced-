import {
  accentTone,
  backgroundTones,
  barTones,
  cssRgb,
  extractSwatches,
  type Rgb,
  type Swatch,
} from './coverPalette.ts';
import type { WaveformPalette } from './visualizer.ts';

export const ARTWORK_SAMPLE_SIZE = 64;
const BACKDROP_WIDTH = 64;
const BACKDROP_HEIGHT = 40;

const SPOTS = [
  [0.12, 0.18],
  [0.88, 0.85],
  [0.9, 0.12],
  [0.1, 0.9],
  [0.5, 0.5],
] as const;

export interface ArtworkSample {
  swatches: Swatch[];
  palette: WaveformPalette | null;
  backdrop: string | null;
}

const rgba = ([r, g, b]: Rgb, alpha: number) => `rgba(${r}, ${g}, ${b}, ${alpha})`;

const mix = (color: Rgb, target: Rgb, amount: number): Rgb =>
  color.map((channel, i) => Math.round(channel + (target[i] - channel) * amount)) as Rgb;

export const paletteFromSwatches = (swatches: Swatch[]): WaveformPalette | null => {
  const accent = accentTone(swatches);
  if (!accent) {
    return null;
  }

  return {
    dark: cssRgb(mix(accent, [0, 0, 0], 0.42)),
    default: cssRgb(accent),
    light: cssRgb(mix(accent, [255, 255, 255], 0.34)),
    stops: barTones(swatches).map(cssRgb),
  };
};

const renderBackdrop = (swatches: Swatch[]): string | null => {
  if (!swatches.length) {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = BACKDROP_WIDTH;
  canvas.height = BACKDROP_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  const tones = backgroundTones(swatches);
  ctx.fillStyle = cssRgb(tones[0]);
  ctx.fillRect(0, 0, BACKDROP_WIDTH, BACKDROP_HEIGHT);
  const size = Math.max(BACKDROP_WIDTH, BACKDROP_HEIGHT);
  swatches.slice(1, SPOTS.length + 1).forEach((swatch, index) => {
    const [fx, fy] = SPOTS[index];
    const x = fx * BACKDROP_WIDTH;
    const y = fy * BACKDROP_HEIGHT;
    const radius = size * (0.3 + Math.sqrt(swatch.share) * 0.9);
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, rgba(tones[index + 1], 0.95));
    glow.addColorStop(1, rgba(tones[index + 1], 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, BACKDROP_WIDTH, BACKDROP_HEIGHT);
  });

  return canvas.toDataURL('image/png');
};

export const sampleArtwork = (url: string): Promise<ArtworkSample | null> =>
  new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = ARTWORK_SAMPLE_SIZE;
    canvas.height = ARTWORK_SAMPLE_SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      resolve(null);
      return;
    }

    const image = new Image();
    image.onload = () => {
      try {
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, ARTWORK_SAMPLE_SIZE, ARTWORK_SAMPLE_SIZE);
        const swatches = extractSwatches(context.getImageData(0, 0, ARTWORK_SAMPLE_SIZE, ARTWORK_SAMPLE_SIZE).data);
        resolve({ swatches, palette: paletteFromSwatches(swatches), backdrop: renderBackdrop(swatches) });
      } catch {
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
