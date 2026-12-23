import type { SongCues } from './songMap.ts';

export const MOTION_BANDS = [
  ['sub', 20, 60],
  ['bass', 60, 250],
  ['lowMid', 250, 800],
  ['mid', 800, 2500],
  ['high', 2500, 6000],
  ['air', 6000, 14000],
] as const;

export type BandName = (typeof MOTION_BANDS)[number][0];

export interface MotionFeatures {
  bands: Record<BandName, number>;
  energy: number;
  centroid: number;
  build: number;
  snare: number;
  hat: number;
  drop: number;
  dropFired: boolean;
  lift: number;
}

export interface MotionState {
  binRanges: Int32Array | null;
  binOctaves: Float32Array;
  binCount: number;
  sampleRate: number;
  raw: Float32Array;
  levels: Float32Array;
  peaks: Float32Array;
  averages: Float32Array;
  shortLoudness: number;
  longLoudness: number;
  quietSince: number;
  lastQuietAt: number;
  lastDropAt: number;
  lastSnareAt: number;
  lastHatAt: number;
  startedAt: number;
  build: number;
  dropDecay: number;
  lift: number;
  features: MotionFeatures;
}

const FRAME_MS = 1000 / 60;
const LOW_MID = 2;
const MID = 3;
const HIGH = 4;
const AIR = 5;
const DROP_COOLDOWN_MS = 8000;
const DROP_LOOKBACK_MS = 9000;
const WARMUP_MS = 4000;
const LEVEL_ATTACK = 0.7;
const LEVEL_RELEASE = 0.18;
const CENTROID_RATE = 0.35;

const rate = (value: number, dtMs: number) => 1 - (1 - value) ** (dtMs / FRAME_MS);

export const createMotionState = (): MotionState => ({
  binRanges: null,
  binOctaves: new Float32Array(0),
  binCount: 0,
  sampleRate: 0,
  raw: new Float32Array(MOTION_BANDS.length),
  levels: new Float32Array(MOTION_BANDS.length),
  peaks: new Float32Array(MOTION_BANDS.length).fill(0.2),
  averages: new Float32Array(MOTION_BANDS.length),
  shortLoudness: 0,
  longLoudness: 0,
  quietSince: 0,
  lastQuietAt: -Infinity,
  lastDropAt: -Infinity,
  lastSnareAt: -Infinity,
  lastHatAt: -Infinity,
  startedAt: -1,
  build: 0,
  dropDecay: 0,
  lift: 0,
  features: {
    bands: { sub: 0, bass: 0, lowMid: 0, mid: 0, high: 0, air: 0 },
    energy: 0,
    centroid: 0,
    build: 0,
    snare: 0,
    hat: 0,
    drop: 0,
    dropFired: false,
    lift: 0,
  },
});

const buildRanges = (state: MotionState, binCount: number, sampleRate: number) => {
  const width = sampleRate / 2 / binCount;
  const ranges = new Int32Array(MOTION_BANDS.length * 2);
  MOTION_BANDS.forEach(([, low, high], index) => {
    const start = Math.min(binCount - 1, Math.max(1, Math.ceil(low / width)));
    ranges[index * 2] = start;
    ranges[index * 2 + 1] = Math.min(binCount - 1, Math.max(start, Math.floor(high / width)));
  });
  state.binRanges = ranges;
  state.binOctaves = Float32Array.from({ length: binCount }, (_, i) => Math.log2(1 + i * width));
  state.binCount = binCount;
  state.sampleRate = sampleRate;
};

