import type { SeekTable } from './seekTable.ts';
import type { SongLevels } from './songSync.ts';
import { createDrumFinder, finishDrumFinder, stepDrumFinder } from './drumFinder.ts';
import { type SongHits, toSongHits } from './songHits.ts';
import { yieldToPage } from './yieldToPage.ts';

export interface SongDrop {
  kind: 'drop' | 'section';
  time: number;
  strength: number;
  buildStart: number;
  end: number;
}

export interface SongMap {
  duration: number;
  bpm: number;
  beats: Float32Array;
  drops: SongDrop[];
  levels: SongLevels;
  hits: SongHits;
  seekTable?: SeekTable;
}

export interface SongFeatures {
  hop: number;
  low: Float32Array;
  high: Float32Array;
  full: Float32Array;
}

export interface SongCues {
  dropFired: boolean;
  dropStrength: number;
  build: number;
  lift: number;
}

export interface SongCueState {
  previous: number;
  fired: number;
  cues: SongCues;
}

export interface PlaybackClock {
  media: number;
  wall: number;
}

export const SONG_ANALYSIS_RATE = 22050;

const HOP_SECONDS = 0.01;
const LOW_CUTOFF = 120;
const HIGH_CUTOFF = 3000;
const DYNAMIC_RANGE_DB = 80;
const MIN_BPM = 60;
const MAX_BPM = 200;
const TIGHTNESS = 100;
const JUMP_WINDOW_SECONDS = 4;
const JUMP_RECENT_SECONDS = 1.25;
const JUMP_GAP_SECONDS = 0.25;
const JUMP_LEAD_SECONDS = 0.1;
const MIN_JUMP_DB = 4;
const MAX_JUMP_DB = 9;
const LOUD_PERCENTILE = 0.9;
const REDUCED_DB = 6;
const MIN_HIT_SHARE = 0.75;
const DROP_SPACING_SECONDS = 8;
const RISE_WINDOW_SECONDS = 0.15;
const REFINE_SECONDS = 1;
const SNAP_SECONDS = 0.06;
const SECTION_HOLD_SECONDS = 2;
const RISER_DB = 4;
const FALLBACK_BUILD_SECONDS = 8;
const FALLBACK_MAX_BUILD_SECONDS = 15;
const SECTION_MIN_DB = 3.5;
const SECTION_MAX_DB = 10;
const SECTION_FULL_SLACK_DB = 1;
const SECTION_LOW_SLACK_DB = 3;
const SECTION_SUSTAIN_SECONDS = 8;
const SECTION_SUSTAIN_SHARE = 0.75;
const SECTION_CLIMB_DB = 3;
const SECTION_FOCUS_SECONDS = 1;
const SECTION_REFINE_SECONDS = 1.5;
const SECTION_SNAP_SECONDS = 0.2;
const SECTION_MIN_STRENGTH = 0.25;
const SECTION_MAX_STRENGTH = 0.5;
const MAX_CUE_STEP_SECONDS = 0.5;
export const CUE_CATCH_UP_SECONDS = 0.45;
const MAX_EXTRAPOLATION_SECONDS = 0.25;
const LIFT_FADE_SECONDS = 1.5;
const CHUNK_SECONDS = 10;

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

