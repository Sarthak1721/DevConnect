'use client';

import type { OwnProfile } from '@devconnect/shared';
import { type ChangeEvent, useId, useRef, useState } from 'react';
import { Avatar } from '@/components/ui/avatar';
import { ApiRequestError } from '@/lib/api-client';
import { removeAvatar, uploadAvatar } from '@/lib/images-api';
import { IMAGE_ACCEPT, ImageFileError, shrinkImage } from '@/lib/shrink-image';
import { secondaryButton } from './section-form';
import { usePhoto } from './use-photo';

const LAG = ' Your public profile may show the previous one for about a minute.';

function problemOf(error: unknown): string {
  return error instanceof ApiRequestError || error instanceof ImageFileError
    ? error.message
    : 'Something went wrong. Please try again.';
}

/** The profile photo. Like GitHub, not a form: choosing a file saves it at once. */
export function PhotoSection({ userId, profile }: { userId: string; profile: OwnProfile }) {
  const { photoChanged } = usePhoto(userId);
  const inputRef = useRef<HTMLInputElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();
  const hintId = useId();
  const isGithubPhoto = profile.avatarUrl !== null && !profile.hasOwnAvatar;

  async function run(action: 'upload' | 'remove', change: () => Promise<string>) {
    setBusy(action);
    setNotice(null);
    setError(null);
    try {
      setNotice(await change());
    } catch (caught) {
      setError(problemOf(caught));
    }
    setBusy(null);
  }

  function onChoose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // so that choosing the same file again counts as a change
    if (!file) return;
    void run('upload', async () => {
      const { avatarUrl } = await uploadAvatar(await shrinkImage(file));
      const updated = await photoChanged({ avatarUrl, hasOwnAvatar: true });
      return updated ? 'Photo saved.' : `Photo saved.${LAG}`;
    });
  }

  function onRemove() {
    void run('remove', async () => {
      const { avatarUrl } = await removeAvatar();
      const updated = await photoChanged({ avatarUrl, hasOwnAvatar: false });
      chooseRef.current?.focus(); // the Remove button, which had focus, is gone
      const next = avatarUrl === null ? '' : ' Your GitHub photo is shown now.';
      return `Photo removed.${next}${updated ? '' : LAG}`;
    });
  }

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-5 rounded-lg border border-line bg-surface p-6"
    >
      <div className="space-y-1">
        <h2 id={headingId} className="text-lg font-semibold">
          Photo
        </h2>
        <p id={hintId} className="text-sm text-muted">
          A JPEG, PNG or WebP image. It&apos;s cut to a square around its centre.
          {isGithubPhoto &&
            " This is your GitHub account's photo: upload one to show that instead."}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <Avatar person={profile} size={96} />
        <input ref={inputRef} type="file" accept={IMAGE_ACCEPT} onChange={onChoose} hidden />
        {/* aria-disabled, not disabled: a disabled button would lose the keyboard focus. */}
        <button
          ref={chooseRef}
          type="button"
          aria-describedby={hintId}
          aria-disabled={busy !== null}
          onClick={() => busy === null && inputRef.current?.click()}
          className={`${secondaryButton} aria-disabled:opacity-50`}
        >
          {busy === 'upload'
            ? 'Uploading photo…'
            : profile.hasOwnAvatar
              ? 'Change photo'
              : 'Upload photo'}
        </button>
        {profile.hasOwnAvatar && (
          <button
            type="button"
            aria-disabled={busy !== null}
            onClick={() => busy === null && onRemove()}
            className={`${secondaryButton} aria-disabled:opacity-50`}
          >
            {busy === 'remove' ? 'Removing…' : 'Remove photo'}
          </button>
        )}
      </div>

      <p role="status" className="text-sm text-success">
        {notice}
      </p>
      {error && (
        <p role="alert" className="rounded-md border border-danger px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
