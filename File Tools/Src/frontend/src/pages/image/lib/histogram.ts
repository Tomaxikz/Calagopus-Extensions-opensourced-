import { ADJUSTMENT_DEFAULTS, type Adjustments } from './editorState.ts';
import { context2d, createCanvas } from './raster.ts';

export interface Histogram {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  l: Uint32Array;
  count: number;
  max: number;
}

export function computeHistogram(data: Uint8ClampedArray): Histogram {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const l = new Uint32Array(256);
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 8) {
      continue;
    }

    r[data[i]]++;
    g[data[i + 1]]++;
    b[data[i + 2]]++;
    l[Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])]++;
    count++;
  }

  let max = 1;
  for (let i = 1; i < 255; i++) max = Math.max(max, r[i], g[i], b[i], l[i]);

  return { r, g, b, l, count, max };
}

let scratch: HTMLCanvasElement | null = null;

export function sampleHistogram(
  source: CanvasImageSource & { width: number; height: number },
  side = 256,
): Histogram | null {
  if (source.width === 0 || source.height === 0) {
    return null;
  }

  const factor = Math.min(1, side / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * factor));
  const height = Math.max(1, Math.round(source.height * factor));
  if (!scratch) {
    scratch = createCanvas(width, height);
  }
  scratch.width = width;
  scratch.height = height;
  const ctx = scratch.getContext('2d', { willReadFrequently: true }) ?? context2d(scratch);
  ctx.globalCompositeOperation = 'copy';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'low';
  ctx.drawImage(source, 0, 0, width, height);
  ctx.globalCompositeOperation = 'source-over';

  return computeHistogram(ctx.getImageData(0, 0, width, height).data);
}

export function percentile(bins: Uint32Array, fraction: number): number {
  let total = 0;
  for (let i = 0; i < bins.length; i++) total += bins[i];
  if (total === 0) {
    return 0;
  }

  const target = total * fraction;
  let sum = 0;
  for (let i = 0; i < bins.length; i++) {
    sum += bins[i];
    if (sum >= target) {
      return i;
    }
  }

  return bins.length - 1;
}

export function autoEnhance(histogram: Histogram, current: Adjustments): Partial<Adjustments> {
  if (histogram.count === 0) {
    return {};
  }

  const low = percentile(histogram.l, 0.005);
  const high = percentile(histogram.l, 0.995);
  const black = Math.min(254, low);
  const white = Math.max(black + 1, high);
  const patch: Partial<Adjustments> = {
    levelsBlack: ADJUSTMENT_DEFAULTS.levelsBlack,
    levelsWhite: ADJUSTMENT_DEFAULTS.levelsWhite,
    gamma: ADJUSTMENT_DEFAULTS.gamma,
    vibrance: Math.max(current.vibrance, 15),
  };
  if (white - black >= 8) {
    patch.levelsBlack = black;
    patch.levelsWhite = white;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * histogram.l[i];
    const mean = Math.min(1, Math.max(0, (sum / histogram.count - black) / (white - black)));
    if (mean > 0.05 && mean < 0.95) {
      const target = Math.log(0.5) / Math.log(mean);
      const gamma = Math.min(1.5, Math.max(0.75, 1 + (target - 1) * 0.5));
      patch.gamma = Math.round(gamma * 100);
    }
  }

  return patch;
}

export interface HistogramStore {
  get: () => Histogram | null;
  set: (value: Histogram | null) => void;
  subscribe: (listener: () => void) => () => void;
  active: () => boolean;
  refresh: (() => void) | null;
}

export function createHistogramStore(): HistogramStore {
  let value: Histogram | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,

    set: (next) => {
      value = next;
      for (const listener of listeners) listener();
    },

    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    active: () => listeners.size > 0,
    refresh: null,
  };
}
