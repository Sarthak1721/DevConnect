import { WaitingLine } from '../../lib/waiting-line';

/**
 * How many uploads the process handles at once. Memory is the reason: Render's free instance has
 * 512 MB for everything, one picture can need a good part of it, and every upload that is still
 * arriving holds up to 4 MB (docs/adr/0025).
 */
export const MAX_UPLOADS = 5;

/** One upload's place. It's free again only when BOTH have been reported. */
export type UploadPlace = {
  /** The connection is closed: the answer is sent, or the client hung up. */
  connectionClosed: () => void;
  /** Nothing works on this picture any more. */
  workEnded: () => void;
};

/**
 * Counts uploads BEFORE their body is read, so unfinished ones can't pile up in memory. With
 * "connection closed" alone, clients that send a picture and hang up would free their place while
 * their picture is still being worked on, and the next ones would come on top.
 */
export class UploadPlaces {
  #taken = 0;
  readonly #limit: number;

  constructor(limit = MAX_UPLOADS) {
    this.#limit = limit;
  }

  get taken(): number {
    return this.#taken;
  }

  /** A place, or null when all are taken. */
  take(): UploadPlace | null {
    if (this.#taken >= this.#limit) return null;
    this.#taken += 1;

    let open = true;
    let working = true;
    let released = false;
    const releaseIfDone = () => {
      if (open || working || released) return;
      released = true;
      this.#taken -= 1;
    };
    return {
      connectionClosed: () => {
        open = false;
        releaseIfDone();
      },
      workEnded: () => {
        working = false;
        releaseIfDone();
      },
    };
  }
}

/** The process's own: every upload shares them. Pictures are processed one after another. */
export const uploadPlaces = new UploadPlaces();
export const processing = new WaitingLine();
