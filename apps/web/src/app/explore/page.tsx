import type { Metadata } from 'next';
import Link from 'next/link';
import { io } from 'next/cache';
import { Suspense } from 'react';
import { PostListSection } from '@/components/posts/feed-view';
import { PostSkeleton } from '@/components/posts/post-skeleton';
import { getLatestPostsFirstPage } from '@/lib/server/posts';

export const metadata: Metadata = {
  title: 'Latest posts',
  description: 'What developers on DevConnect are building, newest first.',
  alternates: { canonical: '/explore' },
};

/**
 * /explore (public): the latest posts from everyone. The first page comes from the remote cache
 * (refreshed every minute, docs/deployment.md); "Load more" asks the API from the browser.
 */
export default function ExplorePage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <Link href="/" className="font-mono text-sm text-muted hover:text-ink">
        ~/devconnect
      </Link>
      <h1 className="text-3xl font-semibold tracking-tight">Latest posts</h1>
      <Suspense fallback={<PostSkeleton />}>
        <LatestPosts />
      </Suspense>
    </main>
  );
}

async function LatestPosts() {
  // A page without params would otherwise be prerendered at build time, calling the API from
  // the build (where it doesn't run) and freezing that page into the static shell. io() keeps the
  // posts out of the shell: the Suspense fallback is prerendered, and the cached read runs per
  // request (served from the remote cache, so still without waiting for the API).
  await io();
  const firstPage = await getLatestPostsFirstPage();
  return (
    <PostListSection
      source={{ kind: 'latest' }}
      initialPage={firstPage}
      title="From everyone"
      emptyText="No posts yet."
    />
  );
}
