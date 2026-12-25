import type { Logger } from 'pino';

export type RefusalReason = 'not_via_website' | 'rate_limited';

const EVERY_MS = 60_000;
/** Enough to tell one address from many; above it the number is a lower bound. */
const MAX_ADDRESSES = 20_000;

/**
 * One log line a minute for everything the gate refused, instead of one per refusal: during a flood,
 * writing the lines costs visitors more than the refusals do. Says how many, why, and from how many
 * addresses. Never an address: that's personal data.
 */
export class RefusalSummary {
  readonly #logger: Pick<Logger, 'warn'>;
  #counts = new Map<RefusalReason, number>();
  #addresses = new Set<string>();

  constructor(logger: Pick<Logger, 'warn'>) {
    this.#logger = logger;
  }

  add(reason: RefusalReason, address: string): void {
    // The first refusal starts the minute. unref: a waiting line must not keep the process alive.
    if (this.#counts.size === 0) setTimeout(() => this.#write(), EVERY_MS).unref();
    this.#counts.set(reason, (this.#counts.get(reason) ?? 0) + 1);
    if (this.#addresses.size < MAX_ADDRESSES) this.#addresses.add(address);
  }

  #write(): void {
    this.#logger.warn(
      {
        event: 'api.refused',
        refused: Object.fromEntries(this.#counts),
        addresses: this.#addresses.size,
      },
      'Requests refused in the last minute',
    );
    this.#counts = new Map();
    this.#addresses = new Set();
  }
}
