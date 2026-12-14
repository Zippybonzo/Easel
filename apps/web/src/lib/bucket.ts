/** A fast, stable 32-bit string hash (FNV-1a), for sticky bucketing in flags and experiments. */
export function hash32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // A final avalanche so near-identical ids do not land in near-identical buckets.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** A stable bucket in [0, mod) for a salt and a unit, such as a flag key and a workspace id. */
export const bucket = (salt: string, unit: string, mod = 100): number =>
  hash32(`${salt}:${unit}`) % mod;
