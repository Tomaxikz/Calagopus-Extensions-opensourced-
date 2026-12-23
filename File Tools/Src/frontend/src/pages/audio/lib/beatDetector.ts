import { valueAt } from './median.ts';

export const ONSET_BANDS = [
  ['kick', 35, 160, 120],
  ['snare', 180, 3500, 110],
  ['hat', 6000, 14000, 70],
] as const;

const KICK = 0;
const HISTORY = 96;
const REFERENCE_FRAMES = 3;
const FLOOR_DB = -100;
const RANGE_DB = 50;
const THRESHOLD_K = 3;
const REARM_K = 0.8;
const MIN_SIGMA = 0.5;
const WARMUP_FRAMES = 4;
const GAP_RESET_MS = 150;
const ENVELOPE_STEP_MS = 10;
const ENVELOPE_LENGTH = 600;
const MIN_LAG = 30;
const MAX_LAG = 100;
const TEMPO_EVERY_MS = 500;
const LOCK_CONFIDENCE = 0.2;
const ASSIST_CONFIDENCE = 0.3;
const ASSIST_STREAK = 4;
const ASSIST_WINDOW = 0.15;
const ASSIST_SCALE = 0.5;
const STRONG_ONSET = 0.6;
const MIN_EXCESS_DB = 3;
const RETRIGGER_AFTER_MS = 800;
const SUSTAIN_FRAMES = 12;
const DIP_FRAMES = 3;
const RETRIGGER_RISE_DB = 6;
const RETRIGGER_DIP_DB = 4;
const RETRIGGER_RETURN_DB = 2;
const RETRIGGER_FLOOR_DB = -70;

export interface BeatFrame {
  kick: number;
  snare: number;
  hat: number;
  assisted: boolean;
  bpm: number;
  confidence: number;
}

interface BandState {
  start: number;
  end: number;
  history: Float32Array;
  head: number;
  count: number;
  armed: boolean;
  lastOnset: number;
  lastFluxOnset: number;
  level: number;
  average: number;
  levels: Float32Array;
  levelHead: number;
  levelCount: number;
}

export interface BeatDetectorState {
  binCount: number;
  sampleRate: number;
  recent: Float32Array[];
  recentHead: number;
  bands: BandState[];
  scratch: Float32Array;
  frames: number;
  lastTime: number;
  envelope: Float32Array;
  envelopeHead: number;
  envelopeFilled: number;
  envelopeTime: number;
  envelopeAccumulator: number;
  lastTempoAt: number;
  period: number;
  confidence: number;
  anchor: number;
  consumedBeat: number;
  streak: number;
  misses: number;
  frame: BeatFrame;
}

const createBand = (): BandState => ({
  start: 0,
  end: 0,
  history: new Float32Array(HISTORY),
  head: 0,
  count: 0,
  armed: true,
  lastOnset: -Infinity,
  lastFluxOnset: -Infinity,
  level: FLOOR_DB,
  average: FLOOR_DB,
  levels: new Float32Array(SUSTAIN_FRAMES),
  levelHead: 0,
  levelCount: 0,
});

export const createBeatDetector = (): BeatDetectorState => ({
  binCount: 0,
  sampleRate: 0,
  recent: [],
  recentHead: 0,
  bands: ONSET_BANDS.map(createBand),
  scratch: new Float32Array(HISTORY),
  frames: 0,
  lastTime: -Infinity,
  envelope: new Float32Array(ENVELOPE_LENGTH),
  envelopeHead: 0,
  envelopeFilled: 0,
  envelopeTime: -1,
  envelopeAccumulator: 0,
  lastTempoAt: -Infinity,
  period: 0,
  confidence: 0,
  anchor: -Infinity,
  consumedBeat: -Infinity,
  streak: 0,
  misses: 0,
  frame: { kick: 0, snare: 0, hat: 0, assisted: false, bpm: 0, confidence: 0 },
});

export const resetBeatDetector = (state: BeatDetectorState, keepTempo = true): void => {
  state.frames = 0;
  state.lastTime = -Infinity;
  state.envelopeTime = -1;
  state.envelopeAccumulator = 0;
  state.anchor = -Infinity;
  state.consumedBeat = -Infinity;
  state.streak = 0;
  state.misses = 0;
  for (const band of state.bands) {
    band.count = 0;
    band.head = 0;
    band.armed = true;
    band.lastOnset = -Infinity;
    band.lastFluxOnset = -Infinity;
    band.levelCount = 0;
    band.levelHead = 0;
  }
  if (!keepTempo) {
    state.envelope.fill(0);
    state.envelopeHead = 0;
    state.envelopeFilled = 0;
    state.period = 0;
    state.confidence = 0;
    state.lastTempoAt = -Infinity;
  }
};

