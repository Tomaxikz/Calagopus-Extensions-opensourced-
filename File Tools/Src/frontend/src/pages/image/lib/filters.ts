export interface PixelData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

const luma = (r: number, g: number, b: number) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

export function applyExposure(image: PixelData, stops: number): void {
  if (!stops) {
    return;
  }

  const factor = 2 ** stops;
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i] * factor;
    d[i + 1] = d[i + 1] * factor;
    d[i + 2] = d[i + 2] * factor;
  }
}

export function applyTemperature(image: PixelData, amount: number): void {
  if (!amount) {
    return;
  }

  const shift = amount * 0.5;
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i] + shift;
    d[i + 2] = d[i + 2] - shift;
  }
}

export function applyTint(image: PixelData, amount: number): void {
  if (!amount) {
    return;
  }

  const green = amount * 0.5;
  const side = amount * 0.25;
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i] + side;
    d[i + 1] = d[i + 1] - green;
    d[i + 2] = d[i + 2] + side;
  }
}

export function applyVibrance(image: PixelData, amount: number): void {
  if (!amount) {
    return;
  }

  const strength = amount / 100;
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const saturation = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    const factor = 1 + strength * (1 - saturation);
    const mean = (r + g + b) / 3;
    d[i] = mean + (r - mean) * factor;
    d[i + 1] = mean + (g - mean) * factor;
    d[i + 2] = mean + (b - mean) * factor;
  }
}

export function applyHighlightsShadows(image: PixelData, highlights: number, shadows: number): void {
  if (!highlights && !shadows) {
    return;
  }

  const h = (highlights / 100) * 70;
  const s = (shadows / 100) * 70;
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = luma(d[i], d[i + 1], d[i + 2]);
    const add = s * (1 - l) * (1 - l) + h * l * l;
    d[i] = d[i] + add;
    d[i + 1] = d[i + 1] + add;
    d[i + 2] = d[i + 2] + add;
  }
}

export function applyVignette(image: PixelData, amount: number): void {
  if (!amount) {
    return;
  }

  const { width, height } = image;
  const strength = Math.min(100, Math.max(0, amount)) / 100;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const radius = Math.hypot(cx, cy) || 1;
  const d = image.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const distance = Math.hypot(x - cx, y - cy) / radius;
      const t = Math.max(0, (distance - 0.3) / 0.7);
      const factor = 1 - strength * t * t;
      const i = (y * width + x) * 4;
      d[i] = d[i] * factor;
      d[i + 1] = d[i + 1] * factor;
      d[i + 2] = d[i + 2] * factor;
    }
  }
}

export function applySharpen(image: PixelData, amount: number): void {
  if (!amount) {
    return;
  }

  const { width, height } = image;
  const k = Math.min(100, Math.max(0, amount)) / 100;
  const source = new Uint8ClampedArray(image.data);
  const d = image.data;
  const at = (x: number, y: number, c: number) => {
    const cx = Math.max(0, Math.min(x, width - 1));
    const cy = Math.max(0, Math.min(y, height - 1));
    return source[(cy * width + cx) * 4 + c];
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = source[i + c];
        const around = (at(x - 1, y, c) + at(x + 1, y, c) + at(x, y - 1, c) + at(x, y + 1, c)) / 4;
        d[i + c] = center + (center - around) * k * 2;
      }
    }
  }
}

export function levelsTable(black: number, white: number, gamma: number): Uint8ClampedArray {
  const table = new Uint8ClampedArray(256);
  const low = Math.min(254, Math.max(0, black));
  const high = Math.max(low + 1, Math.min(255, white));
  const exponent = 1 / Math.max(0.01, gamma);
  for (let i = 0; i < 256; i++) {
    const t = Math.min(1, Math.max(0, (i - low) / (high - low)));
    table[i] = Math.round(t ** exponent * 255);
  }

  return table;
}

export function applyLevels(image: PixelData, black: number, white: number, gamma: number): void {
  if (black <= 0 && white >= 255 && gamma === 1) {
    return;
  }

  const table = levelsTable(black, white, gamma);
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = table[d[i]];
    d[i + 1] = table[d[i + 1]];
    d[i + 2] = table[d[i + 2]];
  }
}