const createBiquad = (highpass: boolean, frequency: number, sampleRate: number): Biquad => {
  const w0 = (2 * Math.PI * Math.min(frequency, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) * Math.SQRT1_2;
  const a0 = 1 + alpha;
  const b1 = (highpass ? -(1 + cos) : 1 - cos) / a0;
  const b0 = Math.abs(b1) / 2;
  return {
    b0,
    b1,
    b2: b0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
    x1: 0,
    x2: 0,
    y1: 0,
    y2: 0,
  };
};

const filter = (f: Biquad, x: number) => {
  const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
  f.x2 = f.x1;
  f.x1 = x;
  f.y2 = f.y1;
  f.y1 = y;

  return y;
};

interface FeatureExtractor {
  sampleRate: number;
  hopSamples: number;
  lowA: Biquad;
  lowB: Biquad;
  highA: Biquad;
  highB: Biquad;
  low: Float32Array;
  high: Float32Array;
  full: Float32Array;
  frame: number;
  count: number;
  lowSum: number;
  highSum: number;
  fullSum: number;
}

const createExtractor = (length: number, sampleRate: number): FeatureExtractor => {
  const hopSamples = Math.max(1, Math.round(sampleRate * HOP_SECONDS));
  const frames = Math.ceil(length / hopSamples);
  return {
    sampleRate,
    hopSamples,
    lowA: createBiquad(false, LOW_CUTOFF, sampleRate),
    lowB: createBiquad(false, LOW_CUTOFF, sampleRate),
    highA: createBiquad(true, HIGH_CUTOFF, sampleRate),
    highB: createBiquad(true, HIGH_CUTOFF, sampleRate),
    low: new Float32Array(frames),
    high: new Float32Array(frames),
    full: new Float32Array(frames),
    frame: 0,
    count: 0,
    lowSum: 0,
    highSum: 0,
    fullSum: 0,
  };
};

const flushFrame = (ex: FeatureExtractor) => {
  if (ex.count && ex.frame < ex.low.length) {
    ex.low[ex.frame] = ex.lowSum / ex.count;
    ex.high[ex.frame] = ex.highSum / ex.count;
    ex.full[ex.frame] = ex.fullSum / ex.count;
    ex.frame++;
  }

  ex.count = 0;
  ex.lowSum = 0;
  ex.highSum = 0;
  ex.fullSum = 0;
};

const extractRange = (ex: FeatureExtractor, samples: Float32Array, from: number, to: number) => {
  for (let i = from; i < to; i++) {
    const x = samples[i];
    const low = filter(ex.lowB, filter(ex.lowA, x));
    const high = filter(ex.highB, filter(ex.highA, x));
    ex.lowSum += low * low;
    ex.highSum += high * high;
    ex.fullSum += x * x;
    if (++ex.count === ex.hopSamples) {
      flushFrame(ex);
    }
  }
};

const toDb = (power: Float32Array, n: number) => {
  const out = new Float32Array(n);
  let peak = -Infinity;
  for (let i = 0; i < n; i++) {
    const mean = (power[Math.max(0, i - 1)] + power[i] + power[Math.min(n - 1, i + 1)]) / 3;
    out[i] = 10 * Math.log10(mean + 1e-12);
    if (out[i] > peak) {
      peak = out[i];
    }
  }

  const floor = peak - DYNAMIC_RANGE_DB;
  for (let i = 0; i < n; i++)
    if (out[i] < floor) {
      out[i] = floor;
    }

  return out;
};

const finishExtractor = (ex: FeatureExtractor): SongFeatures => {
  flushFrame(ex);
  return {
    hop: ex.hopSamples / ex.sampleRate,
    low: toDb(ex.low, ex.frame),
    high: toDb(ex.high, ex.frame),
    full: toDb(ex.full, ex.frame),
  };
};

const prefixSums = (values: Float32Array) => {
  const sums = new Float64Array(values.length + 1);
  for (let i = 0; i < values.length; i++) sums[i + 1] = sums[i] + values[i];

  return sums;
};

const rangeMean = (sums: Float64Array, from: number, to: number) => {
  const n = sums.length - 1;
  const start = Math.min(n, Math.max(0, from));
  const end = Math.min(n, Math.max(0, to));
  return end > start ? (sums[end] - sums[start]) / (end - start) : sums[n] / Math.max(1, n);
};

const movingMean = (sums: Float64Array, radius: number) => {
  const n = sums.length - 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = rangeMean(sums, i - radius, i + radius + 1);

  return out;
};

const percentile = (values: Float32Array, fraction: number) => {
  if (!values.length) {
    return 0;
  }

  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * fraction)))];
};

const onsetEnvelope = (low: Float32Array, full: Float32Array) => {
  const onset = new Float32Array(low.length);
  for (let i = 1; i < low.length; i++) {
    onset[i] = Math.max(0, low[i] - low[i - 1]) + 0.5 * Math.max(0, full[i] - full[i - 1]);
  }

  return onset;
};

const tempoPrior = (lag: number, hop: number) => {
  const octaves = Math.log2(60 / (lag * hop) / 120);
  return Math.exp(-0.5 * (octaves / 0.9) ** 2);
};

