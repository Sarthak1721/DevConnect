import { isPossiblePostId } from '@devconnect/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { PostPageView } from '@/components/posts/post-page-view';
import { PostSkeleton } from '@/components/posts/post-skeleton';
import { postExcerpt } from '@/lib/post-content';
import { getPost } from '@/lib/server/posts';

/**
 * /p/<id>: one post, rendered on the server from the remote cache, like /u/<username>
 * (docs/adr/0014). The page awaits nothing, so its frame is a static shell served at once; the
 * post streams in behind the Suspense boundary.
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
