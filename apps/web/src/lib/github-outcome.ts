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
export function readGithubOutcome(href: string): {
  outcome: GithubLinkOutcome | null;
  notice: OutcomeNotice | null;
  cleanUrl: string | null;
} {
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
