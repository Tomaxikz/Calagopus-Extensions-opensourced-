import type { LyricLine, Lyrics, LyricWord } from './lrc.ts';
import { sectionLabel, splitWords, syllables } from './lyricRows.ts';
import { yieldToPage } from './yieldToPage.ts';

export const VOCAL_ANALYSIS_VERSION = 3;

export interface VocalTrack {
  hop: number;
  onset: Float32Array;
}

const FFT_SIZE = 1024;
const HOP_SIZE = 256;
const LOW_HZ = 180;
const HIGH_HZ = 4500;
const CENTER_POWER = 2;
const HELD_RADIUS = 15;
const HIT_RADIUS = 5;
const COMPRESSION = 2;
const SPAN = 5;
const FRAMES_PER_CHUNK = 500;
const BINS_PER_CHUNK = 6;
const VALUES_PER_CHUNK = 400000;

const EARLIEST_START = -0.15;
const LATEST_START = 0.35;
const MIN_SYLLABLE = 0.055;
const MAX_SYLLABLE = 3;
const HELD_SYLLABLE = 1.2;
const MAX_STRETCH = 5;
const RATES = [0.1, 0.12, 0.14, 0.17, 0.2, 0.24, 0.28, 0.33, 0.4, 0.48, 0.58, 0.7];
const ROOM_SHARE = 0.85;
const SLOWEST_EXPECTED = 0.45;
const FASTEST_EXPECTED = 0.1;
const USUAL_RATE = 0.26;
const PAUSE_COST = 0.3;
const RATE_SPREAD = 0.9;
const GRID_FRAMES = 4;
const LENGTH_COST = 1;
const RATE_COST = 1;
const FIRST_COST = 1.2;
const OVERRUN_COST = 1.5;
const MIN_CONTRAST = 1.6;
const MAX_LINE = 15;

const createFft = (size: number) => {
  const levels = Math.log2(size);
  const reverse = new Uint32Array(size);
  for (let i = 0; i < size; i++) {
    let r = 0;
    for (let bit = 0; bit < levels; bit++) r |= ((i >> bit) & 1) << (levels - 1 - bit);
    reverse[i] = r;
  }

  const cos = new Float64Array(size / 2);
  const sin = new Float64Array(size / 2);
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size);
    sin[i] = -Math.sin((2 * Math.PI * i) / size);
  }

  return (re: Float64Array, im: Float64Array) => {
    for (let i = 0; i < size; i++) {
      const j = reverse[i];
      if (j > i) {
        let swap = re[i];
        re[i] = re[j];
        re[j] = swap;
        swap = im[i];
        im[i] = im[j];
        im[j] = swap;
      }
    }

    for (let half = 1; half < size; half *= 2) {
      const step = size / (half * 2);
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * step];
          const wi = sin[k * step];
          const a = start + k;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
};

const lowerBound = (sorted: Float32Array, count: number, value: number) => {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle] < value) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
};

const slidingMedian = (values: Float32Array, frames: number, bins: number, bin: number, out: Float32Array) => {
  const window = new Float32Array(HELD_RADIUS * 2 + 1);
  let count = 0;
  const insert = (value: number) => {
    const at = lowerBound(window, count, value);
    window.copyWithin(at + 1, at, count);
    window[at] = value;
    count++;
  };

  const remove = (value: number) => {
    const at = lowerBound(window, count, value);
    window.copyWithin(at, at + 1, count);
    count--;
  };
  for (let f = 0; f < Math.min(frames, HELD_RADIUS); f++) insert(values[f * bins + bin]);
  for (let frame = 0; frame < frames; frame++) {
    if (frame - HELD_RADIUS - 1 >= 0) {
      remove(values[(frame - HELD_RADIUS - 1) * bins + bin]);
    }
    if (frame + HELD_RADIUS < frames) {
      insert(values[(frame + HELD_RADIUS) * bins + bin]);
    }
    out[frame * bins + bin] = window[count >> 1];
  }
};

