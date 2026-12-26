'use client';

import type { Author } from '@devconnect/shared';
import Image from 'next/image';
import { type CSSProperties, useState } from 'react';
import { hueOf } from '@/lib/hues';
import { avatarLoader } from '@/lib/image-loader';
import { initialsOf } from '@/lib/initials';

const CIRCLE = 'size-(--node) shrink-0 rounded-full print:hidden';

/**
 * Someone's circle in their colour: their photo in a ring, or their initials when they have none or it can't be
 * loaded. It always stands next to the visible name, so for screen readers it's decoration: an empty alt,
 * hidden initials.
 *
 * `size` is in CSS pixels. Without it the circle is as big as --node says: on the line (line-item.tsx) that
 * depends on the width of the page. Photos exist in 96 and 192 px (lib/image-loader.ts).
 */
export function Avatar({
  person,
  size,
  photo = size ?? 48,
}: {
  person: Author;
  size?: number;
  /** Without `size`: the largest --node, so that the photo is sharp enough for it. */
  photo?: number;
}) {
  const { username, name, avatarUrl } = person;
  // The address that failed, not just "failed": a new photo gets its own chance.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const style = size === undefined ? undefined : ({ '--node': `${size}px` } as CSSProperties);

  if (avatarUrl !== null && avatarUrl !== failedUrl) {
    return (
      <Image
        // A new element for a new photo: a reused one shows the old photo until the new one loads.
        key={avatarUrl}
        loader={avatarLoader}
        src={avatarUrl}
        alt=""
        width={photo}
        height={photo}
        onError={() => setFailedUrl(avatarUrl)}
        // GitHub's photos come from GitHub's servers: don't tell them which page is being read.
        referrerPolicy="no-referrer"
        data-hue={hueOf(username)}
        className={`${CIRCLE} border-3 border-hue bg-line object-cover`}
        style={style}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      data-hue={hueOf(username)}
      // Drawn by CSS: they are a picture, not a text. In a button they would count as its visible label, which
      // its name ("Your account, @ada") would then have to contain (WCAG 2.5.3).
      data-initials={initialsOf(name)}
      className={`${CIRCLE} inline-flex items-center justify-center overflow-hidden bg-hue text-[length:calc(var(--node)*0.36)] leading-none font-extrabold text-on-hue select-none before:content-[attr(data-initials)]`}
      style={style}
    />
  );
}
