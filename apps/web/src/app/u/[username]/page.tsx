import { isPossibleUsername } from '@devconnect/shared';
import type { Metadata } from 'next';
import { io } from 'next/cache';
import { notFound, permanentRedirect } from 'next/navigation';
import { Suspense } from 'react';
import { PostListSection } from '@/components/posts/feed-view';
import { PostDeletedNotice } from '@/components/posts/post-deleted-notice';
import { PostSkeleton } from '@/components/posts/post-skeleton';
import { ProfileSkeleton } from '@/components/public-profile/profile-skeleton';
import { ProfileView } from '@/components/public-profile/profile-view';
import { pageClass } from '@/components/ui/page';
import { monthsOf } from '@/lib/career';
import { getUserPostsFirstPage } from '@/lib/server/posts';
import { getPublicProfile } from '@/lib/server/public-profile';

/**
 * /u/<username>: a developer's public profile, rendered on the server from the remote cache
 * (docs/adr/0014).
 *
 * The page itself awaits nothing, so its frame is a static shell served at once; the profile
 * streams in behind the Suspense boundary. Once streaming has started the status is committed to
 * 200, so an unknown name answers 200 with a "noindex" tag and the not-found UI, and a URL with
 * capitals redirects in the browser rather than with a 308 (bots get a blocking render and the
 * real status).
 */
export default function PublicProfilePage({ params }: PageProps<'/u/[username]'>) {
  return (
    // At least one window high, as every page (components/ui/page.tsx).
    <main className={`${pageClass} min-h-svh flex-1 pt-6.5 pb-18 print:min-h-0 print:py-0`}>
      {/* Empty in the shared HTML; "Post deleted." after a delete on /p/<id> (?deleted=1). */}
      <PostDeletedNotice />
      <Suspense fallback={<ProfileSkeleton />}>
        <ProfileContent params={params} />
      </Suspense>
    </main>
  );
}

async function ProfileContent({ params }: { params: PageProps<'/u/[username]'>['params'] }) {
  const { username } = await params;
  const lower = username.toLowerCase();
  if (!isPossibleUsername(lower)) notFound();
  // One address per profile: /u/Ada and /u/ADA lead to /u/ada.
  if (username !== lower) permanentRedirect(`/u/${lower}`);

  // Both are asked for at once, although the posts stand inside the profile. They have a cache entry of their own
  // (user-posts:<username>): a new post doesn't expire the profile. An error belongs to ProfilePosts.
  const firstPage = getUserPostsFirstPage(lower);
  firstPage.catch(() => undefined);
  const profile = await getPublicProfile(lower);
  if (!profile) notFound();

  // From here on the page is made for this visit, so the clock may be read: the career ends "today".
  await io();
  return (
    <ProfileView
      profile={profile}
      today={monthsOf(new Date().toISOString())}
      posts={
        // The profile doesn't wait for the posts.
        <Suspense fallback={<PostSkeleton />}>
          <ProfilePosts username={lower} firstPage={firstPage} />
        </Suspense>
      }
    />
  );
}

async function ProfilePosts({
  username,
  firstPage: loading,
}: {
  username: string;
  firstPage: ReturnType<typeof getUserPostsFirstPage>;
}) {
  const firstPage = await loading;
  if (!firstPage) return null;
  return (
    <PostListSection
      source={{ kind: 'user', username }}
      initialPage={firstPage}
      title="Posts"
      emptyText="No posts yet."
    />
  );
}

export async function generateMetadata({ params }: PageProps<'/u/[username]'>): Promise<Metadata> {
  const { username } = await params;
  const lower = username.toLowerCase();
  if (!isPossibleUsername(lower)) return { title: 'Developer not found' };

  // The same cached call as the page: it costs one fetch for both. If the API is down, the page
  // shows its error UI; the metadata falls back to a plain title instead of failing too.
  const profile = await getPublicProfile(lower).catch(() => undefined);
  if (profile === null) return { title: 'Developer not found' };
  if (profile === undefined) return { title: `@${lower}` };

  return {
    title: `${profile.name} (@${profile.username})`,
    description: profile.headline ?? `${profile.name} on DevConnect`,
    alternates: { canonical: `/u/${profile.username}` },
  };
}