const median = (values: Float32Array, count: number) => {
  for (let i = 1; i < count; i++) {
    const value = values[i];
    let j = i - 1;
    while (j >= 0 && values[j] > value) {
      values[j + 1] = values[j];
      j--;
    }

    values[j + 1] = value;
  }

  return values[count >> 1];
};

export async function analyzeVocals(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  signal?: AbortSignal,
): Promise<VocalTrack> {
  const frames = Math.max(0, Math.floor((left.length - FFT_SIZE) / HOP_SIZE) + 1);
  const binWidth = sampleRate / FFT_SIZE;
  const low = Math.max(1, Math.round(LOW_HZ / binWidth));
  const high = Math.min(FFT_SIZE / 2 - 1, Math.round(HIGH_HZ / binWidth));
  const bins = high - low + 1;
  const middle = new Float32Array(frames * bins);
  const fft = createFft(FFT_SIZE);
  const window = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);

  for (let frame = 0; frame < frames; frame++) {
    const offset = frame * HOP_SIZE;
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = left[offset + i] * window[i];
      im[i] = right[offset + i] * window[i];
    }

    fft(re, im);
    for (let b = 0; b < bins; b++) {
      const k = low + b;
      const m = FFT_SIZE - k;
      const lr = (re[k] + re[m]) / 2;
      const li = (im[k] - im[m]) / 2;
      const rr = (im[k] + im[m]) / 2;
      const ri = (re[m] - re[k]) / 2;
      const power = lr * lr + li * li + rr * rr + ri * ri;
      const same = power > 1e-12 ? Math.max(0, (2 * (lr * rr + li * ri)) / power) : 0;
      middle[frame * bins + b] = Math.hypot(lr + rr, li + ri) * 0.5 * same ** CENTER_POWER;
    }
    if (frame % FRAMES_PER_CHUNK === FRAMES_PER_CHUNK - 1) {
      await yieldToPage(signal);
    }
  }

  const sung = new Float32Array(frames * bins);
  for (let bin = 0; bin < bins; bin++) {
    slidingMedian(middle, frames, bins, bin, sung);
    if (bin % BINS_PER_CHUNK === BINS_PER_CHUNK - 1) {
      await yieldToPage(signal);
    }
  }

  const hit = new Float32Array(HIT_RADIUS * 2 + 1);
  for (let frame = 0; frame < frames; frame++) {
    for (let b = 0; b < bins; b++) {
      let count = 0;
      for (let c = Math.max(0, b - HIT_RADIUS); c <= Math.min(bins - 1, b + HIT_RADIUS); c++)
        hit[count++] = middle[frame * bins + c];
      const p = median(hit, count);
      const h = sung[frame * bins + b];
      sung[frame * bins + b] = middle[frame * bins + b] * ((h * h) / (h * h + p * p + 1e-18));
    }
    if (frame % FRAMES_PER_CHUNK === FRAMES_PER_CHUNK - 1) {
      await yieldToPage(signal);
    }
  }

  const sample = new Float32Array(Math.min(sung.length, 20000));
  for (let i = 0; i < sample.length; i++) sample[i] = sung[Math.floor((i * sung.length) / sample.length)];
  sample.sort();
  const loud = sample[Math.floor(sample.length * 0.99)] || 1;
  for (let i = 0; i < sung.length; i++) {
    sung[i] = Math.log1p((COMPRESSION * sung[i]) / loud);
    if (i % VALUES_PER_CHUNK === VALUES_PER_CHUNK - 1) {
      await yieldToPage(signal);
    }
  }

  const after = new Float64Array(bins);
  const before = new Float64Array(bins);
  for (let f = 0; f < Math.min(SPAN, frames); f++) for (let b = 0; b < bins; b++) after[b] += sung[f * bins + b];
  const onset = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    let rise = 0;
    for (let b = 0; b < bins; b++) {
      const was = Math.max(before[Math.max(0, b - 1)], before[b], before[Math.min(bins - 1, b + 1)]);
      if (after[b] > was) {
        rise += after[b] - was;
      }
    }

    onset[frame] = rise / SPAN;
    for (let b = 0; b < bins; b++) {
      const entering = frame + SPAN < frames ? sung[(frame + SPAN) * bins + b] : 0;
      const leaving = frame - SPAN >= 0 ? sung[(frame - SPAN) * bins + b] : 0;
      const moving = sung[frame * bins + b];
      after[b] += entering - moving;
      before[b] += moving - leaving;
    }
    if (frame % FRAMES_PER_CHUNK === FRAMES_PER_CHUNK - 1) {
      await yieldToPage(signal);
    }
  }

  const lag = Math.round(FFT_SIZE / 2 / HOP_SIZE);
  const shifted = new Float32Array(frames);
  shifted.set(onset.subarray(0, Math.max(0, frames - lag)), lag);

  return { hop: HOP_SIZE / sampleRate, onset: shifted };
}

