import { io } from 'next/cache';
import Link from 'next/link';
import { linkClass } from '@/components/ui/button';
import { Aside, AsideSection } from '@/components/ui/page';
import { hueOf } from '@/lib/hues';
import { postExcerpt } from '@/lib/post-content';
import { getLatestPostsFirstPage } from '@/lib/server/posts';

/**
 * Beside the feed: three posts of the cached first page of /explore. Nothing when they can't be loaded, and
 * nothing beside an empty feed, which shows all of them itself (feed-posts.tsx marks that state; only the browser
 * knows it).
 *
 * On a phone it stands below the feed and comes only with the posts: one short post is lower than its skeleton, and
 * the aside would jump up into view.
 */
export async function LatestAside() {
  await io(); // as on /explore (app/explore/page.tsx): not prerendered at build time
  const page = await getLatestPostsFirstPage().catch(() => null);
  if (!page || page.posts.length === 0) return null;
  return (
    <Aside className="group-has-data-empty-feed/page:hidden max-[62.75rem]:group-has-[[aria-busy=true]]/page:hidden min-[62.75rem]:pt-15.5">
      <AsideSection title="New from everyone">
        <ul className="grid gap-4.5">
          {page.posts.slice(0, 3).map((post) => (
            <li key={post.id}>
              <Link href={`/p/${post.id}`} className="group flex gap-3 rounded-md">
                <span
                  aria-hidden="true"
                  data-hue={hueOf(post.author.username)}
                  className="mt-1.5 size-3.5 shrink-0 rounded-full bg-hue"
                />
                <span className="min-w-0 wrap-anywhere">
                  <b className="block group-hover:underline">{post.author.name}</b>
                  <span className="text-muted">
                    {postExcerpt(post.content, 80) || 'A post with code'}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-4.5">
          <Link href="/explore" className={linkClass}>
            All latest posts
          </Link>
        </p>
      </AsideSection>
    </Aside>
  );
}
