import { sortFew, swapInOrder, valueAt } from './median.ts';

const FLOOR_DB = -100;
const REFERENCE_FRAMES = 3;
const PEAK_SECONDS = 5.5;
const KNEE = 0.1;
const HISTORY = 96;
const STAND_OUT = 3.5;
const MIN_RISE_DB = 3;
const HIT_AT = 0.5;
const HIT_GAP_MS = 110;
const WARMUP_FRAMES = 30;
const FLATTEN_RADIUS = 6;
const SNARE_WEIGHT = 0.6;
const SUSTAIN_FRAMES = 12;
const REHIT_AFTER_MS = 800;
const REHIT_HEADROOM_DB = 12;
const LOUDEST_FALL_DB_PER_SECOND = 2;

interface Band {
  low: number;
  high: number;
  start: number;
  end: number;
  peak: number;
  history: Float32Array;
  head: number;
  count: number;
}

export interface HitState {
  binCount: number;
  sampleRate: number;
  kick: Band;
  mid: Band;
  high: Band;
  recent: Float32Array[];
  spare: Float32Array | null;
  window: Float32Array;
  frames: number;
  levels: Float32Array;
  levelCount: number;
  rehitPeak: number;
  loudest: number;
  elapsed: number;
  lastKickAt: number;
  sorted: Float32Array;
  lastStrength: number;
  beforeStrength: number;
  lastHitAt: number;
}

const band = (low: number, high: number): Band => ({
  low,
  high,
  start: 0,
  end: 0,
  peak: 0,
  history: new Float32Array(HISTORY),
  head: 0,
  count: 0,
});

export const createHitState = (): HitState => ({
  binCount: 0,
  sampleRate: 0,
  kick: band(35, 160),
  mid: band(1000, 4000),
  high: band(5000, 14000),
  recent: [],
  spare: null,
  window: new Float32Array(FLATTEN_RADIUS * 2 + 1),
  frames: 0,
  levels: new Float32Array(SUSTAIN_FRAMES),
  levelCount: 0,
  rehitPeak: 0,
  loudest: FLOOR_DB,
  elapsed: 0,
  lastKickAt: Number.NEGATIVE_INFINITY,
  sorted: new Float32Array(HISTORY),
  lastStrength: 0,
  beforeStrength: 0,
  lastHitAt: -Infinity,
});

const configure = (state: HitState, binCount: number, sampleRate: number) => {
  const width = sampleRate / 2 / binCount;
  for (const item of [state.kick, state.mid, state.high]) {
    item.start = Math.min(binCount - 1, Math.max(1, Math.round(item.low / width)));
    item.end = Math.min(
      binCount - 1,
      Math.max(item.start, Math.round(Math.min(item.high, sampleRate * 0.475) / width)),
    );
    item.peak = 0;
    item.count = 0;
    item.head = 0;
  }

  state.binCount = binCount;
  state.sampleRate = sampleRate;
  state.recent = [];
  state.spare = null;
  state.frames = 0;
  state.levelCount = 0;
  state.rehitPeak = 0;
  state.loudest = FLOOR_DB;
  state.elapsed = 0;
  state.lastKickAt = Number.NEGATIVE_INFINITY;
};

const flatten = (state: HitState, spectrum: Float32Array, out: Float32Array) => {
  const window = state.window;
  const size = FLATTEN_RADIUS * 2 + 1;
  const last = spectrum.length - 1;
  for (let i = 0; i < out.length; i++) out[i] = Math.max(FLOOR_DB, spectrum[i]);
  for (const item of [state.mid, state.high]) {
    let sliding = false;
    for (let i = item.start; i <= item.end; i++) {
      if (i - FLATTEN_RADIUS < 0 || i + FLATTEN_RADIUS > last) {
        let count = 0;
        for (let j = Math.max(0, i - FLATTEN_RADIUS); j <= Math.min(last, i + FLATTEN_RADIUS); j++) {
          window[count++] = Math.max(FLOOR_DB, spectrum[j]);
        }

        sortFew(window, 0, count);
        out[i] = window[count >> 1];
        sliding = false;
        continue;
      }

      if (sliding) {
        swapInOrder(
          window,
          0,
          size,
          Math.fround(Math.max(FLOOR_DB, spectrum[i - FLATTEN_RADIUS - 1])),
          Math.max(FLOOR_DB, spectrum[i + FLATTEN_RADIUS]),
        );
      } else {
        for (let j = 0; j < size; j++) window[j] = Math.max(FLOOR_DB, spectrum[i - FLATTEN_RADIUS + j]);
        sortFew(window, 0, size);
        sliding = true;
      }

      out[i] = window[FLATTEN_RADIUS];
    }
  }
};

const rise = (state: HitState, item: Band, current: Float32Array) => {
  let total = 0;
  for (let i = item.start; i <= item.end; i++) {
    let previous = FLOOR_DB;
    for (let r = 0; r < state.recent.length; r++) {
      const value = state.recent[r][i];
      if (value > previous) {
        previous = value;
      }
    }
    if (current[i] > previous) {
      total += current[i] - previous;
    }
  }

  return total / (item.end - item.start + 1);
};

