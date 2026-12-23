import { isPossibleUsername } from '@devconnect/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { Suspense } from 'react';
import type { FollowListKind } from '@/lib/follows-api';
import { getPublicProfile } from '@/lib/server/public-profile';
import { FollowList } from './follow-list';

type Params = Promise<{ username: string }>;

const TITLES: Record<FollowListKind, (name: string) => string> = {
  followers: (name) => `Followers of ${name}`,
  following: (name) => `Followed by ${name}`,
};

/**
 * /u/<username>/followers and /u/<username>/following. The heading comes from the cached profile,
 * so an unknown name gets the profile's not-found page; the rows are the browser's (FollowList).
 * Like the profile page, it awaits nothing itself: its frame is a static shell.
 */
export function FollowListPage({ kind, params }: { kind: FollowListKind; params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <Link href="/" className="font-mono text-sm text-muted hover:text-ink">
        ~/devconnect
      </Link>
      <Suspense
        fallback={
          <p role="status" className="text-sm text-muted">
            Loading…
          </p>
        }
      >
        <Content kind={kind} params={params} />
      </Suspense>
    </main>
  );
}

async function Content({ kind, params }: { kind: FollowListKind; params: Params }) {
  const { username } = await params;
  const lower = username.toLowerCase();
  if (!isPossibleUsername(lower)) notFound();
  if (username !== lower) permanentRedirect(`/u/${lower}/${kind}`);

  const profile = await getPublicProfile(lower);
  if (!profile) notFound();
  return (
    <>
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight break-words">
          {TITLES[kind](profile.name)}
        </h1>
        <nav aria-label="Profile" className="flex flex-wrap gap-4 text-sm">
          <Link href={`/u/${lower}`} className="font-mono text-muted hover:underline">
            @{lower}
          </Link>
          <Tab href={`/u/${lower}/followers`} current={kind === 'followers'}>
            Followers
          </Tab>
          <Tab href={`/u/${lower}/following`} current={kind === 'following'}>
            Following
          </Tab>
        </nav>
      </header>
      <FollowList key={`${kind}:${lower}`} kind={kind} username={lower} />
    </>
  );
}

function Tab({ href, current, children }: { href: string; current: boolean; children: string }) {
  return (
    <Link
      href={href}
      aria-current={current ? 'page' : undefined}
      className={
        current ? 'font-medium underline underline-offset-4' : 'text-muted hover:underline'
      }
    >
      {children}
    </Link>
  );
}

export async function followListMetadata(kind: FollowListKind, params: Params): Promise<Metadata> {
  const { username } = await params;
  const lower = username.toLowerCase();
  if (!isPossibleUsername(lower)) return { title: 'Developer not found' };
  // The same cached call as the page. If the API is down, the page shows its error UI.
  const profile = await getPublicProfile(lower).catch(() => undefined);
  if (profile === null) return { title: 'Developer not found' };
  return {
    title: TITLES[kind](profile ? `${profile.name} (@${lower})` : `@${lower}`),
    alternates: { canonical: `/u/${lower}/${kind}` },
  };
}
