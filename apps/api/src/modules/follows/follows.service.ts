import {
  encodeFollowCursor,
  type FollowCursor,
  type FollowState,
  type FollowUserPage,
} from '@devconnect/shared';
import { isPgError, PG_ERROR_CODES } from '../../lib/pg-errors';
import * as repo from './follows.repository';

/** The follow use cases (docs/adr/0023), free of HTTP. Usernames arrive lower-cased and checked. */

export type FollowOutcome =
  | {
      outcome: 'done';
      following: boolean;
      followerCount: number;
      followeeId: string;
      changed: boolean;
    }
  | { outcome: 'not_found' }
  | { outcome: 'self' }
  | { outcome: 'session_ended' };

/**
 * Sets whether the caller follows `username`, idempotently: a repeated PUT or DELETE changes
 * nothing and answers the same state.
 *
 * The database decides every refusal, so there is no check-then-write gap: follows_not_self for
 * the caller's own name, the follower's foreign key for an account deleted while its token is still
 * valid, the followee's for a user deleted between the SELECT and the key check. Unfollowing
 * yourself is no error: there is nothing to remove, like any DELETE without a follow.
 */
export async function setFollow(
  userId: string,
  username: string,
  following: boolean,
): Promise<FollowOutcome> {
  let changed: boolean;
  try {
    changed = following
      ? await repo.insertFollow(userId, username)
      : await repo.deleteFollow(userId, username);
  } catch (error) {
    if (isPgError(error, PG_ERROR_CODES.CHECK_VIOLATION, 'follows_not_self'))
      return { outcome: 'self' };
    if (isPgError(error, PG_ERROR_CODES.FOREIGN_KEY_VIOLATION, 'follows_follower_id_users_id_fk'))
      return { outcome: 'session_ended' };
    if (isPgError(error, PG_ERROR_CODES.FOREIGN_KEY_VIOLATION, 'follows_followee_id_users_id_fk'))
      return { outcome: 'not_found' };
    throw error;
  }
  const followee = await repo.readFollowee(username);
  if (!followee) return { outcome: 'not_found' };
  return {
    outcome: 'done',
    following,
    followerCount: followee.follower_count,
    followeeId: followee.id,
    changed,
  };
}

/** The viewer's state of these users, in the order asked for; unknown names are left out. */
export async function getFollowStates(
  viewerId: string,
  usernames: string[],
): Promise<FollowState[]> {
  const rows = await repo.findFollowStates(viewerId, usernames);
  const byName = new Map(rows.map((row) => [row.username, row]));
  return usernames.flatMap((username) => {
    const row = byName.get(username);
    return row
      ? [
          {
            username: row.username,
            following: row.following,
            followsMe: row.follows_me,
            followerCount: row.follower_count,
            followingCount: row.following_count,
            postCount: row.post_count,
          },
        ]
      : [];
  });
}

export type FollowListKind = 'followers' | 'following';

/** One page of a user's followers, or of whom they follow; undefined when the user is unknown. */
export async function listFollows(
  kind: FollowListKind,
  username: string,
  cursor: FollowCursor | undefined,
  limit: number,
): Promise<FollowUserPage | undefined> {
  const userId = await repo.findUserId(username);
  if (userId === undefined) return undefined;
  const list = kind === 'followers' ? repo.listFollowers : repo.listFollowing;
  return toPage(await list(userId, cursor, limit + 1), limit);
}

/**
 * Turns `limit + 1` fetched rows into a page, field by field: the extra row only says that another
 * page exists, and the follow time goes into the cursor, never into a row.
 */
export function toPage(rows: repo.FollowUserRow[], limit: number): FollowUserPage {
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  return {
    users: shown.map((row) => ({
      username: row.username,
      name: row.name,
      headline: row.headline,
      avatarUrl: row.avatar_url,
    })),
    nextCursor:
      rows.length > limit && last
        ? encodeFollowCursor({ createdAt: last.followed_at, username: last.username })
        : null,
  };
}