const configure = (state: BeatDetectorState, binCount: number, sampleRate: number) => {
  const width = sampleRate / 2 / binCount;
  state.binCount = binCount;
  state.sampleRate = sampleRate;
  state.recent = Array.from({ length: REFERENCE_FRAMES }, () => new Float32Array(binCount).fill(FLOOR_DB));
  state.recentHead = 0;
  ONSET_BANDS.forEach(([, low, high], index) => {
    const band = state.bands[index];
    const nyquist = sampleRate / 2;
    const top = Math.min(high, nyquist * 0.95);
    band.start = Math.min(binCount - 1, Math.max(1, Math.round(low / width)));
    band.end = Math.min(binCount - 1, Math.max(band.start, Math.round(top / width)));
  });
  resetBeatDetector(state, false);
};

const STATS: [number, number] = [0, MIN_SIGMA];

const robustStats = (band: BandState, scratch: Float32Array): [number, number] => {
  const count = band.count;
  STATS[0] = 0;
  STATS[1] = MIN_SIGMA;
  if (count === 0) {
    return STATS;
  }

  for (let i = 0; i < count; i++) scratch[i] = band.history[i];
  const median = valueAt(scratch, count, count >> 1);
  for (let i = 0; i < count; i++) scratch[i] = Math.abs(scratch[i] - median);
  STATS[0] = median;
  STATS[1] = Math.max(MIN_SIGMA, valueAt(scratch, count, count >> 1) * 1.4826);

  return STATS;
};

const pushHistory = (band: BandState, value: number) => {
  band.history[band.head] = value;
  band.head = (band.head + 1) % HISTORY;
  if (band.count < HISTORY) {
    band.count++;
  }
};

const bandFlux = (state: BeatDetectorState, band: BandState, spectrum: Float32Array): number => {
  let peak = FLOOR_DB;
  let sum = 0;
  for (let i = band.start; i <= band.end; i++) {
    const value = Math.max(FLOOR_DB, spectrum[i]);
    if (value > peak) {
      peak = value;
    }
    sum += value;
  }

  band.level = sum / (band.end - band.start + 1);
  const floor = Math.max(FLOOR_DB, peak - RANGE_DB);
  let flux = 0;
  for (let i = band.start; i <= band.end; i++) {
    const current = Math.max(floor, spectrum[i]);
    let previous = floor;
    for (let r = 0; r < state.recent.length; r++) {
      const reference = state.recent[r];
      const value = Math.max(reference[i], reference[i - 1], i + 1 < reference.length ? reference[i + 1] : FLOOR_DB);
      if (value > previous) {
        previous = value;
      }
    }
    if (current > previous) {
      flux += current - previous;
    }
  }

  return flux / (band.end - band.start + 1);
};

const levelAgo = (band: BandState, framesAgo: number) =>
  band.levels[(band.levelHead - framesAgo + SUSTAIN_FRAMES * 2) % SUSTAIN_FRAMES];

export const retriggerRise = (band: BandState, scratch: Float32Array): number => {
  if (band.levelCount < SUSTAIN_FRAMES) {
    return 0;
  }

  for (let i = 0; i < SUSTAIN_FRAMES; i++) scratch[i] = band.levels[i];
  const sustain = valueAt(scratch, SUSTAIN_FRAMES, SUSTAIN_FRAMES >> 1);
  if (sustain < RETRIGGER_FLOOR_DB || band.level < sustain - RETRIGGER_RETURN_DB) {
    return 0;
  }

  let dip = Infinity;
  for (let ago = 1; ago <= DIP_FRAMES; ago++) dip = Math.min(dip, levelAgo(band, ago));
  if (dip > sustain - RETRIGGER_DIP_DB) {
    return 0;
  }

  const rise = band.level - dip;
  return rise >= RETRIGGER_RISE_DB ? rise : 0;
};

