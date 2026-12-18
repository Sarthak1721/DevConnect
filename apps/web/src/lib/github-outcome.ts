import { type GithubLinkOutcome, isGithubLinkOutcome } from '@devconnect/shared';

/**
 * After GitHub, the API sends the browser back to /settings/profile?github=<outcome>. These helpers
 * turn that word into a message and give the address without it, so a reload or a shared link
 * doesn't repeat the message. Pure functions (no window), so they are unit-tested.
 */

export type OutcomeNotice = {
  /** "status" is announced politely; "alert" at once (something went wrong). */
  tone: 'status' | 'alert';
  text: string;
};

export const OUTCOME_NOTICES: Record<GithubLinkOutcome, OutcomeNotice> = {
  linked: {
    tone: 'status',
    text: 'GitHub account linked. Your public profile now shows it as verified.',
  },
  cancelled: { tone: 'status', text: 'Linking was cancelled on GitHub. Nothing changed.' },
  expired: {
    tone: 'alert',
    text: "That linking attempt expired, or it didn't start in this browser. Please try again.",
  },
  taken: {
    tone: 'alert',
    text: 'That GitHub account is already linked to another DevConnect profile.',
  },
  error: {
    tone: 'alert',
    text: "GitHub linking didn't work this time. Please try again in a moment.",
  },
};

/**
 * Reads ?github= from an address. `outcome` and `notice` are null for a missing or unknown word (never echoed:
 * only our own texts are shown). `cleanUrl` is the same page without the parameter (path, other
 * parameters and hash kept), or null when there is nothing to remove.
 */
export type GithubArrival = {
  outcome: GithubLinkOutcome | null;
  notice: OutcomeNotice | null;
  cleanUrl: string | null;
};

export function readGithubOutcome(href: string): GithubArrival {
  const url = new URL(href);
  if (!url.searchParams.has('github')) return { outcome: null, notice: null, cleanUrl: null };

  const value = url.searchParams.get('github');
  const outcome = isGithubLinkOutcome(value) ? value : null;
  url.searchParams.delete('github');
  return {
    outcome,
    notice: outcome === null ? null : OUTCOME_NOTICES[outcome],
    cleanUrl: `${url.pathname}${url.search}${url.hash}`,
  };
}

/**
 * How long after mount the arrival message is set. Screen readers announce a change to a live
 * region that is already in the page; text that arrives with the region (in the first render) is
 * often skipped, especially right after a full page load from GitHub. So the region renders empty
 * and the text follows a moment later, once the region is surely in the accessibility tree.
 */
export const ARRIVAL_ANNOUNCE_DELAY_MS = 500;

/**
 * Schedules the arrival message (and, after a link, `onLinked`) for ARRIVAL_ANNOUNCE_DELAY_MS from
 * now. Returns the cleanup for useEffect: an unmount (or React's development double-run of
 * effects) cancels the timer, so each runs once.
 */
export function scheduleArrivalNotice(
  arrival: GithubArrival | null,
  handlers: { show: (notice: OutcomeNotice) => void; onLinked: () => void },
  delayMs = ARRIVAL_ANNOUNCE_DELAY_MS,
): () => void {
  const notice = arrival?.notice;
  if (!notice) return () => undefined;
  const timer = setTimeout(() => {
    handlers.show(notice);
    if (arrival.outcome === 'linked') handlers.onLinked();
  }, delayMs);
  return () => clearTimeout(timer);
}
