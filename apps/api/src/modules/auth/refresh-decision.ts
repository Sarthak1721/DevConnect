/** What the database knows about a presented refresh token that couldn't be claimed. */
export type TokenState = {
  id: string;
  userId: string;
  familyId: string;
  /** Used before: a successor was issued. */
  rotated: boolean;
  /** Rotated less than REUSE_GRACE_SECONDS ago. */
  withinGrace: boolean;
  /** Set aside because the answer that carried it was lost. */
  retired: boolean;
  /** Past its own expiry (7 days without use). */
  expired: boolean;
  /** One of the tokens issued since its rotation, and not retired, has been used. */
  successorUsed: boolean;
  /** Past the session's 30-day cap. */
  familyExpired: boolean;
  familyRevoked: boolean;
};

export type RefreshDecision =
  | { action: 'refuse'; reason: 'unknown' | 'revoked' | 'expired' }
  /** Two tabs refreshed at once, or a request was repeated: one more token for the same session. */
  | { action: 'sibling' }
  /** The browser never received the answer with the successor: start again from this token. */
  | { action: 'lost_answer' }
  /** Two parties hold this session: end it. */
  | { action: 'reuse' };

/**
 * What to do with a refresh token that can't simply be claimed (docs/adr/0011). The order matters:
 * each line only has to consider what the lines above let through.
 */
export function decideRefresh(state: TokenState | undefined): RefreshDecision {
  if (!state) return { action: 'refuse', reason: 'unknown' };
  if (state.familyRevoked) return { action: 'refuse', reason: 'revoked' };
  if (state.familyExpired) return { action: 'refuse', reason: 'expired' };
  // A claim fails on such a token only when it has expired.
  if (!state.rotated && !state.retired) return { action: 'refuse', reason: 'expired' };
  // The browser came back without it, so it never had it. Whoever presents it took it on the way.
  if (state.retired) return { action: 'reuse' };
  if (state.withinGrace) return { action: 'sibling' };
  // Nobody has used anything issued since: the honest browser would have, if it had received it.
  if (!state.expired && !state.successorUsed) return { action: 'lost_answer' };
  return { action: 'reuse' };
}