const standsOut = (state: HitState, item: Band, value: number) => {
  let result = false;
  if (item.count >= 24) {
    const view = state.sorted;
    const count = item.count;
    for (let i = 0; i < count; i++) view[i] = item.history[i];
    const median = valueAt(view, count, count >> 1);
    for (let i = 0; i < count; i++) view[i] = Math.abs(view[i] - median);
    const sigma = Math.max(0.3, valueAt(view, count, count >> 1) * 1.4826);
    result = value - median >= MIN_RISE_DB && (value - median) / sigma >= STAND_OUT;
  }

  item.history[item.head] = value;
  item.head = (item.head + 1) % HISTORY;
  if (item.count < HISTORY) {
    item.count++;
  }

  return result;
};

const share = (value: number, peak: number, minimum: number) =>
  peak > minimum ? Math.min(1, Math.max(0, (value / peak - KNEE) / (1 - KNEE))) : 0;

const rehit = (state: HitState, current: Float32Array, dtMs: number) => {
  const { kick } = state;
  let sum = 0;
  for (let i = kick.start; i <= kick.end; i++) sum += current[i];
  const level = sum / (kick.end - kick.start + 1);
  state.loudest = Math.max(level, state.loudest - (LOUDEST_FALL_DB_PER_SECOND * dtMs) / 1000);
  let result = 0;
  const kicksMissing = state.elapsed - state.lastKickAt > REHIT_AFTER_MS;
  if (kicksMissing && level >= state.loudest - REHIT_HEADROOM_DB && state.levelCount >= SUSTAIN_FRAMES) {
    const sorted = state.sorted;
    for (let i = 0; i < SUSTAIN_FRAMES; i++) sorted[i] = state.levels[i];
    const sustain = valueAt(sorted, SUSTAIN_FRAMES, SUSTAIN_FRAMES >> 1);
    const last = (ago: number) => state.levels[(state.levelCount - ago) % SUSTAIN_FRAMES];
    const dip = Math.min(last(1), last(2), last(3));
    if (sustain > -70 && level >= sustain - 2 && dip <= sustain - 4 && level - dip >= 6) {
      result = level - dip;
    }
  }

  state.levels[state.levelCount % SUSTAIN_FRAMES] = level;
  state.levelCount++;

  return result;
};

export function measureHits(state: HitState, spectrum: Float32Array, sampleRate: number, dtMs: number): number {
  if (state.binCount !== spectrum.length || state.sampleRate !== sampleRate) {
    configure(state, spectrum.length, sampleRate);
  }
  const current = state.spare ?? new Float32Array(spectrum.length);
  flatten(state, spectrum, current);
  const fade = Math.exp(-dtMs / 1000 / PEAK_SECONDS);
  state.elapsed += dtMs;
  const rehitRise = rehit(state, current, dtMs);
  state.rehitPeak = Math.max(rehitRise, state.rehitPeak * fade);

  let strength = 0;
  if (state.recent.length === REFERENCE_FRAMES) {
    const kickRise = rise(state, state.kick, current);
    const midRise = rise(state, state.mid, current);
    const highRise = rise(state, state.high, current);
    state.kick.peak = Math.max(kickRise, state.kick.peak * fade);
    state.mid.peak = Math.max(midRise, state.mid.peak * fade);
    state.high.peak = Math.max(highRise, state.high.peak * fade);
    const kickHit = standsOut(state, state.kick, kickRise);
    const midHit = standsOut(state, state.mid, midRise);
    const highHit = standsOut(state, state.high, highRise);
    if (state.frames >= WARMUP_FRAMES) {
      const heard = kickHit ? share(kickRise, state.kick.peak, 0.5) : 0;
      if (heard >= HIT_AT) {
        state.lastKickAt = state.elapsed;
      }
      const kick = Math.max(heard, rehitRise ? share(rehitRise, state.rehitPeak, 3) : 0);
      const snare =
        midHit && highHit ? Math.min(share(midRise, state.mid.peak, 0.5), share(highRise, state.high.peak, 0.5)) : 0;
      strength = Math.max(kick, snare * SNARE_WEIGHT);
    }
  }

  state.recent.push(current);
  state.spare = state.recent.length > REFERENCE_FRAMES ? (state.recent.shift() as Float32Array) : null;
  state.frames++;

  return strength;
}

export function pickHit(state: HitState, strength: number, now: number): number {
  const peak = state.lastStrength;
  const rising = peak >= state.beforeStrength;
  state.beforeStrength = peak;
  state.lastStrength = strength;
  if (peak < HIT_AT || !rising || strength >= peak || now - state.lastHitAt < HIT_GAP_MS) {
    return 0;
  }

  state.lastHitAt = now;

  return peak;
}
