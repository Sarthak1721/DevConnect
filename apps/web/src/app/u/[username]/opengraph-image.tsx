import { isPossibleUsername } from '@devconnect/shared';
import { notFound } from 'next/navigation';
import { hueOf } from '@/lib/hues';
import { initialsOf } from '@/lib/initials';
import { getPublicProfile } from '@/lib/server/public-profile';
import { PersonFrame, SHARE_SIZE, ShareChips, sharePicture } from '@/lib/server/share/picture';
import { drawable } from '@/lib/server/share/text';

export const alt = 'A developer profile on DevConnect';
export const size = SHARE_SIZE;
export const contentType = 'image/png';

export default async function ProfilePicture({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const lower = username.toLowerCase();
  if (!isPossibleUsername(lower)) notFound();
  const profile = await getPublicProfile(lower);
  if (!profile) notFound();

  const name = drawable(profile.name) ?? `@${profile.username}`;
  const headline = profile.headline && drawable(profile.headline);
  return sharePicture(
    <PersonFrame
      hue={hueOf(profile.username)}
      initials={drawable(initialsOf(name.replace('@', '')))}
      username={profile.username}
      faceSize={128}
      faceTop={150}
    >
      <div
        style={{
          display: 'block',
          marginTop: name.length <= 16 ? 146 : 96,
          fontSize: name.length <= 16 ? 104 : name.length <= 32 ? 88 : 68,
          fontWeight: 800,
          letterSpacing: '-0.04em',
          lineHeight: 1,
          lineClamp: 2,
          wordBreak: 'break-word',
        }}
      >
        {name}
      </div>
      {headline && (
        <div
          style={{ display: 'block', marginTop: 22, fontSize: 38, lineHeight: 1.3, lineClamp: 2 }}
        >
          {headline}
        </div>
      )}
      <ShareChips labels={profile.skills.flatMap((skill) => drawable(skill.name) ?? [])} />
    </PersonFrame>,
  );
}
