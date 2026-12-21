import { isPossibleUsername } from '@devconnect/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { Suspense } from 'react';
import { PostListSection } from '@/components/posts/feed-view';
import { PostDeletedNotice } from '@/components/posts/post-deleted-notice';
import { PostSkeleton } from '@/components/posts/post-skeleton';
import { ProfileSkeleton } from '@/components/public-profile/profile-skeleton';
import { ProfileView } from '@/components/public-profile/profile-view';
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
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <Link href="/" className="font-mono text-sm text-muted hover:text-ink">
        ~/devconnect
      </Link>
      {/* Empty in the shared HTML; "Post deleted." after a delete on /p/<id> (?deleted=1). */}
      <PostDeletedNotice />
      <Suspense fallback={<ProfileSkeleton />}>
        <ProfileContent params={params} />
      </Suspense>
      {/* Its own boundary and cache entry (user-posts:<username>): the profile doesn't wait for
          the posts, and a new post doesn't expire the profile. */}
      <Suspense fallback={<PostSkeleton />}>
        <ProfilePosts params={params} />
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

  const profile = await getPublicProfile(lower);
  if (!profile) notFound();
  return <ProfileView profile={profile} />;
}

/** The Posts section; nothing for a name that isn't registered (ProfileContent shows not-found). */
async function ProfilePosts({ params }: { params: PageProps<'/u/[username]'>['params'] }) {
  const { username } = await params;
  const lower = username.toLowerCase();
  if (username !== lower || !isPossibleUsername(lower)) return null;

  const firstPage = await getUserPostsFirstPage(lower);
  if (!firstPage) return null;
  return (
    <PostListSection
      source={{ kind: 'user', username: lower }}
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
