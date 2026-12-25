'use client';

import type { AuthUser } from '@devconnect/shared';
import Link from 'next/link';
import { useState } from 'react';
import { Avatar } from '@/components/ui/avatar';
import { logout, logoutEverywhere } from '@/lib/auth';

/** Who is signed in, their profile and account links, and the two ways to sign out. */
export function AccountPanel({ user }: { user: AuthUser }) {
  const [pending, setPending] = useState<'logout' | 'everywhere' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: 'logout' | 'everywhere') {
    setPending(action);
    setError(null);
    try {
      // Ends the session in the store; RequireAuth (around this page) then leaves for /login.
      await (action === 'logout' ? logout() : logoutEverywhere());
    } catch {
      setError('Signing out failed. Please try again.');
      setPending(null);
    }
  }

  return (
    <section className="space-y-6 rounded-lg border border-line bg-surface p-6">
      <div className="flex items-center gap-4">
        <Avatar person={user} size={56} />
        <div className="min-w-0 space-y-1">
          <p className="text-sm text-muted">Signed in as</p>
          <p className="text-xl font-semibold break-words">{user.name}</p>
          <p className="font-mono text-sm break-words text-muted">
            @{user.username} · {user.email}
          </p>
        </div>
      </div>

      <nav
        aria-label="Your profile and account"
        className="flex flex-wrap gap-4 text-sm font-medium"
      >
        <Link href="/settings/profile" className="underline underline-offset-4">
          Edit profile
        </Link>
        <Link href={`/u/${user.username}`} className="underline underline-offset-4">
          View public profile
        </Link>
        <Link href="/settings/account" className="underline underline-offset-4">
          Account settings
        </Link>
      </nav>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void run('logout')}
          disabled={pending !== null}
          className="rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {pending === 'logout' ? 'Signing out…' : 'Sign out'}
        </button>
        <button
          type="button"
          onClick={() => void run('everywhere')}
          disabled={pending !== null}
          className="rounded-md border border-line px-4 py-2 text-sm font-medium hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {pending === 'everywhere' ? 'Signing out everywhere…' : 'Sign out on all devices'}
        </button>
      </div>
    </section>
  );
}
