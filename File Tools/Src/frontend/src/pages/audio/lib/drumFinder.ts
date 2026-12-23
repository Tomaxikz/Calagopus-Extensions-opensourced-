import { medianOf, sortFew, swapInOrder } from './median.ts';

export type DrumKind = 'kick' | 'snare';

export interface FoundDrum {
  time: number;
  kind: DrumKind;
  strength: number;
}

const WINDOW_SECONDS = 0.046;
const HOP_SECONDS = 0.008;
const BANDS_AN_OCTAVE = 12;
const LOWEST_HZ = 40;
const HIGHEST_HZ = 9000;
const TIME_MEDIAN_SECONDS = 0.2;
const BAND_MEDIAN = 9;
const FLOOR_DB = 60;
const BURIED_DB = 20;
const RISE_FRAMES = 3;
const KICK_LEAST_DB = 1.5;
const SNARE_LEAST_DB = 1;
const AROUND_SECONDS = 1.2;
const ABOVE_SPREADS = 0.8;
const PEAK_SECONDS = 0.04;
const MIN_GAP_SECONDS = 0.07;
const STRENGTH_SECONDS = 6;
const LEAST_STRENGTH = 0.5;
const WEAKEST_HIT = 0.25;
const SAME_MOMENT_SECONDS = 0.045;
const SNARE_WEIGHT = 0.8;
const START_OFFSET_SECONDS = 0.04;
const KICK_CLICK_DB = 3;
const KICK_CLICK_SECONDS = 0.024;
const KICK_ALONE_DB = 18;
const CLICK_FROM_GROUP = 3;

const KICK_BANDS: [number, number][] = [
  [40, 90],
  [90, 140],
  [140, 200],
];

const SNARE_BANDS: [number, number][] = [
  [250, 400],
  [400, 650],
  [650, 1000],
  [1000, 1500],
  [1500, 2200],
  [2200, 3200],
  [3200, 4500],
  [4500, 6300],
  [6300, 8500],
];

const PICTURE_SLICE = 100;
const SEPARATE_SLICE = 40;

export interface DrumFinder {
  samples: Float32Array;
  size: number;
  hop: number;
  window: Float64Array;
  reversal: Uint32Array;
  cos: Float64Array;
  sin: Float64Array;
  re: Float64Array;
  im: Float64Array;
  power: Float64Array;
  bandStarts: number[];
  bands: number;
  frames: number;
  picture: Float32Array;
  drumPower: Float32Array;
  pictureFrame: number;
  separateFrame: number;
  timeSize: number;
  timeWindows: Float32Array;
  bandWindow: Float32Array;
  scratch: Float32Array;
  kickGroups: [number, number][];
  snareGroups: [number, number][];
}

const bandStartsFor = (binWidth: number) => {
  const starts = new Set<number>();
  for (let hz = LOWEST_HZ; hz < HIGHEST_HZ; hz *= 2 ** (1 / BANDS_AN_OCTAVE)) {
    starts.add(Math.max(1, Math.round(hz / binWidth)));
  }

  return [...starts].sort((a, b) => a - b);
};

const groupsFor = (edges: [number, number][], bandStarts: number[], binWidth: number) =>
  edges.map(([low, high]): [number, number] => {
    let from = -1;
    let to = -1;
    for (let band = 0; band < bandStarts.length - 1; band++) {
      const hz = bandStarts[band] * binWidth;
      if (hz >= low && hz < high) {
        if (from < 0) {
          from = band;
        }
        to = band;
      }
    }
    if (from >= 0) {
      return [from, to];
    }

    const middle = (low + high) / 2;
    let nearest = 0;
    for (let band = 0; band < bandStarts.length - 1; band++) {
      if (Math.abs(bandStarts[band] * binWidth - middle) < Math.abs(bandStarts[nearest] * binWidth - middle)) {
        nearest = band;
      }
    }

    return [nearest, nearest];
  });