interface Candidate {
  time: number;
  strength: number;
}

function candidates(track: VocalTrack, from: number, to: number): { list: Candidate[]; typical: number } | null {
  const first = Math.max(1, Math.floor(from / track.hop));
  const last = Math.min(track.onset.length - 2, Math.ceil(to / track.hop));
  if (last - first < 4) {
    return null;
  }

  const values = Array.from(track.onset.subarray(first, last + 1)).sort((a, b) => a - b);
  const top = values[Math.floor(values.length * 0.95)];
  if (!(top > 0)) {
    return null;
  }

  const list: Candidate[] = [];
  for (let frame = first; frame <= last; frame++) {
    const value = track.onset[frame];
    let peak = value > 0;
    for (let near = Math.max(0, frame - 3); peak && near <= Math.min(track.onset.length - 1, frame + 3); near++)
      if (near !== frame && track.onset[near] > value) {
        peak = false;
      }
    if (peak || (frame - first) % GRID_FRAMES === 0) {
      list.push({ time: frame * track.hop, strength: Math.min(1.5, value / top) });
    }
  }

  return { list, typical: values[Math.floor(values.length * 0.5)] / top };
}

const lengthCost = (actual: number, expected: number) => {
  const off = Math.log(actual / expected);
  return Math.min(3, off < 0 ? off * off : 0.4 * off * off);
};

