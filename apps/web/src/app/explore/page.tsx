import type { Metadata } from 'next';
import { io } from 'next/cache';
import { Suspense } from 'react';
import { PostListSection } from '@/components/posts/feed-view';
import { PostSkeleton } from '@/components/posts/post-skeleton';
import { ButtonLink } from '@/components/ui/button';
import { Aside, AsideSection, Page } from '@/components/ui/page';
import { VisitorOnly } from '@/components/ui/visitor-only';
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
    <Page
      aside={
        <Aside className="min-[62.75rem]:pt-15.5">
          <AsideSection title="Newest first">
            <p className="mb-4.5 text-muted">
              Nobody is ranked here. Follow people, and their posts come to your own feed.
            </p>
            <VisitorOnly>
              <ButtonLink href="/register" size="small">
                Create an account
              </ButtonLink>
            </VisitorOnly>
          </AsideSection>
        </Aside>
      }
    >
      <h1 className="mb-6.5 text-title">Latest posts</h1>
      <Suspense fallback={<PostSkeleton />}>
        <LatestPosts />
      </Suspense>
    </Page>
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
      titleHidden
      emptyText="No posts yet."
    />
  );
}
