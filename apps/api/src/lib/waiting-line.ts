/** Thrown by run() when as many tasks are waiting as the line has room for. */
export class LineFullError extends Error {
  constructor() {
    super('The waiting line is full');
    this.name = 'LineFullError';
  }
}

/**
 * Runs tasks in the order they came, only so many at once (one, unless told otherwise). A failing task
 * doesn't stop the next. With `maxWaiting`, a task that finds the line full is refused at once:
 * waiting for minutes helps nobody.
 *
 * A task must never put another one into the same line and wait for it: they'd wait for each other.
 */
export class WaitingLine {
  readonly #atOnce: number;
  readonly #maxWaiting: number;
  readonly #waiting: (() => void)[] = [];
  #running = 0;

  constructor({ atOnce = 1, maxWaiting = Infinity } = {}) {
    this.#atOnce = atOnce;
    this.#maxWaiting = maxWaiting;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.#running < this.#atOnce) {
      this.#running += 1;
    } else {
      if (this.#waiting.length >= this.#maxWaiting) throw new LineFullError();
      // Whoever finishes hands its place over (below), so #running stays as it is.
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    }
    try {
      return await task();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#running -= 1;
    }
  }
}
