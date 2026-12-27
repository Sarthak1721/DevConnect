'use client';

import Link from 'next/link';
import { RequireAuth } from '@/components/auth/require-auth';
import { linkClass } from '@/components/ui/button';
import { ProfileEditor } from './profile-editor';

/**
 * The editor needs the signed-in user, which only exists in the browser. The key remounts the
 * whole editor if a different account signs in, so no form keeps the previous person's values.
 */
export function ProfileEditorGate() {
  return (
    <RequireAuth>
      {(user) => (
        <>
          <p className="mb-8.5 text-muted">
            Everything here is public. See it as others do:{' '}
            <Link href={`/u/${user.username}`} className={`${linkClass} text-ink wrap-anywhere`}>
              /u/{user.username}
            </Link>
            . Your password has its own page:{' '}
            <Link href="/settings/account" className={`${linkClass} text-ink`}>
              Account settings
            </Link>
          </p>
          <ProfileEditor key={user.id} user={user} />
        </>
      )}
    </RequireAuth>
  );
}
