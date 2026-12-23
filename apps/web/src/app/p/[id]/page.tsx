import { isPossiblePostId } from '@devconnect/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { CommentsErrorBoundary } from '@/components/comments/comments-error-boundary';
import { CommentsSection } from '@/components/comments/comments-section';
import { CommentsSkeleton } from '@/components/comments/comments-skeleton';
import { PostPageView } from '@/components/posts/post-page-view';
import { PostSkeleton } from '@/components/posts/post-skeleton';
import { postExcerpt } from '@/lib/post-content';
import { getCommentsFirstPage } from '@/lib/server/comments';
import { getPost } from '@/lib/server/posts';

/**
 * /p/<id>: one post, rendered on the server from the remote cache, like /u/<username>
 * (docs/adr/0014). The page awaits nothing, so its frame is a static shell served at once; the
 * post streams in behind the Suspense boundary. The comments stream in behind their own boundary
 * (and their own error boundary), so the post never waits for them.
 */
export default function PostPage({ params }: PageProps<'/p/[id]'>) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <nav className="flex gap-4 font-mono text-sm text-muted">
        <Link href="/" className="hover:text-ink">
          ~/devconnect
        </Link>
        <Link href="/explore" className="hover:text-ink">
          latest posts
        </Link>
      </nav>
      <Suspense fallback={<PostSkeleton />}>
        <PostContentLoader params={params} />
      </Suspense>
      <CommentsErrorBoundary>
        <Suspense fallback={<CommentsSkeleton />}>
          <CommentsLoader params={params} />
        </Suspense>
      </CommentsErrorBoundary>
    </main>
  );
}

async function PostContentLoader({ params }: { params: PageProps<'/p/[id]'>['params'] }) {
  const { id } = await params;
  if (!isPossiblePostId(id)) notFound();
  const post = await getPost(id);
  if (!post) notFound();
  return <PostPageView post={post} />;
}

/**
 * The first page of comments (cached, tag comments:<id>). The post comes from the same cached call
 * as above, for its author (who may delete any comment) and its count. Nothing is shown for a
 * post that doesn't exist: the post's own boundary shows "not found".
 */
async function CommentsLoader({ params }: { params: PageProps<'/p/[id]'>['params'] }) {
  const { id } = await params;
  if (!isPossiblePostId(id)) return null;
  const [post, firstPage] = await Promise.all([getPost(id), getCommentsFirstPage(id)]);
  if (!post || !firstPage) return null;
  return (
    <CommentsSection
      postId={id}
      postAuthor={post.author.username}
      commentCount={post.commentCount}
      initialPage={firstPage}
    />
  );
}

export async function generateMetadata({ params }: PageProps<'/p/[id]'>): Promise<Metadata> {
  const { id } = await params;
  if (!isPossiblePostId(id)) return { title: 'Post not found' };

  // The same cached call as the page. If the API is down, the page shows its error UI; the
  // metadata falls back to a plain title instead of failing too.
  const post = await getPost(id).catch(() => undefined);
  if (post === null) return { title: 'Post not found' };
  if (post === undefined) return { title: 'Post' };

  return {
    // absolute: the layout's "%s · DevConnect" template would repeat the name of the site.
    title: { absolute: `${post.author.name} on DevConnect` },
    description: postExcerpt(post.content) || `A post by @${post.author.username} on DevConnect`,
    alternates: { canonical: `/p/${post.id}` },
  };
}
