'use client';

import {
  type GithubOwnRepository,
  type GithubStatus,
  MAX_FEATURED_REPOS,
} from '@devconnect/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { refreshPublicProfile } from '@/lib/actions/refresh-public-profile';
import { ApiRequestError } from '@/lib/api-client';
import { matchApiDetails } from '@/lib/form-errors';
import { formatNumber } from '@/lib/format-number';
import {
  fetchGithubStatus,
  refreshGithub,
  saveFeaturedRepos,
  startGithubLink,
  unlinkGithub,
} from '@/lib/github-api';
import { featuredSelection } from '@/lib/github-featured';
import { type OutcomeNotice, readGithubOutcome, scheduleArrivalNotice } from '@/lib/github-outcome';
import { queryKeys } from '@/lib/profile-api';
import { formatUtcDateTime, formatUtcDay, safeHttpUrl } from '@/lib/profile-format';
import { getAccessToken } from '@/lib/session';
import { secondaryButton } from './section-form';
import { usePhoto } from './use-photo';
import { savedMessage } from './use-profile-save';

type LinkedAccount = NonNullable<GithubStatus['account']>;
type Announce = (notice: OutcomeNotice | null) => void;

const primaryButton =
  'rounded-md bg-accent px-4 py-2 text-sm font-medium text-on-accent hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60';
const dangerButton =
  'rounded-md border border-danger px-3 py-1.5 text-sm font-medium text-danger hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50';
const alertBox = 'rounded-md border border-danger px-3 py-2 text-sm text-danger';

function errorText(error: unknown): string {
  return error instanceof ApiRequestError
    ? error.message
    : 'Something went wrong. Please try again.';
}

/**
 * Expires the cached public page after a change (read-your-own-writes, as the other sections do).
 * False when that didn't work: the change still counts, and the page catches up on its own.
 */
function refreshPublicPage(): Promise<boolean> {
  return refreshPublicProfile(getAccessToken()).catch(() => false);
}

/**
 * GitHub: link an account (OAuth on github.com, then back here with ?github=<outcome>), refresh its
 * repositories, choose up to 6 to feature, or unlink. Unlike the other sections it isn't one form:
 * each action saves at once, and every answer from the API is the whole status, which goes
 * straight into the query cache.
 *
 * Announcements: one status line that is always in the page (polite), and an alert for failures,
 * the same rule as SectionForm.
 */
export function GithubSection({ userId }: { userId: string }) {
  const status = useQuery({
    queryKey: queryKeys.github(userId),
    queryFn: ({ signal }) => fetchGithubStatus(signal),
  });
  // Back from GitHub (?github=<outcome>): read the address once, when the state is created. This
  // section only renders in the browser (the editor waits for the signed-in user), so the address
  // is there; the guard is for safety.
  const [arrival] = useState(() =>
    typeof window === 'undefined' ? null : readGithubOutcome(window.location.href),
  );
  // Starts empty, even when there is an arrival message: see scheduleArrivalNotice.
  const [notice, setNotice] = useState<OutcomeNotice | null>(null);
  const headingId = useId();

  // Drop ?github= from the address at once, so a reload or a copied link doesn't show the message
  // again. Then, a moment later, set the message so screen readers announce it; after a link (done
  // by the API's redirect, outside this page), also expire the cached public page.
  useEffect(() => {
    if (arrival?.cleanUrl) window.history.replaceState(null, '', arrival.cleanUrl);
    return scheduleArrivalNotice(arrival, {
      show: setNotice,
      onLinked: () => void refreshPublicPage(),
    });
  }, [arrival]);

  function onUnlinked(publicPageUpdated: boolean) {
    setNotice({
      tone: 'status',
      text: publicPageUpdated
        ? 'GitHub account unlinked.'
        : 'GitHub account unlinked. Your public profile may still show it for about a minute.',
    });
    // The buttons that had focus are gone: put focus somewhere sensible, on the heading.
    document.getElementById(headingId)?.focus();
  }

  let body;
  if (status.isPending) {
    body = <p className="font-mono text-sm text-muted">Loading your GitHub link…</p>;
  } else if (status.isError) {
    body = (
      <div className="space-y-3">
        <p role="alert" className={alertBox}>
          Your GitHub link couldn&apos;t be loaded. {status.error.message}
        </p>
        <button type="button" onClick={() => void status.refetch()} className={secondaryButton}>
          Try again
        </button>
      </div>
    );
  } else if (status.data.account === null) {
    body = <LinkPanel available={status.data.linkingAvailable} />;
  } else {
    body = (
      <LinkedPanel
        userId={userId}
        account={status.data.account}
        linkingAvailable={status.data.linkingAvailable}
        announce={setNotice}
        onUnlinked={onUnlinked}
      />
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-5 rounded-lg border border-line bg-surface p-6"
    >
      <div className="space-y-1">
        <h2 id={headingId} tabIndex={-1} className="text-lg font-semibold focus:outline-none">
          GitHub
        </h2>
        <p className="text-sm text-muted">
          Prove a GitHub account is yours. Your public profile then shows it as verified, with up to{' '}
          {MAX_FEATURED_REPOS} of its public repositories.
        </p>
      </div>

      <p role="status" className="text-sm text-success">
        {notice?.tone === 'status' ? notice.text : null}
      </p>
      {notice?.tone === 'alert' && (
        <p role="alert" className={alertBox}>
          {notice.text}
        </p>
      )}

      {body}
    </section>
  );
}

/** Not linked yet: one button that sends the browser to GitHub. */
function LinkPanel({ available }: { available: boolean }) {
  const start = useMutation({
    mutationFn: async () => {
      // Only ever leave for an http(s) address, whatever the response says.
      const href = safeHttpUrl(await startGithubLink());
      if (href === null) throw new Error('Unexpected authorize address');
      window.location.assign(href);
    },
  });

  if (!available) {
    return <p className="text-sm text-muted">GitHub linking isn&apos;t set up on this server.</p>;
  }

  const leaving = start.isPending || start.isSuccess;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        GitHub will ask you to approve DevConnect. It asks for no permissions: DevConnect reads only
        your public profile and public repositories, and keeps no GitHub token.
      </p>
      {start.isError && (
        <p role="alert" className={alertBox}>
          {errorText(start.error)}
        </p>
      )}
      <button
        type="button"
        onClick={() => start.mutate()}
        disabled={leaving}
        className={primaryButton}
      >
        {leaving ? 'Opening GitHub…' : 'Link GitHub account'}
      </button>
    </div>
  );
}