export const createDrumFinder = (samples: Float32Array, sampleRate: number): DrumFinder => {
  const size = 2 ** Math.round(Math.log2(sampleRate * WINDOW_SECONDS));
  const bits = Math.log2(size);
  const hop = Math.max(1, Math.round(sampleRate * HOP_SECONDS));
  const reversal = new Uint32Array(size);
  for (let i = 0; i < size; i++) {
    let reversed = 0;
    for (let bit = 0; bit < bits; bit++)
      if (i & (1 << bit)) {
        reversed |= 1 << (bits - 1 - bit);
      }
    reversal[i] = reversed;
  }

  const binWidth = sampleRate / size;
  const bandStarts = bandStartsFor(binWidth);
  const bands = bandStarts.length - 1;
  const frames = Math.max(0, Math.floor((samples.length - size) / hop));
  const timeSize = Math.max(3, Math.round(TIME_MEDIAN_SECONDS / (hop / sampleRate)) | 1);
  return {
    samples,
    size,
    hop,
    window: Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1))),
    reversal,
    cos: Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size)),
    sin: Float64Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size)),
    re: new Float64Array(size),
    im: new Float64Array(size),
    power: new Float64Array(size / 2 + 1),
    bandStarts,
    bands,
    frames,
    picture: new Float32Array(frames * bands),
    drumPower: new Float32Array(frames * bands),
    pictureFrame: 0,
    separateFrame: 0,
    timeSize,
    timeWindows: new Float32Array(bands * timeSize),
    bandWindow: new Float32Array(BAND_MEDIAN),
    scratch: new Float32Array(Math.max(SNARE_BANDS.length, KICK_BANDS.length)),
    kickGroups: groupsFor(KICK_BANDS, bandStarts, binWidth),
    snareGroups: groupsFor(SNARE_BANDS, bandStarts, binWidth),
  };
};

const transform = (finder: DrumFinder) => {
  const { size, cos, sin, re, im } = finder;
  let half = 1;
  for (; half * 2 < size; half *= 4) {
    const span = half * 4;
    const first = size / (half * 2);
    const second = size / span;
    for (let j = 0; j < half; j++) {
      const c1 = cos[j * first];
      const s1 = sin[j * first];
      const c2 = cos[j * second];
      const s2 = sin[j * second];
      const c3 = cos[(j + half) * second];
      const s3 = sin[(j + half) * second];
      for (let a = j; a < size; a += span) {
        const b = a + half;
        const c = b + half;
        const d = c + half;
        let real = re[b] * c1 - im[b] * s1;
        let imaginary = re[b] * s1 + im[b] * c1;
        const reB = re[a] - real;
        const imB = im[a] - imaginary;
        const reA = re[a] + real;
        const imA = im[a] + imaginary;
        real = re[d] * c1 - im[d] * s1;
        imaginary = re[d] * s1 + im[d] * c1;
        const reD = re[c] - real;
        const imD = im[c] - imaginary;
        const reC = re[c] + real;
        const imC = im[c] + imaginary;
        real = reC * c2 - imC * s2;
        imaginary = reC * s2 + imC * c2;
        re[c] = reA - real;
        im[c] = imA - imaginary;
        re[a] = reA + real;
        im[a] = imA + imaginary;
        real = reD * c3 - imD * s3;
        imaginary = reD * s3 + imD * c3;
        re[d] = reB - real;
        im[d] = imB - imaginary;
        re[b] = reB + real;
        im[b] = imB + imaginary;
      }
    }
  }
  if (half < size) {
    const step = size / (half * 2);
    for (let j = 0; j < half; j++) {
      const c = cos[j * step];
      const s = sin[j * step];
      for (let a = j; a < size; a += half * 2) {
        const b = a + half;
        const real = re[b] * c - im[b] * s;
        const imaginary = re[b] * s + im[b] * c;
        re[b] = re[a] - real;
        im[b] = im[a] - imaginary;
        re[a] += real;
        im[a] += imaginary;
      }
    }
  }
};

const storeFrame = (finder: DrumFinder, frame: number) => {
  const { power, bandStarts, bands, picture } = finder;
  const at = frame * bands;
  for (let band = 0; band < bands; band++) {
    const from = bandStarts[band];
    const to = bandStarts[band + 1];
    let sum = 0;
    for (let k = from; k < to; k++) sum += power[k];
    picture[at + band] = sum / (to - from);
  }
};

const drawTwoFrames = (finder: DrumFinder, frame: number) => {
  const { samples, size, hop, window, reversal, re, im, power } = finder;
  const startA = frame * hop;
  const startB = (frame + 1) * hop;
  const both = frame + 1 < finder.frames;
  if (both) {
    for (let i = 0; i < size; i++) {
      const slot = reversal[i];
      re[slot] = samples[startA + i] * window[i];
      im[slot] = samples[startB + i] * window[i];
    }
  } else {
    for (let i = 0; i < size; i++) {
      const slot = reversal[i];
      re[slot] = samples[startA + i] * window[i];
      im[slot] = 0;
    }
  }

  transform(finder);
  const half = size >> 1;
  power[0] = re[0] * re[0];
  for (let k = 1; k <= half; k++) {
    const mirror = size - k;
    const real = (re[k] + re[mirror]) / 2;
    const imaginary = (im[k] - im[mirror]) / 2;
    power[k] = real * real + imaginary * imaginary;
  }

  storeFrame(finder, frame);
  if (!both) {
    return;
  }

  power[0] = im[0] * im[0];
  for (let k = 1; k <= half; k++) {
    const mirror = size - k;
    const real = (im[k] + im[mirror]) / 2;
    const imaginary = (re[mirror] - re[k]) / 2;
    power[k] = real * real + imaginary * imaginary;
  }

  storeFrame(finder, frame + 1);
};