export const estimatePeriod = (onset: Float32Array, hop: number): number => {
  const n = onset.length;
  const minLag = Math.max(2, Math.round(60 / MAX_BPM / hop));
  const maxLag = Math.round(60 / MIN_BPM / hop);
  if (n < maxLag * 4) {
    return 0;
  }

  let mean = 0;
  for (let i = 0; i < n; i++) mean += onset[i];
  mean /= n;
  const centered = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    centered[i] = onset[i] - mean;
    energy += centered[i] * centered[i];
  }
  if (energy <= 1e-9) {
    return 0;
  }

  const scores = new Float32Array(maxLag + 2);
  let bestLag = 0;
  let bestScore = 0;
  let bestRaw = 0;
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    let sum = 0;
    for (let i = lag; i < n; i++) sum += centered[i] * centered[i - lag];
    const raw = sum / energy;
    scores[lag] = raw * tempoPrior(lag, hop);
    if (lag <= maxLag && scores[lag] > bestScore) {
      bestScore = scores[lag];
      bestLag = lag;
      bestRaw = raw;
    }
  }
  if (!bestLag || bestRaw < 0.05) {
    return 0;
  }

  if (bestLag > minLag) {
    const before = scores[bestLag - 1];
    const after = scores[bestLag + 1];
    const denominator = before - 2 * bestScore + after;
    if (denominator < 0) {
      return bestLag + Math.max(-0.5, Math.min(0.5, (0.5 * (before - after)) / denominator));
    }
  }

  return bestLag;
};

export const trackBeats = (onset: Float32Array, period: number): number[] => {
  const n = onset.length;
  if (!n || period <= 0) {
    return [];
  }

  let mean = 0;
  for (let i = 0; i < n; i++) mean += onset[i];
  mean /= n;
  let variance = 0;
  for (let i = 0; i < n; i++) variance += (onset[i] - mean) ** 2;
  const std = Math.sqrt(variance / n);
  if (std <= 1e-9) {
    return [];
  }

  const near = Math.max(1, Math.round(period / 2));
  const far = Math.max(near, Math.round(period * 2));
  const penalty = new Float32Array(far + 1);
  for (let d = near; d <= far; d++) penalty[d] = TIGHTNESS * Math.log(d / period) ** 2;

  const score = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  let tail = 0;
  for (let t = 0; t < n; t++) {
    let best = 0;
    let bestIndex = -1;
    for (let d = near; d <= far && d <= t; d++) {
      const value = score[t - d] - penalty[d];
      if (value > best) {
        best = value;
        bestIndex = t - d;
      }
    }

    score[t] = onset[t] / std + best;
    back[t] = bestIndex;
    if (score[t] > score[tail]) {
      tail = t;
    }
  }

  const beats: number[] = [];
  for (let t = tail; t >= 0; t = back[t]) beats.push(t);

  return beats.reverse();
};

const nearestBeat = (beats: Float32Array, time: number) => {
  let lo = 0;
  let hi = beats.length - 1;
  if (hi < 0) {
    return Number.NaN;
  }

  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid] < time) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const after = beats[lo];
  const before = lo > 0 ? beats[lo - 1] : after;
  return Math.abs(before - time) <= Math.abs(after - time) ? before : after;
};

interface Candidate {
  frame: number;
  jump: number;
}

