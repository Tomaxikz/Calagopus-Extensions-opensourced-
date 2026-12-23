export type Rgb = [number, number, number];
type Lab = [number, number, number];

export interface Swatch {
  rgb: Rgb;
  share: number;
  lab: Lab;
}

const toLinear = (channel: number) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

const fromLinear = (value: number) =>
  Math.round(255 * Math.min(1, Math.max(0, value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)));

export const rgbToLab = ([r, g, b]: Rgb): Lab => {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const labToLinear = ([L, a, b]: Lab): [number, number, number] => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};

export const labToRgb = (lab: Lab): Rgb => {
  let [L, a, b] = lab;
  for (let i = 0; i < 24; i++) {
    const linear = labToLinear([L, a, b]);
    if (linear.every((value) => value >= -0.0005 && value <= 1.0005)) {
      break;
    }

    a *= 0.9;
    b *= 0.9;
  }

  L = Math.min(1, Math.max(0, L));
  const [r, g, bl] = labToLinear([L, a, b]);
  return [fromLinear(r), fromLinear(g), fromLinear(bl)];
};

const distance = (x: Lab, y: Lab) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
export const chroma = (lab: Lab) => Math.hypot(lab[1], lab[2]);

const CLUSTERS = 16;
const ROUNDS = 12;
const MERGE_DISTANCE = 0.07;
const MIN_SHARE = 0.01;

export function extractSwatches(data: ArrayLike<number>, maxColors = 6): Swatch[] {
  const bins = new Map<number, { count: number; r: number; g: number; b: number }>();
  let total = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) {
      continue;
    }

    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const bin = bins.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
    bin.count++;
    bin.r += data[i];
    bin.g += data[i + 1];
    bin.b += data[i + 2];
    bins.set(key, bin);
    total++;
  }
  if (!total) {
    return [];
  }

  const points = [...bins.values()].map((bin) => ({
    weight: bin.count,
    lab: rgbToLab([bin.r / bin.count, bin.g / bin.count, bin.b / bin.count]),
  }));
  points.sort((x, y) => y.weight - x.weight);

  const centers: Lab[] = [points[0].lab];
  while (centers.length < Math.min(CLUSTERS, points.length)) {
    let best = -1;
    let bestScore = -1;
    for (let i = 0; i < points.length; i++) {
      const near = Math.min(...centers.map((center) => distance(center, points[i].lab)));
      const score = near * Math.sqrt(points[i].weight);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (bestScore <= 0) {
      break;
    }

    centers.push(points[best].lab);
  }

  const owner = new Int32Array(points.length);
  for (let round = 0; round < ROUNDS; round++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < points.length; i++) {
      let nearest = 0;
      let nearestDistance = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = distance(centers[c], points[i].lab);
        if (d < nearestDistance) {
          nearestDistance = d;
          nearest = c;
        }
      }

      owner[i] = nearest;
      const sum = sums[nearest];
      const { weight, lab } = points[i];
      sum[0] += lab[0] * weight;
      sum[1] += lab[1] * weight;
      sum[2] += lab[2] * weight;
      sum[3] += weight;
    }

    for (let c = 0; c < centers.length; c++) {
      const [L, a, b, weight] = sums[c];
      if (weight) {
        centers[c] = [L / weight, a / weight, b / weight];
      }
    }
  }

  let clusters = centers.map((lab, c) => {
    let weight = 0;
    for (let i = 0; i < points.length; i++)
      if (owner[i] === c) {
        weight += points[i].weight;
      }

    return { lab, weight };
  });
  clusters.sort((x, y) => y.weight - x.weight);
  const merged: typeof clusters = [];
  for (const cluster of clusters) {
    const twin = merged.find((item) => distance(item.lab, cluster.lab) < MERGE_DISTANCE);
    if (!twin) {
      merged.push({ ...cluster });
      continue;
    }

    const weight = twin.weight + cluster.weight;
    twin.lab = twin.lab.map((value, i) => (value * twin.weight + cluster.lab[i] * cluster.weight) / weight) as Lab;
    twin.weight = weight;
  }

  clusters = merged.filter((cluster) => cluster.weight / total >= MIN_SHARE);
  clusters.sort((x, y) => y.weight - x.weight);

  return clusters.slice(0, maxColors).map(({ lab, weight }) => ({ lab, rgb: labToRgb(lab), share: weight / total }));
}

const toneTo = (swatch: Swatch, low: number, high: number): Rgb =>
  labToRgb([low + swatch.lab[0] * (high - low), swatch.lab[1], swatch.lab[2]]);

const clampTone = (swatch: Swatch, low: number, high: number): Rgb =>
  labToRgb([Math.min(high, Math.max(low, swatch.lab[0])), swatch.lab[1], swatch.lab[2]]);

export const backgroundTones = (swatches: Swatch[]): Rgb[] => swatches.map((swatch) => toneTo(swatch, 0.14, 0.4));

const NEUTRAL_CHROMA = 0.04;

const lookAlike = (x: Lab, y: Lab) => {
  if (Math.abs(x[0] - y[0]) > 0.1) {
    return false;
  }

  const cx = chroma(x);
  const cy = chroma(y);
  if (cx < NEUTRAL_CHROMA || cy < NEUTRAL_CHROMA) {
    return cx < NEUTRAL_CHROMA && cy < NEUTRAL_CHROMA;
  }

  const turn = Math.abs(Math.atan2(x[2], x[1]) - Math.atan2(y[2], y[1]));
  return Math.min(turn, Math.PI * 2 - turn) < (25 * Math.PI) / 180;
};

const weightOf = (swatch: Swatch) => swatch.share * (0.35 + chroma(swatch.lab) * 6);

export const barTones = (swatches: Swatch[], count = 4): Rgb[] => {
  const ranked = [...swatches].filter((swatch) => swatch.share >= 0.02).sort((x, y) => weightOf(y) - weightOf(x));
  const picked: { rgb: Rgb; lab: Lab }[] = [];
  for (const swatch of ranked.length ? ranked : swatches.slice(0, 1)) {
    const rgb = clampTone(swatch, 0.62, 0.9);
    const lab = rgbToLab(rgb);
    const twin = picked.find((item) => lookAlike(item.lab, lab));
    if (twin) {
      if (chroma(lab) - chroma(twin.lab) > 0.03) {
        Object.assign(twin, { rgb, lab });
      }
      continue;
    }

    if (picked.length < count) {
      picked.push({ rgb, lab });
    }
  }

  return picked.map((item) => item.rgb);
};

export const accentTone = (swatches: Swatch[]): Rgb | null => {
  const tones = barTones(swatches);
  return tones.find((rgb) => chroma(rgbToLab(rgb)) >= NEUTRAL_CHROMA) ?? tones[0] ?? null;
};

export const cssRgb = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`;