const separateFrame = (finder: DrumFinder, frame: number) => {
  const { picture, drumPower, bands, frames, timeSize, timeWindows, bandWindow } = finder;
  const timeReach = timeSize >> 1;
  const bandReach = BAND_MEDIAN >> 1;
  if (frame === 0) {
    for (let band = 0; band < bands; band++) {
      const from = band * timeSize;
      for (let i = 0; i < timeSize; i++) {
        timeWindows[from + i] = picture[Math.max(0, Math.min(frames - 1, i - timeReach)) * bands + band];
      }

      sortFew(timeWindows, from, timeSize);
    }
  } else {
    const leaving = Math.max(0, frame - 1 - timeReach) * bands;
    const entering = Math.min(frames - 1, frame + timeReach) * bands;
    if (leaving !== entering) {
      for (let band = 0; band < bands; band++) {
        swapInOrder(timeWindows, band * timeSize, timeSize, picture[leaving + band], picture[entering + band]);
      }
    }
  }

  const at = frame * bands;
  for (let i = 0; i < BAND_MEDIAN; i++) bandWindow[i] = picture[at + Math.max(0, Math.min(bands - 1, i - bandReach))];
  sortFew(bandWindow, 0, BAND_MEDIAN);
  for (let band = 0; band < bands; band++) {
    if (band > 0) {
      swapInOrder(
        bandWindow,
        0,
        BAND_MEDIAN,
        picture[at + Math.max(0, band - 1 - bandReach)],
        picture[at + Math.min(bands - 1, band + bandReach)],
      );
    }

    const held = timeWindows[band * timeSize + timeReach];
    const hit = bandWindow[bandReach];
    const hitPower = hit * hit;
    drumPower[at + band] = (picture[at + band] * hitPower) / (hitPower + held * held + 1e-20);
  }
};

export const stepDrumFinder = (finder: DrumFinder) => {
  if (finder.pictureFrame < finder.frames) {
    const last = Math.min(finder.frames, finder.pictureFrame + PICTURE_SLICE);
    for (; finder.pictureFrame < last; finder.pictureFrame += 2) drawTwoFrames(finder, finder.pictureFrame);

    return true;
  }

  const last = Math.min(finder.frames, finder.separateFrame + SEPARATE_SLICE);
  for (; finder.separateFrame < last; finder.separateFrame++) separateFrame(finder, finder.separateFrame);

  return finder.separateFrame < finder.frames;
};

const risesOf = (finder: DrumFinder, groups: [number, number][], takeMiddle: boolean, songPeak: number) => {
  const { picture, drumPower, bands, frames, scratch } = finder;
  const count = groups.length;
  const floor = songPeak - FLOOR_DB;
  const levels = new Float32Array(frames * count);
  for (let frame = 0; frame < frames; frame++) {
    for (let group = 0; group < count; group++) {
      const [from, to] = groups[group];
      let drums = 0;
      let whole = 0;
      for (let band = from; band <= to; band++) {
        drums += drumPower[frame * bands + band];
        whole += picture[frame * bands + band];
      }

      const size = to - from + 1;
      const drumLevel = 10 * Math.log10(drums / size + 1e-12);
      const wholeLevel = 10 * Math.log10(whole / size + 1e-12);
      levels[frame * count + group] = Math.max(floor, wholeLevel - BURIED_DB, drumLevel);
    }
  }

  const rises = new Float32Array(frames);
  for (let frame = RISE_FRAMES; frame < frames; frame++) {
    let sum = 0;
    for (let group = 0; group < count; group++) {
      const rise = Math.max(0, levels[frame * count + group] - levels[(frame - RISE_FRAMES) * count + group]);
      scratch[group] = rise;
      sum += rise;
    }

    rises[frame] = takeMiddle ? medianOf(scratch, count) : sum / count;
  }

  return rises;
};