export const findDrops = (features: SongFeatures, period: number, beats: Float32Array): SongDrop[] => {
  const { hop, low, high, full } = features;
  const n = low.length;
  const frames = (seconds: number) => Math.max(1, Math.round(seconds / hop));
  const second = frames(1);
  const window = frames(JUMP_WINDOW_SECONDS);
  const recent = frames(JUMP_RECENT_SECONDS);
  const gap = frames(JUMP_GAP_SECONDS);
  const lead = frames(JUMP_LEAD_SECONDS);
  if (n < window * 2 + gap) {
    return [];
  }

  const lowSums = prefixSums(low);
  const highSums = prefixSums(high);
  const fullSums = prefixSums(full);
  const smoothLow = movingMean(lowSums, second >> 1);
  const smoothHigh = movingMean(highSums, second);
  const smoothFull = movingMean(fullSums, second >> 1);
  const reduced = percentile(smoothLow, LOUD_PERCENTILE) - REDUCED_DB;
  const range = percentile(smoothLow, 0.9) - percentile(smoothLow, 0.1);
  const threshold = Math.min(MAX_JUMP_DB, Math.max(MIN_JUMP_DB, range * 0.35));
  const fullMedian = percentile(smoothFull, 0.5);

  const candidates: Candidate[] = [];
  for (let t = window + gap; t + window <= n; t++) {
    const after = rangeMean(lowSums, t + lead, t + window);
    if (after < reduced) {
      continue;
    }

    const before = Math.max(rangeMean(lowSums, t - window, t - gap), rangeMean(lowSums, t - recent, t - gap));
    const jump = after - before;
    if (jump < threshold) {
      continue;
    }
    if (rangeMean(fullSums, t + lead, t + window) < fullMedian) {
      continue;
    }

    candidates.push({ frame: t, jump });
  }

  candidates.sort((a, b) => b.jump - a.jump);

  const spacing = frames(DROP_SPACING_SECONDS);
  const picked: Candidate[] = [];
  for (const candidate of candidates) {
    if (picked.every((other) => Math.abs(other.frame - candidate.frame) > spacing)) {
      picked.push(candidate);
    }
  }

  const riseWindow = frames(RISE_WINDOW_SECONDS);
  const rise = (t: number) => rangeMean(lowSums, t, t + riseWindow) - rangeMean(lowSums, t - riseWindow, t);
  const snap = (time: number, within: number) => {
    const beat = nearestBeat(beats, time);
    return Math.abs(beat - time) <= within ? beat : time;
  };
  const refine = frames(REFINE_SECONDS);
  const placed: (Candidate & { time: number })[] = [];
  for (const candidate of picked) {
    const from = Math.max(riseWindow, candidate.frame - refine);
    const to = Math.min(n - riseWindow, candidate.frame + refine);
    let best = 0;
    for (let t = from; t <= to; t++) best = Math.max(best, rise(t));
    if (best < threshold * MIN_HIT_SHARE) {
      continue;
    }

    let frame = candidate.frame;
    for (let t = from; t <= to; t++) {
      if (rise(t) >= best * 0.85) {
        frame = t;
        break;
      }
    }

    const time = snap(frame * hop, SNAP_SECONDS);
    placed.push({ time, frame: Math.round(time / hop), jump: candidate.jump });
  }

  placed.sort((a, b) => a.time - b.time);

  const beatSeconds = period > 0 ? period * hop : 0;
  const maxBuild = beatSeconds ? 32 * beatSeconds : FALLBACK_MAX_BUILD_SECONDS;
  const minBuild = beatSeconds ? 8 * beatSeconds : 4;
  const defaultBuild = beatSeconds ? 16 * beatSeconds : FALLBACK_BUILD_SECONDS;
  const hold = frames(SECTION_HOLD_SECONDS);

  const sectionEnd = (frame: number, limit: number, floor = reduced) => {
    for (let t = frame + second, below = 0; t < limit; t++) {
      if (smoothLow[t] < floor) {
        if (++below >= hold) {
          return (t - hold + 1) * hop;
        }
      } else {
        below = 0;
      }
    }

    return limit * hop;
  };

  const ends = placed.map((drop, index) =>
    sectionEnd(drop.frame, index + 1 < placed.length ? placed[index + 1].frame : n),
  );

  const drops: SongDrop[] = placed.map((drop, index) => {
    const lower = index > 0 ? Math.round(ends[index - 1] / hop) : 0;
    let start = drop.frame - second;
    while (start > lower && smoothLow[start] < reduced) start--;
    const stretch = Math.max(0, (drop.frame - start - 1) * hop);
    let buildStart = drop.time - Math.min(stretch, defaultBuild);

    if (stretch > minBuild) {
      const from = Math.max(lower, drop.frame - frames(Math.min(stretch, maxBuild)));
      const to = drop.frame - frames(minBuild);
      let minFrame = from;
      for (let t = from; t <= to; t++)
        if (smoothHigh[t] < smoothHigh[minFrame]) {
          minFrame = t;
        }
      let peak = -Infinity;
      for (let t = drop.frame - frames(3); t < drop.frame; t++) peak = Math.max(peak, smoothHigh[t]);
      if (peak - smoothHigh[minFrame] >= RISER_DB) {
        buildStart = minFrame * hop;
      }
    }

    return {
      kind: 'drop',
      time: drop.time,
      strength: Math.min(1, Math.max(0.5, 0.5 + (drop.jump - threshold) / (2 * threshold))),
      buildStart: Math.max(lower * hop, Math.min(drop.time, buildStart)),
      end: Math.max(drop.time, ends[index]),
    };
  });

  const step = (t: number, from: number, to: number) => {
    const afterFull = rangeMean(fullSums, from, to);
    const afterLow = rangeMean(lowSums, from, to);
    if (afterFull < fullMedian - SECTION_FULL_SLACK_DB || afterLow < reduced - SECTION_LOW_SLACK_DB) {
      return 0;
    }

    const lowJump = afterLow - rangeMean(lowSums, t - window, t - gap);
    const fullJump = afterFull - rangeMean(fullSums, t - window, t - gap);
    const highJump = rangeMean(highSums, from, to) - rangeMean(highSums, t - window, t - gap);
    if (lowJump < -1 || fullJump < -0.5 || highJump < -2) {
      return 0;
    }

    return Math.max(highJump, fullJump * 2, lowJump);
  };
  const sustain = frames(SECTION_SUSTAIN_SECONDS);
  const climb = (sums: Float64Array, t: number) =>
    rangeMean(sums, t + window, t + sustain) - rangeMean(sums, t + lead, t + window);
  const measures = [
    { sums: highSums, curve: smoothHigh, weight: 1 },
    { sums: fullSums, curve: smoothFull, weight: 2 },
    { sums: lowSums, curve: smoothLow, weight: 1 },
  ];
  const sectionCandidates: (Candidate & { sums: Float64Array; curve: Float32Array; level: number })[] = [];
  for (let t = window + gap; t + window <= n; t++) {
    const jump = step(t, t + lead, t + window);
    if (jump < SECTION_MIN_DB || step(t, t + window, t + sustain) < SECTION_MIN_DB * SECTION_SUSTAIN_SHARE) {
      continue;
    }

    const still = Math.max(climb(highSums, t), climb(fullSums, t) * 2, climb(lowSums, t));
    if (still > SECTION_CLIMB_DB) {
      continue;
    }

    let sums = highSums;
    let curve = smoothHigh;
    let level = 0;
    let strongest = -Infinity;
    for (const measure of measures) {
      const before = rangeMean(measure.sums, t - window, t - gap);
      const after = rangeMean(measure.sums, t + lead, t + window);
      if ((after - before) * measure.weight > strongest) {
        strongest = (after - before) * measure.weight;
        sums = measure.sums;
        curve = measure.curve;
        level = (before + after) / 2;
      }
    }

    sectionCandidates.push({ frame: t, jump, sums, curve, level });
  }

  sectionCandidates.sort((a, b) => b.jump - a.jump);

  const clear = (time: number) =>
    drops.every(
      (drop) => Math.abs(drop.time - time) > DROP_SPACING_SECONDS && (time < drop.buildStart || time > drop.time),
    );
  const focus = frames(SECTION_FOCUS_SECONDS);
  const sectionRefine = frames(SECTION_REFINE_SECONDS);
  const sharpen = (sums: Float64Array, frame: number) => {
    let at = frame;
    let best = -Infinity;
    for (let t = Math.max(focus, frame - sectionRefine); t <= Math.min(n - focus, frame + sectionRefine); t++) {
      const contrast = rangeMean(sums, t, t + focus) - rangeMean(sums, t - focus, t);
      if (contrast > best) {
        best = contrast;
        at = t;
      }
    }

    return at;
  };
  const sections: SongDrop[] = [];
  const fallbacks = new Map<SongDrop, { curve: Float32Array; level: number }>();
  for (const candidate of sectionCandidates) {
    const time = snap(sharpen(candidate.sums, candidate.frame) * hop, SECTION_SNAP_SECONDS);
    if (!clear(time) || sections.some((other) => Math.abs(other.time - time) <= DROP_SPACING_SECONDS)) {
      continue;
    }

    const share = Math.min(1, (candidate.jump - SECTION_MIN_DB) / (SECTION_MAX_DB - SECTION_MIN_DB));
    const section: SongDrop = {
      kind: 'section',
      time,
      strength: SECTION_MIN_STRENGTH + (SECTION_MAX_STRENGTH - SECTION_MIN_STRENGTH) * share,
      buildStart: time,
      end: time,
    };
    sections.push(section);
    fallbacks.set(section, { curve: candidate.curve, level: candidate.level });
  }

  const events = [...drops, ...sections].sort((a, b) => a.time - b.time);
  events.forEach((event, index) => {
    const next = events[index + 1];
    const frame = Math.round(event.time / hop);
    let limit = next ? Math.round((next.kind === 'drop' ? next.buildStart : next.time) / hop) : n;
    const fallback = fallbacks.get(event);
    if (fallback) {
      for (let t = frame + second, below = 0; t < limit; t++) {
        if (fallback.curve[t] < fallback.level) {
          if (++below >= hold) {
            limit = t - hold + 1;
            break;
          }
        } else {
          below = 0;
        }
      }
    }

    const floor = fallback ? reduced - SECTION_LOW_SLACK_DB : reduced;
    event.end = Math.max(event.time, sectionEnd(frame, limit, floor));
  });

  return events;
};