export function matchLine(track: VocalTrack, weights: number[], start: number, end: number): number[] | null {
  const until = Math.min(end, start + MAX_LINE);
  const found = candidates(track, start + EARLIEST_START, until);
  if (!found || !weights.length) {
    return null;
  }

  const { list } = found;
  const units: { word: number; weight: number }[] = [];
  weights.forEach((weight, word) => {
    const count = Math.max(1, Math.round(weight));
    for (let i = 0; i < count; i++) units.push({ word, weight: weight / count });
  });
  const total = units.reduce((sum, unit) => sum + unit.weight, 0);
  const filling = Math.max(FASTEST_EXPECTED, (ROOM_SHARE * (until - start)) / total);
  const n = units.length;
  const k = list.length;
  const score = new Float64Array(n * k);
  const from = new Int32Array(n * k);
  let best: { score: number; picks: Int32Array } | null = null;

  for (const rate of RATES) {
    score.fill(Number.NEGATIVE_INFINITY);
    for (let c = 0; c < k; c++) {
      const offset = list[c].time - start;
      if (offset < EARLIEST_START || offset > LATEST_START) {
        continue;
      }

      score[c] = list[c].strength - FIRST_COST * (offset / 0.3) ** 2;
    }

    for (let u = 1; u < n; u++) {
      const length = units[u - 1].weight * rate;
      const longest = Math.min(MAX_SYLLABLE, Math.max(HELD_SYLLABLE, length * MAX_STRETCH));
      for (let c = 0; c < k; c++) {
        let top = Number.NEGATIVE_INFINITY;
        let pick = -1;
        for (let p = c - 1; p >= 0; p--) {
          const gap = list[c].time - list[p].time;
          if (gap < MIN_SYLLABLE) {
            continue;
          }
          if (gap > longest) {
            break;
          }

          const before = score[(u - 1) * k + p];
          if (before === Number.NEGATIVE_INFINITY) {
            continue;
          }

          const value = before - LENGTH_COST * lengthCost(gap, length);
          if (value > top) {
            top = value;
            pick = p;
          }
        }
        if (pick >= 0) {
          score[u * k + c] = top + list[c].strength;
          from[u * k + c] = pick;
        }
      }
    }

    const tail = units[n - 1].weight * rate;
    const usual = (Math.log(rate / USUAL_RATE) / RATE_SPREAD) ** 2;
    const fills = (Math.log(rate / filling) / RATE_SPREAD) ** 2;
    const pace = RATE_COST * (filling > SLOWEST_EXPECTED ? usual : Math.min(fills, usual + PAUSE_COST));
    for (let c = 0; c < k; c++) {
      const value = score[(n - 1) * k + c];
      if (value === Number.NEGATIVE_INFINITY) {
        continue;
      }

      const result = value - OVERRUN_COST * Math.max(0, list[c].time + tail - end) - pace;
      if (!best || result > best.score) {
        const picks = new Int32Array(n);
        let at = c;
        for (let u = n - 1; u >= 0; u--) {
          picks[u] = at;
          at = from[u * k + at];
        }

        best = { score: result, picks };
      }
    }
  }
  if (!best) {
    return null;
  }

  const chosen = best.picks.reduce((sum, pick) => sum + list[pick].strength, 0) / n;
  if (chosen < MIN_CONTRAST * found.typical) {
    return null;
  }

  const times: number[] = [];
  for (let u = 0; u < n; u++) {
    times[units[u].word] ??= list[best.picks[u]].time;
  }

  return times;
}

const wordWeight = (text: string) =>
  Math.max(0.5, syllables(text) + Math.round((text.match(/\d/g)?.length ?? 0) * 1.3));

function matchLyricLine(lines: LyricLine[], index: number, track: VocalTrack): LyricLine {
  const line = lines[index];
  if (line.time === null || line.words?.length || !line.text.trim() || sectionLabel(line.text) !== null) {
    return line;
  }

  let next: number | null = null;
  for (let after = index + 1; after < lines.length; after++) {
    if (lines[after].time !== null && lines[after].text.trim()) {
      next = lines[after].time;
      break;
    }
  }

  const tokens = splitWords(line.text);
  const weights = tokens.map((token) => wordWeight(token.text));
  const end = next ?? line.time + weights.reduce((sum, weight) => sum + weight, 0) * 0.6 + 1.5;
  const times = matchLine(track, weights, line.time, end);
  if (!times) {
    return line;
  }

  const words: LyricWord[] = tokens.map((token, word) => ({ text: token.text, time: times[word] }));
  return { ...line, time: Math.min(line.time, words[0].time), words };
}

const withLines = (lyrics: Lyrics, matched: LyricLine[]) =>
  matched.some((line, index) => line !== lyrics.lines[index]) ? { ...lyrics, lines: matched } : lyrics;

export function matchWords(lyrics: Lyrics, track: VocalTrack): Lyrics {
  if (!lyrics.synced) {
    return lyrics;
  }

  return withLines(
    lyrics,
    lyrics.lines.map((_, index) => matchLyricLine(lyrics.lines, index, track)),
  );
}

export async function matchWordsAsync(lyrics: Lyrics, track: VocalTrack, signal?: AbortSignal): Promise<Lyrics> {
  if (!lyrics.synced) {
    return lyrics;
  }

  const matched: LyricLine[] = [];
  for (let index = 0; index < lyrics.lines.length; index++) {
    matched.push(matchLyricLine(lyrics.lines, index, track));
    await yieldToPage(signal);
  }

  return withLines(lyrics, matched);
}