function LinkedPanel({
  userId,
  account,
  linkingAvailable,
  announce,
  onUnlinked,
}: {
  userId: string;
  account: LinkedAccount;
  linkingAvailable: boolean;
  announce: Announce;
  onUnlinked: (publicPageUpdated: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const key = queryKeys.github(userId);
  const { reloadPhoto } = usePhoto(userId);
  const refresh = useMutation({ mutationFn: refreshGithub });
  const unlink = useMutation({ mutationFn: unlinkGithub });
  const [confirming, setConfirming] = useState(false);
  const [focusTarget, setFocusTarget] = useState<'confirm' | 'unlink' | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const unlinkRef = useRef<HTMLButtonElement>(null);

  // Unlinking takes two clicks; keyboard focus follows the buttons as they swap.
  useEffect(() => {
    if (focusTarget === 'confirm') confirmRef.current?.focus();
    if (focusTarget === 'unlink') unlinkRef.current?.focus();
  }, [focusTarget, confirming]);

  async function onRefresh() {
    announce(null);
    try {
      const next = await refresh.mutateAsync();
      queryClient.setQueryData(key, next);
      if (next.account?.syncStatus === 'error') {
        announce({ tone: 'alert', text: next.account.lastSyncError ?? 'The refresh failed.' });
        return;
      }
      void reloadPhoto();
      const updated = await refreshPublicPage();
      announce({
        tone: 'status',
        text: updated
          ? 'Repositories refreshed.'
          : 'Repositories refreshed. Your public profile may show the previous list for about a minute.',
      });
    } catch (error) {
      announce({ tone: 'alert', text: errorText(error) });
      // The API stored the failure on the account (sync status and message): show it.
      void queryClient.invalidateQueries({ queryKey: key });
    }
  }

  async function onConfirmUnlink() {
    try {
      await unlink.mutateAsync();
      void reloadPhoto();
      const updated = await refreshPublicPage();
      queryClient.setQueryData<GithubStatus>(key, { linkingAvailable, account: null });
      onUnlinked(updated);
    } catch (error) {
      setConfirming(false);
      setFocusTarget('unlink');
      announce({ tone: 'alert', text: errorText(error) });
    }
  }

  const profileHref = safeHttpUrl(account.profileUrl);
  return (
    <div className="space-y-5">
      <div className="space-y-1 text-sm">
        <p>
          <span className="font-medium">Verified via GitHub:</span>{' '}
          {profileHref ? (
            <a
              href={profileHref}
              rel="noopener noreferrer"
              className="font-medium underline underline-offset-4"
            >
              @{account.login}
            </a>
          ) : (
            <span>@{account.login}</span>
          )}
        </p>
        <p className="text-muted">
          {account.lastSyncedAt
            ? `Repositories last refreshed ${formatUtcDateTime(account.lastSyncedAt)}.`
            : 'Repositories not refreshed yet.'}
        </p>
        {account.syncStatus === 'error' && account.lastSyncError && (
          <p className="text-danger">Last refresh failed: {account.lastSyncError}</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={refresh.isPending || !linkingAvailable}
          className={secondaryButton}
        >
          {refresh.isPending ? 'Refreshing…' : 'Refresh repositories'}
        </button>
        {confirming ? (
          <>
            <span className="text-sm">
              Unlink @{account.login}? Its repositories leave your profile.
            </span>
            <button
              ref={confirmRef}
              type="button"
              onClick={() => void onConfirmUnlink()}
              disabled={unlink.isPending}
              className={dangerButton}
            >
              {unlink.isPending ? 'Unlinking…' : 'Yes, unlink'}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                setFocusTarget('unlink');
              }}
              disabled={unlink.isPending}
              className={secondaryButton}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            ref={unlinkRef}
            type="button"
            onClick={() => {
              setConfirming(true);
              setFocusTarget('confirm');
            }}
            className={secondaryButton}
          >
            Unlink
          </button>
        )}
      </div>

      {/* Not keyed by the refresh time: a refresh must keep the owner's unsaved ticks. */}
      <FeaturedForm userId={userId} repositories={account.repositories} />

      <p className="text-xs text-muted">
        DevConnect keeps no GitHub token: GitHub&apos;s authorization is removed right after
        linking. You can check this at{' '}
        <a
          href="https://github.com/settings/applications"
          rel="noopener noreferrer"
          className="underline underline-offset-2"
        >
          github.com/settings/applications
        </a>
        .
      </p>
    </div>
  );
}

const isRepoIdsPath = (path: string): path is 'repoIds' => path === 'repoIds';

/**
 * Up to 6 checkboxes out of the snapshot, saved together (PUT replaces the whole set).
 *
 * The unsaved choice is a draft (null = nothing unsaved); the ticked set is derived from it and
 * the current list on every render (featuredSelection), so a Refresh keeps unsaved ticks on the
 * repositories still listed, without remounting the form or syncing state in an effect.
 */
function FeaturedForm({
  userId,
  repositories,
}: {
  userId: string;
  repositories: GithubOwnRepository[];
}) {
  const queryClient = useQueryClient();
  const save = useMutation({ mutationFn: saveFeaturedRepos });
  const [draft, setDraft] = useState<ReadonlySet<number> | null>(null);
  const selected = featuredSelection(draft, repositories);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  const hintId = `${ids}-hint`;
  const full = selected.size >= MAX_FEATURED_REPOS;

  if (repositories.length === 0) {
    return <p className="text-sm text-muted">No public repositories on this GitHub account yet.</p>;
  }

  function toggle(id: number, checked: boolean) {
    setSaved(null);
    // Start from what is shown now, so ticks on repositories a refresh removed don't come back.
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    setDraft(next);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(null);
    setError(null);
    try {
      const next = await save.mutateAsync([...selected]);
      queryClient.setQueryData(queryKeys.github(userId), next);
      setDraft(null); // saved: the form shows the stored set again
      setSaved(savedMessage(await refreshPublicPage()));
    } catch (failure) {
      const [detail] =
        failure instanceof ApiRequestError ? matchApiDetails(failure.details, isRepoIdsPath) : [];
      setError(detail?.message ?? errorText(failure));
    }
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
      <fieldset className="space-y-2" aria-describedby={hintId}>
        <legend className="text-sm font-medium">
          Featured repositories{' '}
          <span className="font-normal text-muted">
            ({selected.size} of {MAX_FEATURED_REPOS})
          </span>
        </legend>
        <p id={hintId} className="text-xs text-muted">
          Featured repositories come first on your public profile. The rest of the{' '}
          {MAX_FEATURED_REPOS} places go to your most-starred repositories that aren&apos;t forks or
          archived.
        </p>
        <ul className="divide-y divide-line rounded-md border border-line">
          {repositories.map((repo) => {
            const checked = selected.has(repo.id);
            const inputId = `${ids}-${repo.id}`;
            const facts = [
              repo.language,
              `${formatNumber(repo.stars)} ${repo.stars === 1 ? 'star' : 'stars'}`,
              repo.pushedOn && `last push ${formatUtcDay(repo.pushedOn)}`,
            ].filter(Boolean);
            return (
              <li key={repo.id} className="flex items-start gap-3 px-3 py-2">
                <input
                  id={inputId}
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && full}
                  onChange={(event) => toggle(repo.id, event.target.checked)}
                  className="mt-1 accent-accent"
                />
                <label htmlFor={inputId} className="min-w-0 flex-1 text-sm">
                  <span className="font-medium break-words">{repo.name}</span>
                  {repo.isFork && <span className="ml-2 text-xs text-muted">fork</span>}
                  {repo.isArchived && <span className="ml-2 text-xs text-muted">archived</span>}
                  <span className="block text-xs text-muted">{facts.join(' · ')}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      {error && (
        <p role="alert" className={alertBox}>
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={save.isPending} className={primaryButton}>
          {save.isPending ? 'Saving…' : 'Save featured'}
        </button>
        <p role="status" className="text-sm text-success">
          {saved}
        </p>
      </div>
    </form>
  );
}
