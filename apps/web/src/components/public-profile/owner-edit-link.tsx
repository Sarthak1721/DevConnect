'use client';

import Link from 'next/link';
import { useSession } from '@/hooks/use-session';

/**
 * "Edit profile", only for the profile's owner. The page itself is the same cached HTML for
 * everyone; this decides in the browser, from the session. On the server (and while the session
 * loads) it renders nothing, so the cached page never contains it.
 */
export function OwnerEditLink({ username }: { username: string }) {
  const session = useSession();
  if (session.status !== 'authenticated' || session.user.username !== username) return null;
  return (
    <Link
      href="/settings/profile"
      className="rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent"
    >
      Edit profile
    </Link>
  );
}
