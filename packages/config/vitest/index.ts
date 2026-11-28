/**
 * Shared vitest helpers (deterministic RNG and time control) used by all workspaces.
 */

/** Mulberry32 — small, fast, deterministic PRNG for tests and game seeds. */
export function createSeededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeTestRng(seed = 1234): { next: () => number; seed: number } {
  const next = createSeededRandom(seed);
  return { next, seed };
}
