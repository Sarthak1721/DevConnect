import type { Metadata } from 'next';
import Link from 'next/link';
import { io } from 'next/cache';
import { Suspense } from 'react';
import { FeedView } from '@/components/posts/feed-view';
import { PostSkeleton } from '@/components/posts/post-skeleton';
import { getLatestPostsFirstPage } from '@/lib/server/posts';

export const metadata: Metadata = { title: 'Your feed' };

/**
 * /feed: the composer above the latest posts (Phase 9 brings the personalized feed). The posts
 * are public and come from the same cached first page as /explore; the composer only shows for a
 * signed-in user, in the browser.
 */
export default function FeedPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <nav className="flex gap-4 font-mono text-sm text-muted">
        <Link href="/" className="hover:text-ink">
          ~/devconnect
        </Link>
        <Link href="/explore" className="hover:text-ink">
          explore
        </Link>
      </nav>
      <h1 className="text-3xl font-semibold tracking-tight">Your feed</h1>
      <Suspense fallback={<PostSkeleton />}>
        <Feed />
      </Suspense>
    </main>
  );
}

async function Feed() {
  // As on /explore (app/explore/page.tsx): not prerendered at build time.
  await io();
  return <FeedView initialPage={await getLatestPostsFirstPage()} />;
}
