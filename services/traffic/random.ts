export type Random = () => number;

/** A small seeded generator (mulberry32), so a night's choices can be traced back to its seed. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(random: Random, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)];
}

/** Waiting time between events that happen at random moments, `mean` apart on average. */
export function randomGap(random: Random, mean: number): number {
  return -Math.log(1 - random()) * mean;
}