export const analyzeMotion = (
  state: MotionState,
  spectrum: Float32Array,
  sampleRate: number,
  now: number,
  dtMs: number,
  onsets?: { snare: number; hat: number },
  cues?: SongCues | null,
): MotionFeatures => {
  const binCount = spectrum.length;
  if (!state.binRanges || state.binCount !== binCount || state.sampleRate !== sampleRate) {
    buildRanges(state, binCount, sampleRate);
  }

  const ranges = state.binRanges as Int32Array;
  const features = state.features;
  const octaves = state.binOctaves;

  let weighted = 0;
  let magnitude = 0;
  for (let i = 1; i < binCount; i++) {
    const value = spectrum[i];
    weighted += value * octaves[i];
    magnitude += value;
  }

  const centroidLog = magnitude > 0 ? weighted / magnitude : 0;
  const centroid = Math.min(1, Math.max(0, (centroidLog - Math.log2(200)) / (Math.log2(8000) - Math.log2(200))));
  features.centroid += (centroid - features.centroid) * rate(CENTROID_RATE, dtMs);

  const peakDecay = (1 - 0.003) ** (dtMs / FRAME_MS);
  const averageRate = rate(0.06, dtMs);
  const attack = rate(LEVEL_ATTACK, dtMs);
  const release = rate(LEVEL_RELEASE, dtMs);
  let total = 0;
  for (let band = 0; band < MOTION_BANDS.length; band++) {
    const start = ranges[band * 2];
    const end = ranges[band * 2 + 1];
    let sum = 0;
    for (let i = start; i <= end; i++) sum += spectrum[i];
    const value = sum / (end - start + 1) / 255;
    state.raw[band] = value;
    const level = state.levels[band];
    state.levels[band] = level + (value - level) * (value > level ? attack : release);
    state.peaks[band] = Math.max(state.peaks[band] * peakDecay, state.levels[band], 0.08);
    total += state.levels[band];
  }

  const snareLevel = (state.raw[LOW_MID] + state.raw[MID]) / 2;
  const snareAverage = (state.averages[LOW_MID] + state.averages[MID]) / 2;
  const hatLevel = (state.raw[HIGH] + state.raw[AIR]) / 2;
  const hatAverage = (state.averages[HIGH] + state.averages[AIR]) / 2;

  const snareHit = onsets
    ? onsets.snare > 0
    : snareLevel - snareAverage > Math.max(0.06, snareAverage * 0.22) &&
      now - state.lastSnareAt > 110 &&
      snareLevel > 0.12;

  const hatHit = onsets
    ? onsets.hat > 0
    : hatLevel - hatAverage > Math.max(0.05, hatAverage * 0.3) && now - state.lastHatAt > 70 && hatLevel > 0.08;
  if (snareHit) {
    state.lastSnareAt = now;
  }
  if (hatHit) {
    state.lastHatAt = now;
  }
  const hitDecay = (1 - 0.18) ** (dtMs / FRAME_MS);
  const snareValue = onsets ? onsets.snare : Math.min(1, (snareLevel - snareAverage) * 4);
  const hatValue = onsets ? onsets.hat : Math.min(1, (hatLevel - hatAverage) * 5);
  features.snare = snareHit ? Math.max(snareValue, features.snare * hitDecay) : features.snare * hitDecay;
  features.hat = hatHit ? Math.max(hatValue, features.hat * hitDecay) : features.hat * hitDecay;

  for (let band = 0; band < MOTION_BANDS.length; band++) {
    state.averages[band] += (state.raw[band] - state.averages[band]) * averageRate;
    features.bands[MOTION_BANDS[band][0]] = Math.min(1, state.levels[band] / state.peaks[band]);
  }

  const loudness = total / MOTION_BANDS.length;
  features.energy = Math.min(1, loudness * 2.2);
  if (state.startedAt < 0) {
    state.startedAt = now;
    state.shortLoudness = loudness;
    state.longLoudness = loudness;
  }

  const warm = now - state.startedAt > WARMUP_MS;
  state.shortLoudness += (loudness - state.shortLoudness) * rate(0.12, dtMs);
  state.longLoudness += (loudness - state.longLoudness) * rate(0.006, dtMs);

  const quiet = state.shortLoudness < state.longLoudness * 0.82;
  if (quiet) {
    if (!state.quietSince) {
      state.quietSince = now;
    }
    if (now - state.quietSince > 900) {
      state.lastQuietAt = now;
    }
  } else {
    state.quietSince = 0;
  }

  features.dropFired = false;
  const dropDecay = (1 - 0.035) ** (dtMs / FRAME_MS);
  if (cues) {
    state.build = cues.build;
    state.lift = cues.lift;
    if (cues.dropFired) {
      state.lastDropAt = now;
      state.dropDecay = 0.4 + 0.6 * cues.dropStrength;
      features.dropFired = true;
    } else {
      state.dropDecay *= dropDecay;
    }
  } else {
    const rising = warm && state.shortLoudness > state.longLoudness * 1.05 && features.centroid > 0.45;
    state.build = Math.min(1, Math.max(0, state.build + (rising ? 0.004 : -0.01) * (dtMs / FRAME_MS)));

    const surge = state.shortLoudness > state.longLoudness * 1.45 && state.shortLoudness > 0.18;
    const primed = now - state.lastQuietAt < DROP_LOOKBACK_MS || state.build > 0.5;
    if (warm && surge && primed && now - state.lastDropAt > DROP_COOLDOWN_MS) {
      state.lastDropAt = now;
      state.dropDecay = 1;
      state.build = 0;
      state.lift = 1;
      state.lastQuietAt = -Infinity;
      features.dropFired = true;
    } else {
      state.dropDecay *= dropDecay;
      state.lift *= (1 - (quiet ? 0.03 : 0.0015)) ** (dtMs / FRAME_MS);
    }
  }

  features.build = state.build;
  features.drop = state.dropDecay;
  features.lift = state.lift;

  return features;
};
