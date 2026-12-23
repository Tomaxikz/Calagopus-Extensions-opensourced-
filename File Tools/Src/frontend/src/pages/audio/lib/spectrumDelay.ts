export interface SpectrumDelay {
  frames: Float32Array[];
  times: Float64Array;
  head: number;
  count: number;
}

const CAPACITY = 48;

export const createSpectrumDelay = (bins: number): SpectrumDelay => ({
  frames: Array.from({ length: CAPACITY }, () => new Float32Array(bins)),
  times: new Float64Array(CAPACITY),
  head: 0,
  count: 0,
});

export const delaySpectrum = (delay: SpectrumDelay, spectrum: Float32Array, now: number, delayMs: number) => {
  delay.frames[delay.head].set(spectrum);
  delay.times[delay.head] = now;
  delay.head = (delay.head + 1) % CAPACITY;
  if (delay.count < CAPACITY) {
    delay.count++;
  }
  const wanted = now - delayMs;
  let chosen = (delay.head - delay.count + CAPACITY) % CAPACITY;
  for (let age = 0; age < delay.count; age++) {
    const index = (delay.head - 1 - age + CAPACITY * 2) % CAPACITY;
    if (delay.times[index] <= wanted) {
      chosen = index;
      break;
    }
  }

  spectrum.set(delay.frames[chosen]);
};