const pushLevel = (band: BandState) => {
  band.levels[band.levelHead] = band.level;
  band.levelHead = (band.levelHead + 1) % SUSTAIN_FRAMES;
  if (band.levelCount < SUSTAIN_FRAMES) {
    band.levelCount++;
  }
};

const recordEnvelope = (state: BeatDetectorState, now: number, value: number) => {
  if (state.envelopeTime < 0) {
    state.envelopeTime = now;
  }
  state.envelopeAccumulator = Math.max(state.envelopeAccumulator, value);
  while (now - state.envelopeTime >= ENVELOPE_STEP_MS) {
    state.envelope[state.envelopeHead] = state.envelopeAccumulator;
    state.envelopeHead = (state.envelopeHead + 1) % ENVELOPE_LENGTH;
    if (state.envelopeFilled < ENVELOPE_LENGTH) {
      state.envelopeFilled++;
    }
    state.envelopeAccumulator = 0;
    state.envelopeTime += ENVELOPE_STEP_MS;
  }
};

const envelopeAt = (state: BeatDetectorState, index: number) =>
  state.envelope[(state.envelopeHead - state.envelopeFilled + index + ENVELOPE_LENGTH * 2) % ENVELOPE_LENGTH];

const CENTERED = new Float64Array(ENVELOPE_LENGTH);

const tempoPrior = (lag: number) => {
  const bpm = 60000 / (lag * ENVELOPE_STEP_MS);
  const octaves = Math.log2(bpm / 120);
  return Math.exp(-0.5 * (octaves / 0.9) ** 2);
};

export const estimateTempo = (state: BeatDetectorState): void => {
  const length = state.envelopeFilled;
  if (length < MAX_LAG * 3) {
    return;
  }

  let mean = 0;
  for (let i = 0; i < length; i++) mean += envelopeAt(state, i);
  mean /= length;
  const centered = CENTERED;
  let energy = 0;
  for (let i = 0; i < length; i++) {
    const value = envelopeAt(state, i) - mean;
    centered[i] = value;
    energy += value * value;
  }
  if (energy <= 1e-6) {
    state.confidence = 0;
    return;
  }

  let bestLag = 0;
  let bestScore = 0;
  let bestRaw = 0;
  let previousScore = 0;
  let scoreBefore = 0;
  let scoreAfter = 0;
  for (let lag = MIN_LAG; lag <= MAX_LAG; lag++) {
    let sum = 0;
    for (let i = lag; i < length; i++) sum += centered[i] * centered[i - lag];
    const raw = sum / energy;
    const score = raw * tempoPrior(lag);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
      bestRaw = raw;
      scoreBefore = previousScore;
      scoreAfter = Number.NaN;
    } else if (lag === bestLag + 1) {
      scoreAfter = score;
    }

    previousScore = score;
  }
  if (!bestLag) {
    state.confidence = 0;
    return;
  }

  let refined = bestLag;
  if (Number.isFinite(scoreAfter) && bestLag > MIN_LAG) {
    const denominator = scoreBefore - 2 * bestScore + scoreAfter;
    if (denominator < 0) {
      refined += Math.max(-0.5, Math.min(0.5, (0.5 * (scoreBefore - scoreAfter)) / denominator));
    }
  }

  const period = refined * ENVELOPE_STEP_MS;
  const confidence = Math.max(0, Math.min(1, bestRaw * ((length - bestLag) / length)));
  if (state.period && Math.abs(period - state.period) / state.period < 0.04) {
    state.period += (period - state.period) * 0.3;
  } else if (confidence > state.confidence * 0.8 || !state.period) {
    state.period = period;
    state.anchor = -Infinity;
  }

  state.confidence += (confidence - state.confidence) * 0.4;
};

const nearestBeat = (state: BeatDetectorState, time: number) => {
  const beats = Math.round((time - state.anchor) / state.period);
  return state.anchor + beats * state.period;
};

