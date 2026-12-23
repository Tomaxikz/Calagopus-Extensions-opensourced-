export function seededRandom(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function seededNoise(seed: number) {
  const next = seededRandom(seed);
  return () => next() - 0.5;
}