const songLevels = (features: SongFeatures): SongLevels => {
  const values = new Float32Array(Math.ceil(features.full.length / 2));
  let peak = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < values.length; i++) {
    values[i] = features.full[i * 2];
    if (values[i] > peak) {
      peak = values[i];
    }
  }

  return { hop: features.hop * 2, values, floor: peak - DYNAMIC_RANGE_DB };
};

export const analyzeFeatures = (features: SongFeatures, duration: number): SongMap => {
  const onset = onsetEnvelope(features.low, features.full);
  const period = estimatePeriod(onset, features.hop);
  const beats = Float32Array.from(trackBeats(onset, period), (frame) => frame * features.hop);
  return {
    duration,
    bpm: period ? 60 / (period * features.hop) : 0,
    beats,
    drops: findDrops(features, period, beats),
    levels: songLevels(features),
    hits: { times: new Float32Array(0), strengths: new Float32Array(0) },
  };
};

export const extractFeatures = (samples: Float32Array, sampleRate: number): SongFeatures => {
  const extractor = createExtractor(samples.length, sampleRate);
  extractRange(extractor, samples, 0, samples.length);

  return finishExtractor(extractor);
};

export const analyzeSong = (samples: Float32Array, sampleRate: number): SongMap => {
  const features = extractFeatures(samples, sampleRate);
  const finder = createDrumFinder(samples, sampleRate);
  while (stepDrumFinder(finder));
  const map = analyzeFeatures(features, samples.length / sampleRate);
  return { ...map, hits: toSongHits(finishDrumFinder(finder, sampleRate)) };
};

