/**
 * Arrival notices: a message for a page reached with a one-word parameter in its address, e.g.
 * /settings/profile?github=linked (back from GitHub, Phase 5) or /u/<me>?deleted=1 (after deleting a
 * post on its own page, Phase 6). These helpers turn the word into one of our messages and give the
 * address without it, so a reload or a shared link doesn't repeat the message. The word is never
 * echoed: an unknown one shows nothing. Pure functions (no window), so they are unit-tested.
 */

export type ArrivalNotice = {
  /** "status" is announced politely; "alert" at once (something went wrong). */
  tone: 'status' | 'alert';
  text: string;
};

/**
 * What an address says. `value` and `notice` are null for a missing or unknown word. `cleanUrl` is
 * the same page without the parameter (path, other parameters and hash kept), or null when there
 * is nothing to remove.
 */
export type Arrival<TValue extends string> = {
  value: TValue | null;
  notice: ArrivalNotice | null;
  cleanUrl: string | null;
};

export function readArrival<TValue extends string>(
  href: string,
  param: string,
  notices: Readonly<Record<TValue, ArrivalNotice>>,
): Arrival<TValue> {
  const url = new URL(href);
  if (!url.searchParams.has(param)) return { value: null, notice: null, cleanUrl: null };

  const word = url.searchParams.get(param);
  // Object.hasOwn, not `in`: a word such as "constructor" must not match the prototype.
  const value = word !== null && Object.hasOwn(notices, word) ? (word as TValue) : null;
  url.searchParams.delete(param);
  return {
    value,
    notice: value === null ? null : notices[value],
    cleanUrl: `${url.pathname}${url.search}${url.hash}`,
  };
}

/**
 * How long after mount the arrival message is set. Screen readers announce a change to a live
 * region that is already in the page; text that arrives with the region (in the first render) is
 * often skipped, especially right after a full page load or a navigation. So the region renders
 * empty and the text follows a moment later, once the region is surely in the accessibility tree.
 */
export const ARRIVAL_ANNOUNCE_DELAY_MS = 500;

/**
 * Calls `onArrive` with the message ARRIVAL_ANNOUNCE_DELAY_MS from now. Returns the cleanup for
 * useEffect: an unmount (or React's development double-run of effects) cancels the timer, so it
 * runs once.
 */
export function scheduleArrival<TValue extends string>(
  arrival: Arrival<TValue> | null,
  onArrive: (notice: ArrivalNotice, value: TValue) => void,
  delayMs = ARRIVAL_ANNOUNCE_DELAY_MS,
): () => void {
  const notice = arrival?.notice;
  const value = arrival?.value;
  if (!notice || value === null || value === undefined) return () => undefined;
  const timer = setTimeout(() => onArrive(notice, value), delayMs);
  return () => clearTimeout(timer);
}
