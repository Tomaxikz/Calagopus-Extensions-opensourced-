export interface SongLevels {
  hop: number;
  values: Float32Array;
  floor: number;
}

export interface SongSync {
  offset: number;
  settled: boolean;
  matched: boolean;
  fresh: boolean;
  predicted: number | null;
  verdict: { predicted: number; found: number } | null;
  bins: Int32Array;
  levels: Float32Array;
  weights: Uint16Array;
  count: number;
  since: number;
  nextCheck: number;
}

const CAPACITY = 800;
const MIN_SECONDS = 1;
const SHORT_SECONDS = 1.5;
const SHORT_MATCH = 0.88;
const SHORT_LEAD = 0.25;
const CHECK_OPEN_MS = 200;
const CHECK_MATCHED_MS = 3000;
const GIVE_UP_MS = 15000;
const MAX_JUMP_SECONDS = 1;
const START_SECONDS = 1;
const SEARCH_SHARE = 0.015;
const MIN_SEARCH_SECONDS = 2;
const MAX_SEARCH_SECONDS = 8;
const MIN_SPREAD_DB = 1.5;
const MIN_MATCH = 0.72;
const MIN_LEAD = 0.14;
const PEAK_WIDTH_SECONDS = 0.3;
const IGNORE_SECONDS = 0.03;
const MOVE_MATCH = 0.8;
const MOVE_LEAD = 0.2;

export const createSongSync = (fresh = false): SongSync => ({
  offset: 0,
  settled: false,
  matched: false,
  fresh,
  predicted: null,
  verdict: null,
  bins: new Int32Array(CAPACITY),
  levels: new Float32Array(CAPACITY),
  weights: new Uint16Array(CAPACITY),
  count: 0,
  since: 0,
  nextCheck: 0,
});

const snapped = (offset: number) => (Math.abs(offset) < IGNORE_SECONDS ? 0 : offset);

export const resetSongSync = (sync: SongSync, predicted: number | null = null, trusted = false) => {
  const counts = trusted && predicted !== null;
  sync.offset = counts ? snapped(predicted) : 0;
  sync.settled = counts;
  sync.matched = counts;
  sync.fresh = false;
  sync.predicted = predicted;
  sync.verdict = null;
  sync.count = 0;
  sync.since = 0;
  sync.nextCheck = 0;
};

export const blockLevel = (samples: Float32Array) => {
  let power = 0;
  for (let i = 0; i < samples.length; i++) power += samples[i] * samples[i];

  return 10 * Math.log10(power / samples.length + 1e-12);
};

const fit = (
  reference: Float32Array,
  bins: Int32Array,
  live: Float32Array,
  first: number,
  count: number,
  shift: number,
) => {
  const last = reference.length - 1;
  let sum = 0;
  let squares = 0;
  let cross = 0;
  for (let i = 0; i < count; i++) {
    const index = bins[first + i] + shift;
    const value = reference[index < 0 ? 0 : index > last ? last : index];
    sum += value;
    squares += value * value;
    cross += value * live[i];
  }

  const mean = sum / count;
  const spread = Math.sqrt(Math.max(0, squares / count - mean * mean));
  return spread < MIN_SPREAD_DB ? 0 : cross / count / spread;
};

const searchReach = (duration: number) =>
  Math.min(MAX_SEARCH_SECONDS, Math.max(MIN_SEARCH_SECONDS, duration * SEARCH_SHARE));

const search = (sync: SongSync, levels: SongLevels, first: number, from: number, to: number) => {
  const count = sync.count - first;
  const live = new Float32Array(count);
  let sum = 0;
  let squares = 0;
  for (let i = 0; i < count; i++) {
    const value = Math.max(levels.floor, sync.levels[first + i] / sync.weights[first + i]);
    live[i] = value;
    sum += value;
    squares += value * value;
  }

  const mean = sum / count;
  const spread = Math.sqrt(Math.max(0, squares / count - mean * mean));
  if (spread < MIN_SPREAD_DB) {
    return null;
  }

  for (let i = 0; i < count; i++) live[i] = (live[i] - mean) / spread;

  const start = Math.round(from / levels.hop);
  const scores = new Float32Array(Math.round(to / levels.hop) - start + 1);
  let best = 0;
  for (let i = 0; i < scores.length; i++) {
    const score = fit(levels.values, sync.bins, live, first, count, start + i);
    scores[i] = score;
    if (score > scores[best]) {
      best = i;
    }
  }

  const width = Math.round(PEAK_WIDTH_SECONDS / levels.hop);
  let other = 0;
  for (let i = 0; i < scores.length; i++) {
    if (Math.abs(i - best) > width && scores[i] > other) {
      other = scores[i];
    }
  }

  const before = scores[best - 1] ?? scores[best];
  const after = scores[best + 1] ?? scores[best];
  const curve = before - 2 * scores[best] + after;
  const between = curve < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (before - after)) / curve)) : 0;
  return { score: scores[best], scores, best, start, width, other, found: (start + best + between) * levels.hop };
};