export const analyzeBeats = (
  state: BeatDetectorState,
  spectrum: Float32Array,
  sampleRate: number,
  now: number,
): BeatFrame => {
  if (state.binCount !== spectrum.length || state.sampleRate !== sampleRate) {
    configure(state, spectrum.length, sampleRate);
  }
  const frame = state.frame;
  frame.kick = 0;
  frame.snare = 0;
  frame.hat = 0;
  frame.assisted = false;

  if (now - state.lastTime > GAP_RESET_MS) {
    resetBeatDetector(state);
  }
  state.lastTime = now;

  let silent = true;
  for (let i = 1; i < spectrum.length; i++) {
    if (spectrum[i] > -90) {
      silent = false;
      break;
    }
  }

  const anchored = state.period > 0 && Number.isFinite(state.anchor);
  const target = anchored ? nearestBeat(state, now) : 0;
  const assist =
    anchored &&
    state.confidence > ASSIST_CONFIDENCE &&
    state.streak >= ASSIST_STREAK &&
    Math.abs(now - target) <= state.period * ASSIST_WINDOW &&
    Math.abs(target - state.consumedBeat) > state.period * 0.5;

  let envelopeValue = 0;
  for (let index = 0; index < state.bands.length; index++) {
    const band = state.bands[index];
    const flux = silent || state.frames < REFERENCE_FRAMES ? 0 : bandFlux(state, band, spectrum);
    band.average += (band.level - band.average) * 0.01;
    const [median, sigma] = robustStats(band, state.scratch);
    const score = (flux - median) / sigma;
    const fluxDeaf = now - band.lastFluxOnset > RETRIGGER_AFTER_MS;
    const retrigger = index === KICK && !silent && fluxDeaf ? retriggerRise(band, state.scratch) : 0;
    if (index !== 2) {
      envelopeValue += Math.max(0, flux - median) * (index === KICK ? 1 : 0.5);
    }
    envelopeValue += retrigger * 0.5;

    const ready = state.frames >= WARMUP_FRAMES && band.count >= 12;
    if (score < REARM_K) {
      band.armed = true;
    }
    const strong = score > THRESHOLD_K && flux - median > MIN_EXCESS_DB;
    const assisted =
      index === KICK && assist && score > THRESHOLD_K * ASSIST_SCALE && flux - median > MIN_EXCESS_DB * ASSIST_SCALE;
    const retriggered = retrigger > 0;
    if (ready && band.armed && (strong || assisted || retriggered) && now - band.lastOnset > ONSET_BANDS[index][3]) {
      band.armed = false;
      band.lastOnset = now;
      if (strong || assisted) {
        band.lastFluxOnset = now;
      }
      const fluxStrength = 0.3 + (flux - median - MIN_EXCESS_DB) / 15;
      const retriggerStrength = 0.3 + (retrigger - RETRIGGER_RISE_DB) / 12;
      const strength = Math.min(
        1,
        Math.max(0.3, strong || assisted ? fluxStrength : 0, retriggered ? retriggerStrength : 0),
      );
      if (index === KICK) {
        frame.assisted = !strong && !retriggered;
      }
      if (index === KICK) {
        frame.kick = strength;
      } else if (index === 1) {
        frame.snare = strength;
      } else {
        frame.hat = strength;
      }
    }

    pushHistory(band, flux);
    if (!silent) {
      pushLevel(band);
    }
  }

  const slot = state.recent[state.recentHead];
  state.recentHead = (state.recentHead + 1) % REFERENCE_FRAMES;
  for (let i = 0; i < spectrum.length; i++) slot[i] = Math.max(FLOOR_DB, spectrum[i]);
  state.frames++;

  recordEnvelope(state, now, envelopeValue);
  if (now - state.lastTempoAt > TEMPO_EVERY_MS) {
    state.lastTempoAt = now;
    estimateTempo(state);
  }

  const locked = state.period > 0 && state.confidence > LOCK_CONFIDENCE;
  if (frame.kick) {
    if (locked && Number.isFinite(state.anchor)) {
      const offset = now - nearestBeat(state, now);
      const beat = now - offset;
      if (Math.abs(offset) <= state.period * 0.2) {
        state.anchor += offset * 0.25;
        state.streak++;
        state.misses = 0;
        if (Math.abs(beat - state.consumedBeat) < state.period * 0.5) {
          frame.kick = 0;
        }
        state.consumedBeat = beat;
      } else {
        state.streak = 0;
        state.misses++;
        if (frame.kick >= STRONG_ONSET || state.misses >= 2) {
          state.anchor = now;
          state.consumedBeat = now;
          state.misses = 0;
        } else {
          frame.kick = 0;
        }
      }
    } else {
      state.anchor = now;
      state.consumedBeat = now;
      state.streak = 0;
    }
  }

  frame.bpm = state.period ? 60000 / state.period : 0;
  frame.confidence = state.confidence;

  return frame;
};
