import type { GithubLinkOutcome } from '@devconnect/shared';
import {
  ARRIVAL_ANNOUNCE_DELAY_MS,
  type ArrivalNotice,
  readArrival,
  scheduleArrival,
} from './arrival-notice';

/**
 * After GitHub, the API sends the browser back to /settings/profile?github=<outcome>. The general
 * mechanics (reading the word, cleaning the address, announcing a moment later) are in
 * arrival-notice.ts; this file holds GitHub's messages.
 */

export type OutcomeNotice = ArrivalNotice;
export { ARRIVAL_ANNOUNCE_DELAY_MS };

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

/** ?github= as read from an address (see Arrival in arrival-notice.ts). */
export type GithubArrival = {
  outcome: GithubLinkOutcome | null;
  notice: OutcomeNotice | null;
  cleanUrl: string | null;
};

export function readGithubOutcome(href: string): GithubArrival {
  const { value, notice, cleanUrl } = readArrival(href, 'github', OUTCOME_NOTICES);
  return { outcome: value, notice, cleanUrl };
}

/**
 * Schedules the arrival message (and, after a link, `onLinked`) for ARRIVAL_ANNOUNCE_DELAY_MS from
 * now; returns the cleanup for useEffect (see scheduleArrival).
 */
export function scheduleArrivalNotice(
  arrival: GithubArrival | null,
  handlers: { show: (notice: OutcomeNotice) => void; onLinked: () => void },
  delayMs = ARRIVAL_ANNOUNCE_DELAY_MS,
): () => void {
  return scheduleArrival(
    arrival && { value: arrival.outcome, notice: arrival.notice, cleanUrl: arrival.cleanUrl },
    (notice, outcome) => {
      handlers.show(notice);
      if (outcome === 'linked') handlers.onLinked();
    },
    delayMs,
  );
}