const startOfLast = (sync: SongSync, levels: SongLevels, seconds: number) => {
  const from = sync.bins[sync.count - 1] - Math.round(seconds / levels.hop);
  let first = sync.count - 1;
  while (first > 0 && sync.bins[first - 1] >= from) first--;

  return first;
};

const clearFit = (sync: SongSync, levels: SongLevels, from: number, to: number) => {
  const whole = search(sync, levels, 0, from, to);
  const heard = (sync.bins[sync.count - 1] - sync.bins[0]) * levels.hop;
  if (whole && heard >= SHORT_SECONDS && whole.score >= MIN_MATCH && whole.score - whole.other >= MIN_LEAD) {
    return whole.found;
  }

  const recent =
    heard >= SHORT_SECONDS ? search(sync, levels, startOfLast(sync, levels, SHORT_SECONDS), from, to) : whole;

  return recent && recent.score >= SHORT_MATCH && recent.score - recent.other >= SHORT_LEAD ? recent.found : null;
};

const check = (sync: SongSync, levels: SongLevels, duration: number) => {
  const reach = searchReach(duration);
  if (!sync.matched || sync.predicted !== null) {
    const predicted = sync.predicted ?? 0;
    const found = clearFit(sync, levels, Math.min(predicted, 0) - reach, Math.max(predicted, 0) + reach);
    if (found === null) {
      return;
    }

    if (sync.predicted !== null) {
      sync.verdict = { predicted: sync.predicted, found };
    }
    sync.predicted = null;
    sync.offset = snapped(found);
    sync.matched = true;
    sync.settled = true;
    return;
  }

  const whole = search(sync, levels, 0, sync.offset - reach, sync.offset + reach);
  if (!whole) {
    return;
  }

  const { scores, score, best, start, width, other, found } = whole;
  const current = Math.round(sync.offset / levels.hop) - start;
  if (Math.abs(best - current) <= width) {
    if (score >= MIN_MATCH) {
      sync.offset = snapped(found);
    }
    return;
  }

  if (score >= MOVE_MATCH && score - Math.max(scores[current], other) >= MOVE_LEAD) {
    sync.offset = snapped(found);
  }
};

export const feedSongSync = (
  sync: SongSync,
  levels: SongLevels,
  duration: number,
  time: number,
  level: number,
  now: number,
) => {
  if (!sync.since) {
    sync.since = now;
    if (sync.fresh || time < START_SECONDS) {
      sync.settled = true;
      sync.matched = true;
      sync.predicted = null;
      sync.offset = 0;
    }
  }

  const bin = Math.round(time / levels.hop);
  const jump = sync.count ? (bin - sync.bins[sync.count - 1]) * levels.hop : 0;
  if (Math.abs(jump) > MAX_JUMP_SECONDS) {
    sync.count = 0;
  }
  const newest = sync.count - 1;
  if (newest >= 0 && bin === sync.bins[newest]) {
    sync.levels[newest] += level;
    sync.weights[newest]++;
  } else if (newest < 0 || bin > sync.bins[newest]) {
    if (sync.count === CAPACITY) {
      sync.bins.copyWithin(0, 1);
      sync.levels.copyWithin(0, 1);
      sync.weights.copyWithin(0, 1);
      sync.count--;
    }

    sync.bins[sync.count] = bin;
    sync.levels[sync.count] = level;
    sync.weights[sync.count] = 1;
    sync.count++;
  }

  if (now < sync.nextCheck) {
    return false;
  }

  const wasMatched = sync.matched;
  const open = !wasMatched || sync.predicted !== null;
  sync.nextCheck = now + (open ? CHECK_OPEN_MS : CHECK_MATCHED_MS);
  const heard = (sync.bins[sync.count - 1] - sync.bins[0]) * levels.hop;
  if (heard >= MIN_SECONDS) {
    check(sync, levels, duration);
  }
  if (!sync.settled && now - sync.since > GIVE_UP_MS) {
    sync.settled = true;
    sync.offset = snapped(sync.predicted ?? 0);
  }

  return sync.matched && !wasMatched;
};