const peaksOf = (rises: Float32Array, least: number, frameSeconds: number) => {
  const n = rises.length;
  const reach = Math.round(AROUND_SECONDS / frameSeconds);
  const near = Math.round(PEAK_SECONDS / frameSeconds);
  const gap = Math.round(MIN_GAP_SECONDS / frameSeconds);
  const sums = new Float64Array(n + 1);
  const squares = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    sums[i + 1] = sums[i] + rises[i];
    squares[i + 1] = squares[i] + rises[i] * rises[i];
  }

  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const value = rises[i];
    if (value < least) {
      continue;
    }

    const from = Math.max(0, i - reach);
    const to = Math.min(n, i + reach + 1);
    const count = to - from;
    const mean = (sums[to] - sums[from]) / count;
    const spread = Math.sqrt(Math.max(0, (squares[to] - squares[from]) / count - mean * mean));
    if (value < mean + ABOVE_SPREADS * spread) {
      continue;
    }

    let top = true;
    for (let j = Math.max(0, i - near); j <= Math.min(n - 1, i + near); j++) {
      if (rises[j] > value) {
        top = false;
        break;
      }
    }
    if (!top) {
      continue;
    }

    const previous = out[out.length - 1];
    if (previous !== undefined && i - previous < gap) {
      if (value > rises[previous]) {
        out[out.length - 1] = i;
      }
      continue;
    }

    out.push(i);
  }

  return out;
};

const strengthsOf = (rises: Float32Array, peaks: number[], frameSeconds: number) => {
  const reach = Math.round(STRENGTH_SECONDS / frameSeconds);
  let from = 0;
  let to = 0;
  return peaks.map((frame) => {
    while (peaks[from] < frame - reach) from++;
    while (to < peaks.length && peaks[to] <= frame + reach) to++;
    const heights: number[] = [];
    for (let i = from; i < to; i++) heights.push(rises[peaks[i]]);
    heights.sort((a, b) => a - b);
    const tall = heights[Math.floor(heights.length * 0.85)] || 1;
    return Math.min(1, rises[frame] / tall);
  });
};

export const finishDrumFinder = (finder: DrumFinder, sampleRate: number): FoundDrum[] => {
  const frameSeconds = finder.hop / sampleRate;
  const found: FoundDrum[] = [];
  let loudest = 0;
  for (let i = 0; i < finder.picture.length; i++)
    if (finder.picture[i] > loudest) {
      loudest = finder.picture[i];
    }
  const songPeak = 10 * Math.log10(loudest + 1e-12);
  const clicks = risesOf(finder, finder.snareGroups.slice(CLICK_FROM_GROUP), false, songPeak);
  const clickReach = Math.round(KICK_CLICK_SECONDS / frameSeconds);
  const hasClick = (frame: number) => {
    for (let i = Math.max(0, frame - clickReach); i <= Math.min(clicks.length - 1, frame + clickReach); i++) {
      if (clicks[i] >= KICK_CLICK_DB) {
        return true;
      }
    }

    return false;
  };

  const collect = (kind: DrumKind, rises: Float32Array, least: number, weight: number) => {
    const peaks = peaksOf(rises, least, frameSeconds);
    const strengths = strengthsOf(rises, peaks, frameSeconds);
    peaks.forEach((frame, index) => {
      if (strengths[index] < LEAST_STRENGTH) {
        return;
      }
      if (kind === 'kick' && rises[frame] < KICK_ALONE_DB && !hasClick(frame)) {
        return;
      }

      found.push({
        time: Math.max(0, frame * frameSeconds + START_OFFSET_SECONDS),
        kind,
        strength:
          (WEAKEST_HIT + ((1 - WEAKEST_HIT) * (strengths[index] - LEAST_STRENGTH)) / (1 - LEAST_STRENGTH)) * weight,
      });
    });
  };
  collect('kick', risesOf(finder, finder.kickGroups, false, songPeak), KICK_LEAST_DB, 1);
  collect('snare', risesOf(finder, finder.snareGroups, true, songPeak), SNARE_LEAST_DB, SNARE_WEIGHT);
  found.sort((a, b) => a.time - b.time);
  const merged: FoundDrum[] = [];
  for (const drum of found) {
    const previous = merged[merged.length - 1];
    if (previous && drum.time - previous.time < SAME_MOMENT_SECONDS) {
      if (drum.strength > previous.strength) {
        previous.strength = drum.strength;
        previous.kind = drum.kind;
      }
    } else {
      merged.push({ ...drum });
    }
  }

  return merged;
};
