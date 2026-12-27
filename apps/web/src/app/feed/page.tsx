import type { Metadata } from 'next';
import { io } from 'next/cache';
import { Suspense } from 'react';
import { FeedView, PostListSection } from '@/components/posts/feed-view';
import { LatestAside } from '@/components/posts/latest-aside';
import { PostSkeleton } from '@/components/posts/post-skeleton';
import { Page } from '@/components/ui/page';
import { getLatestPostsFirstPage } from '@/lib/server/posts';

export const metadata: Metadata = { title: 'Your feed' };

/**
 * /feed: the posts of the people the signed-in user follows. They are private, so the browser
 * fetches them and this page's HTML is the same for everyone. The only posts rendered here are
 * the public latest ones, from the same cached first page as /explore: three beside the feed, or all of
 * them below a feed that is empty.
 */
export default function FeedPage() {
  return (
    <Page
      aside={
        <Suspense fallback={null}>
          <LatestAside />
        </Suspense>
      }
    >
      <h1 className="mb-6.5 text-title">Your feed</h1>
      <FeedView
        latestPosts={
          <Suspense fallback={<PostSkeleton />}>
            <LatestPosts />
          </Suspense>
        }
      />
    </Page>
  );
}

/** For an empty feed only, but the server can't know whose feed is empty, so it's always rendered. */
async function LatestPosts() {
  // As on /explore (app/explore/page.tsx): not prerendered at build time.
  await io();
  const firstPage = await getLatestPostsFirstPage().catch(() => null);
  if (!firstPage) {
    // Caught here so that a failure takes away this list only, not the composer and the feed.
    return (
      <p role="alert" className="text-muted">
        The latest posts couldn&apos;t be loaded. Reload the page to try again.
      </p>
    );
  }
  return (
    <PostListSection
      source={{ kind: 'latest' }}
      initialPage={firstPage}
      title="Latest posts from everyone"
      emptyText="No posts yet. Be the first."
    />
  );
}
