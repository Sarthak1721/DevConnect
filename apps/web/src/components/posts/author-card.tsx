import { isPossiblePostId } from '@devconnect/shared';
import { Avatar } from '@/components/ui/avatar';
import { ButtonLink } from '@/components/ui/button';
import { Aside } from '@/components/ui/page';
import { getPost } from '@/lib/server/posts';
import { getPublicProfile } from '@/lib/server/public-profile';

/**
 * Beside a post: who wrote it. Both calls are cached (the post is the same call as the page's). When one fails
 * there is no card: the post is what people came for. On a phone it stands below the comments and waits for them,
 * or they would push it away.
 */
export async function AuthorCard({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isPossiblePostId(id)) return null;
  const post = await getPost(id).catch(() => null);
  const profile = post && (await getPublicProfile(post.author.username).catch(() => null));
  if (!profile) return null;
  return (
    <Aside className="max-[62.75rem]:group-has-[[aria-busy=true]]/page:hidden">
      <section
        aria-labelledby="author-card"
        className="flex flex-col items-start gap-3 rounded-[18px] bg-surface p-5.5"
      >
        <Avatar person={profile} size={64} />
        <div className="w-full">
          <h2 id="author-card" className="text-lead leading-none!">
            {profile.name}
          </h2>
          <p className="mt-1 text-small wrap-anywhere text-muted">@{profile.username}</p>
        </div>
        {profile.headline && <p className="wrap-anywhere text-muted">{profile.headline}</p>}
        <ButtonLink href={`/u/${profile.username}`} size="small" className="bg-canvas">
          See the profile
        </ButtonLink>
      </section>
    </Aside>
  );
}
