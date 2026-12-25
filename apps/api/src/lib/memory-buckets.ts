/**
 * A token bucket in one number (docs/adr/0031).
 *
 * A bucket holds `capacity` tokens and gets one back every `intervalMs`. Instead of counting tokens,
 * we store the moment it will be full again, `fullAt`. Taking a token moves that moment one interval
 * further away. If it would then lie more than `capacity` intervals ahead, the bucket was empty, and
 * the difference is exactly how long to wait:
 *
 *   next = max(fullAt, now) + interval;   wait = next - now - capacity * interval
 */
export type Bucket = { key: string; capacity: number; intervalMs: number };

function takeToken(bucket: Bucket, fullAt: number, now: number): { next: number; waitMs: number } {
  const next = Math.max(fullAt, now) + bucket.intervalMs;
  return { next, waitMs: Math.max(next - now - bucket.capacity * bucket.intervalMs, 0) };
}

/** Above this many keys, memory stops growing. One entry is a short string and a number. */
export const MAX_KEYS = 20_000;
const SWEEP_EVERY_MS = 10_000;

/**
 * Moments in the future by key. A moment that has passed means nothing any more, so such entries are
 * dropped every 10 s (when the map is used: no timer to stop at shutdown).
 */
export class FutureMoments {
  readonly #moments = new Map<string, number>();
  readonly #maxKeys: number;
  #sweepAt = 0;

  constructor(maxKeys = MAX_KEYS) {
    this.#maxKeys = maxKeys;
  }

  get size(): number {
    return this.#moments.size;
  }

  /** The moment stored for this key, or 0. */
  get(key: string, now: number): number {
    this.#sweep(now);
    return this.#moments.get(key) ?? 0;
  }

  /** Whether this key can be stored: it's known already, or there is room for a new one. */
  hasRoomFor(key: string): boolean {
    return this.#moments.has(key) || this.#moments.size < this.#maxKeys;
  }

  set(key: string, moment: number): void {
    this.#moments.set(key, moment);
  }

  clear(): void {
    this.#moments.clear();
    this.#sweepAt = 0;
  }

  #sweep(now: number): void {
    if (now < this.#sweepAt) return;
    this.#sweepAt = now + SWEEP_EVERY_MS;
    for (const [key, moment] of this.#moments) {
      if (moment <= now) this.#moments.delete(key);
    }
  }
}

/** Token buckets in this process: for volume, and for every limit while Redis can't be reached. */
export class MemoryBuckets {
  readonly #fullAt: FutureMoments;

  constructor(maxKeys = MAX_KEYS) {
    this.#fullAt = new FutureMoments(maxKeys);
  }

  get size(): number {
    return this.#fullAt.size;
  }

  /**
   * Takes one token from every bucket, or none at all if one of them is empty. Returns how long each
   * bucket makes the caller wait, in ms: all 0 when the tokens were taken.
   */
  take(buckets: readonly (Bucket & { group: string })[], now: number): number[] {
    const takes = buckets.map((bucket) => {
      const stored = this.#fullAt.get(bucket.key, now);
      // No room for a new key: it shares one bucket with all others of its group, so a flood of
      // made-up keys can't fill the memory.
      const key = this.#fullAt.hasRoomFor(bucket.key) ? bucket.key : `${bucket.group}:others`;
      const fullAt = key === bucket.key ? stored : this.#fullAt.get(key, now);
      return { key, ...takeToken(bucket, fullAt, now) };
    });
    if (takes.every((take) => take.waitMs === 0)) {
      for (const take of takes) this.#fullAt.set(take.key, take.next);
    }
    return takes.map((take) => take.waitMs);
  }

  clear(): void {
    this.#fullAt.clear();
  }
}
