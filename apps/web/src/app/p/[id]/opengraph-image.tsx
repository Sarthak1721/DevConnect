import { isPossiblePostId } from '@devconnect/shared';
import { notFound } from 'next/navigation';
import { hueOf } from '@/lib/hues';
import { initialsOf } from '@/lib/initials';
import { postExcerpt } from '@/lib/post-content';
import { getPost } from '@/lib/server/posts';
import { PersonFrame, SHARE_SIZE, sharePicture } from '@/lib/server/share/picture';
import { drawable } from '@/lib/server/share/text';

export const alt = 'A post on DevConnect';
export const size = SHARE_SIZE;
export const contentType = 'image/png';

export default async function PostPicture({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isPossiblePostId(id)) notFound();
  const post = await getPost(id);
  if (!post) notFound();

  const name = drawable(post.author.name) ?? `@${post.author.username}`;
  return sharePicture(
    <PersonFrame
      hue={hueOf(post.author.username)}
      initials={drawable(initialsOf(name.replace('@', '')))}
      username={post.author.username}
      faceSize={96}
      faceTop={64}
      fork
    >
      <div
        style={{
          display: 'block',
          marginTop: 82,
          fontSize: 40,
          fontWeight: 800,
          letterSpacing: '-0.02em',
          lineClamp: 1,
        }}
      >
        {name}
      </div>
      <div
        style={{
          display: 'block',
          marginTop: 24,
          fontSize: 46,
          lineHeight: 1.28,
          lineClamp: 5,
          wordBreak: 'break-word',
        }}
      >
        {drawable(postExcerpt(post.content, 320)) ?? 'A post on DevConnect'}
      </div>
    </PersonFrame>,
  );
}