const TURN_MS = 4;

export const analyzeSongAsync = async (
  samples: Float32Array,
  sampleRate: number,
  signal?: AbortSignal,
): Promise<SongMap> => {
  let turnStart = performance.now();
  const pause = async (now = false) => {
    if (!now && performance.now() - turnStart < TURN_MS) {
      return;
    }

    await yieldToPage(signal);
    turnStart = performance.now();
  };
  const extractor = createExtractor(samples.length, sampleRate);
  const chunk = Math.round(sampleRate * CHUNK_SECONDS);
  for (let from = 0; from < samples.length; from += chunk) {
    extractRange(extractor, samples, from, Math.min(samples.length, from + chunk));
    await pause();
  }

  const features = finishExtractor(extractor);
  const finder = createDrumFinder(samples, sampleRate);
  while (stepDrumFinder(finder)) await pause();
  await pause(true);
  const map = analyzeFeatures(features, samples.length / sampleRate);
  await pause(true);

  return { ...map, hits: toSongHits(finishDrumFinder(finder, sampleRate)) };
};

export const createPlaybackClock = (): PlaybackClock => ({ media: Number.NaN, wall: 0 });

export const readPlaybackClock = (clock: PlaybackClock, mediaTime: number, rate: number, now: number) => {
  if (mediaTime !== clock.media) {
    clock.media = mediaTime;
    clock.wall = now;

    return mediaTime;
  }

  return mediaTime + Math.min(MAX_EXTRAPOLATION_SECONDS, Math.max(0, (now - clock.wall) / 1000)) * rate;
};

export const createSongCueState = (): SongCueState => ({
  previous: Number.NaN,
  fired: Number.NaN,
  cues: { dropFired: false, dropStrength: 0, build: 0, lift: 0 },
});

export const readSongCues = (map: SongMap, state: SongCueState, time: number, hold = false): SongCues => {
  const cues = state.cues;
  cues.dropFired = false;
  cues.dropStrength = 0;
  cues.build = 0;
  cues.lift = 0;
  const previous = state.previous;
  state.previous = time;
  const step = time - previous;
  const continuous = step > 0 && step < MAX_CUE_STEP_SECONDS;

  for (const drop of map.drops) {
    if (continuous && !hold && previous < drop.time && time >= drop.time && drop.time !== state.fired) {
      state.fired = drop.time;
      cues.dropFired = true;
      cues.dropStrength = Math.max(cues.dropStrength, drop.strength);
    }
    if (time >= drop.buildStart && time < drop.time) {
      const progress = (time - drop.buildStart) / Math.max(0.001, drop.time - drop.buildStart);
      cues.build = Math.max(cues.build, progress ** 1.5);
    }
    if (time >= drop.time && time < drop.end) {
      cues.lift = Math.max(cues.lift, Math.min(1, (drop.end - time) / LIFT_FADE_SECONDS));
    }
  }

  return cues;
};
