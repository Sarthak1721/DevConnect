import type { GithubStatus } from '@devconnect/shared';
import { and, asc, eq, inArray, ne, notInArray, sql } from 'drizzle-orm';
import type { Executor, Transaction } from '../../db/client';
import { githubAccounts, githubRepositories } from '../../db/schema';
import type { SnapshotRepository } from './github.mapping';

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

// ---------------------------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------------------------

export type AccountForSync = { githubUserId: number; login: string; reposEtag: string | null };

export async function findAccountForSync(
  executor: Executor,
  userId: string,
): Promise<AccountForSync | undefined> {
  const [account] = await executor
    .select({
      githubUserId: githubAccounts.githubUserId,
      login: githubAccounts.login,
      reposEtag: githubAccounts.reposEtag,
    })
    .from(githubAccounts)
    .where(eq(githubAccounts.userId, userId));
  return account;
}

/**
 * Locks the user's account row until the transaction ends, and says whether it still exists.
 * An unlink (or a relink with another account) running at the same time then waits for the
 * snapshot write, or the write sees that the account is gone and stops.
 */
export async function lockAccount(tx: Transaction, userId: string): Promise<boolean> {
  const rows = await tx
    .select({ userId: githubAccounts.userId })
    .from(githubAccounts)
    .where(eq(githubAccounts.userId, userId))
    .for('update');
  return rows.length > 0;
}

/**
 * Replaces the snapshot with `repositories`, inside the caller's transaction:
 *  1. upsert by (user_id, github_repo_id): new repositories are inserted, known ones updated.
 *     is_pinned is not in the update, so the owner's featured choice survives every sync;
 *  2. delete the repositories GitHub no longer lists (deleted, made private, transferred, or
 *     beyond the 100 most recently pushed);
 *  3. record the successful sync on the account (login, ETag, status, time).
 * Returns how many rows step 2 deleted.
 */
export async function writeSnapshot(
  tx: Transaction,
  userId: string,
  snapshot: { login: string; etag: string | null; repositories: SnapshotRepository[] },
): Promise<{ deleted: number }> {
  const { repositories } = snapshot;
  if (repositories.length > 0) {
    await tx
      .insert(githubRepositories)
      .values(repositories.map((repository) => ({ userId, ...repository })))
      .onConflictDoUpdate({
        target: [githubRepositories.userId, githubRepositories.githubRepoId],
        set: {
          name: sql`excluded.name`,
          description: sql`excluded.description`,
          htmlUrl: sql`excluded.html_url`,
          language: sql`excluded.language`,
          stargazersCount: sql`excluded.stargazers_count`,
          forksCount: sql`excluded.forks_count`,
          isFork: sql`excluded.is_fork`,
          isArchived: sql`excluded.is_archived`,
          pushedAt: sql`excluded.pushed_at`,
        },
      });
  }

  const ids = repositories.map((repository) => repository.githubRepoId);
  const deleted = await tx
    .delete(githubRepositories)
    .where(
      ids.length > 0
        ? and(
            eq(githubRepositories.userId, userId),
            notInArray(githubRepositories.githubRepoId, ids),
          )
        : eq(githubRepositories.userId, userId),
    )
    .returning({ id: githubRepositories.id });

  await tx
    .update(githubAccounts)
    .set({
      login: snapshot.login,
      reposEtag: snapshot.etag,
      syncStatus: 'ok',
      lastSyncedAt: sql`now()`,
      lastSyncError: null,
    })
    .where(eq(githubAccounts.userId, userId));

  return { deleted: deleted.length };
}

/** A 304 from GitHub: nothing changed, so only the sync's time and status are recorded. */
export async function recordNotModified(executor: Executor, userId: string): Promise<void> {
  await executor
    .update(githubAccounts)
    .set({ syncStatus: 'ok', lastSyncedAt: sql`now()`, lastSyncError: null })
    .where(eq(githubAccounts.userId, userId));
}

/** A failed sync: the snapshot stays as it was; the account shows our short message. */
export async function recordSyncFailure(
  executor: Executor,
  userId: string,
  message: string,
): Promise<void> {
  await executor
    .update(githubAccounts)
    .set({ syncStatus: 'error', lastSyncError: message.slice(0, 500) })
    .where(eq(githubAccounts.userId, userId));
}

// ---------------------------------------------------------------------------------------------
// Featured
// ---------------------------------------------------------------------------------------------

/**
 * Makes exactly `repoIds` the featured repositories, in one statement: every row of the caller's
 * snapshot gets is_pinned = (its id is in the list). Ownership is in the WHERE: an id from
 * someone else's snapshot matches no row here. Returns how many rows ended up featured, so the
 * caller can tell whether every id was found.
 *
 * One UPDATE over the user's rows also keeps concurrent saves safe: the second waits for the
 * first's row locks, then sets its own complete set, so the cap of 6 can't be exceeded.
 */
export async function setFeatured(
  tx: Transaction,
  userId: string,
  repoIds: readonly number[],
): Promise<number> {
  const rows = await tx
    .update(githubRepositories)
    .set({
      isPinned:
        repoIds.length > 0 ? inArray(githubRepositories.githubRepoId, [...repoIds]) : sql`false`,
    })
    .where(eq(githubRepositories.userId, userId))
    .returning({ isPinned: githubRepositories.isPinned });
  return rows.filter((row) => row.isPinned).length;
}

// ---------------------------------------------------------------------------------------------
// Status (the editor's view)
// ---------------------------------------------------------------------------------------------

/** The owner's account and whole snapshot, most recently pushed first; null when not linked. */
export async function findStatusAccount(
  executor: Executor,
  userId: string,
): Promise<NonNullable<GithubStatus['account']> | null> {
  const [account] = await executor
    .select({
      login: githubAccounts.login,
      syncStatus: githubAccounts.syncStatus,
      lastSyncedAt: githubAccounts.lastSyncedAt,
      lastSyncError: githubAccounts.lastSyncError,
    })
    .from(githubAccounts)
    .where(eq(githubAccounts.userId, userId));
  if (!account) return null;

  const repositories = await executor
    .select({
      id: githubRepositories.githubRepoId,
      name: githubRepositories.name,
      description: githubRepositories.description,
      htmlUrl: githubRepositories.htmlUrl,
      language: githubRepositories.language,
      stars: githubRepositories.stargazersCount,
      forks: githubRepositories.forksCount,
      isFork: githubRepositories.isFork,
      isArchived: githubRepositories.isArchived,
      isFeatured: githubRepositories.isPinned,
      pushedAt: githubRepositories.pushedAt,
    })
    .from(githubRepositories)
    .where(eq(githubRepositories.userId, userId))
    .orderBy(
      sql`${githubRepositories.pushedAt} desc nulls last`,
      asc(githubRepositories.githubRepoId),
    );

  return {
    login: account.login,
    profileUrl: githubProfileUrl(account.login),
    syncStatus: account.syncStatus,
    lastSyncedAt: account.lastSyncedAt?.toISOString() ?? null,
    lastSyncError: account.lastSyncError,
    repositories: repositories.map(({ pushedAt, ...repository }) => ({
      ...repository,
      // The day in UTC, as 'YYYY-MM-DD': the web app shows it without converting time zones.
      pushedOn: pushedAt?.toISOString().slice(0, 10) ?? null,
    })),
  };
}

/** A login is [A-Za-z0-9-] only (checked when it was stored), so it needs no encoding. */
export function githubProfileUrl(login: string): string {
  return `https://github.com/${login}`;
}
