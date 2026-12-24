'use client';

import type { Author } from '@devconnect/shared';
import Image from 'next/image';
import { useState } from 'react';
import { avatarLoader } from '@/lib/image-loader';
import { INITIALS_TEXT_COLOR, initialsColorOf, initialsOf } from '@/lib/initials';

/**
 * Someone's photo, or their initials when they have none or it can't be loaded. It always stands
 * next to the visible name, so for screen readers it's decoration: an empty alt, hidden initials.
 *
 * `size` is in CSS pixels, at most 96: next/image then offers the 96 px photo, and the 192 px one
 * for sharp screens where it's needed.
 */
export function Avatar({ person, size }: { person: Author; size: 32 | 40 | 56 | 96 }) {
  const { username, name, avatarUrl } = person;
  // The address that failed, not just "failed": a new photo gets its own chance.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (avatarUrl !== null && avatarUrl !== failedUrl) {
    return (
      <Image
        // A new element for a new photo: a reused one shows the old photo until the new one loads.
        key={avatarUrl}
        loader={avatarLoader}
        src={avatarUrl}
        alt=""
        width={size}
        height={size}
        onError={() => setFailedUrl(avatarUrl)}
        // GitHub's photos come from GitHub's servers: don't tell them which page is being read.
        referrerPolicy="no-referrer"
        className="shrink-0 rounded-full bg-line object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-medium select-none"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.4,
        lineHeight: 1,
        color: INITIALS_TEXT_COLOR,
        backgroundColor: initialsColorOf(username),
      }}
    >
      {initialsOf(name)}
    </span>
  );
}
