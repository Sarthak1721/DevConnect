import { describe, expect, it } from 'vitest';
import { decideRefresh, type TokenState } from './refresh-decision';

/** A token rotated a while ago, whose successor nobody has used. */
const lost: TokenState = {
  id: 'token',
  userId: 'user',
  familyId: 'family',
  rotated: true,
  withinGrace: false,
  retired: false,
  expired: false,
  successorUsed: false,
  familyExpired: false,
  familyRevoked: false,
};

describe('decideRefresh', () => {
  it.each([
    ['a token that is not in the database', undefined, { action: 'refuse', reason: 'unknown' }],
    ['a revoked session', { familyRevoked: true }, { action: 'refuse', reason: 'revoked' }],
    [
      'a retired token of a session that has ended already',
      { familyRevoked: true, retired: true },
      { action: 'refuse', reason: 'revoked' },
    ],
    ['a session past 30 days', { familyExpired: true }, { action: 'refuse', reason: 'expired' }],
    [
      'an expired token that was never used',
      { rotated: false, expired: true },
      { action: 'refuse', reason: 'expired' },
    ],
    ['a retired token', { rotated: false, retired: true }, { action: 'reuse' }],
    ['a token rotated just now', { withinGrace: true }, { action: 'sibling' }],
    [
      'a token rotated just now, whose successor is in use',
      { withinGrace: true, successorUsed: true },
      { action: 'sibling' },
    ],
    ['an old token whose successors were never used', {}, { action: 'lost_answer' }],
    ['an old token whose successor was used', { successorUsed: true }, { action: 'reuse' }],
    ['an old token past its own expiry', { expired: true }, { action: 'reuse' }],
  ] as const)('%s', (_case, change, expected) => {
    expect(decideRefresh(change && { ...lost, ...change })).toEqual(expected);
  });
});
