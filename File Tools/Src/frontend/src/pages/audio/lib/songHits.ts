import type { FoundDrum } from './drumFinder.ts';

export interface SongHits {
  times: Float32Array;
  strengths: Float32Array;
}

export interface SongHitState {
  previous: number;
}

const MAX_STEP_SECONDS = 0.5;

export const toSongHits = (drums: FoundDrum[]): SongHits => ({
  times: Float32Array.from(drums, (drum) => drum.time),
  strengths: Float32Array.from(drums, (drum) => drum.strength),
});

export const createSongHitState = (): SongHitState => ({ previous: Number.NaN });

export const readSongHit = ({ times, strengths }: SongHits, state: SongHitState, time: number) => {
  const previous = state.previous;
  state.previous = time;
  const step = time - previous;
  if (!(step > 0 && step < MAX_STEP_SECONDS)) {
    return 0;
  }

  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle] <= previous) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  let strength = 0;
  for (let i = low; i < times.length && times[i] <= time; i++) strength = Math.max(strength, strengths[i]);

  return strength;
};
