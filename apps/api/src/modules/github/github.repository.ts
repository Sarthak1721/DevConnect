import { and, eq, ne, sql } from 'drizzle-orm';
import type { Executor, Transaction } from '../../db/client';
import { githubAccounts } from '../../db/schema';

/**
 * Every SQL statement of the GitHub module. Parameters are always bound (Drizzle's builder or the
 * `sql` tag), never pasted into the text. Ownership comes from the access token or the link state:
 * every statement says `where user_id = ${userId}` with the caller's own id.
 */

export type LinkedAccountInput = {
  userId: string;
  githubUserId: number;
  login: string;
  avatarUrl: string | null;
};

/**
 * Links `githubUserId` to the user, inside the caller's transaction. Returns whether another
 * GitHub account was replaced.
 *
 *  1. If the user had linked a DIFFERENT GitHub account, delete it; the foreign key's cascade
 *     deletes its snapshot too (that account's repositories must not show under the new one).
 *  2. Insert the account, or, when the same account is linked again, refresh its login and avatar
 *     (keeping the snapshot, the featured choice and the ETag).
 *
 * A GitHub account linked to ANOTHER user makes step 2 fail on github_accounts_github_user_id_key:
 * the unique index decides, atomically, and the service turns that into "taken".
 */
export async function upsertLinkedAccount(
  tx: Transaction,
  input: LinkedAccountInput,
): Promise<{ replaced: boolean }> {
  const removed = await tx
    .delete(githubAccounts)
    .where(
      and(
        eq(githubAccounts.userId, input.userId),
        ne(githubAccounts.githubUserId, input.githubUserId),
      ),
    )
    .returning({ userId: githubAccounts.userId });

  await tx
    .insert(githubAccounts)
    .values({
      userId: input.userId,
      githubUserId: input.githubUserId,
      login: input.login,
      avatarUrl: input.avatarUrl,
    })
    .onConflictDoUpdate({
      target: githubAccounts.userId,
      set: { login: input.login, avatarUrl: input.avatarUrl, updatedAt: sql`now()` },
    });

  return { replaced: removed.length > 0 };
}

/** Unlinks: deletes the account, and the cascade deletes the snapshot. Returns whether one existed. */
export async function deleteAccount(executor: Executor, userId: string): Promise<boolean> {
  const removed = await executor
    .delete(githubAccounts)
    .where(eq(githubAccounts.userId, userId))
    .returning({ userId: githubAccounts.userId });
  return removed.length > 0;
}
