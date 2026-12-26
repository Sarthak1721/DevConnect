'use client';

import type { AuthUser } from '@devconnect/shared';
import Link from 'next/link';
import { useState } from 'react';
import { logout, logoutEverywhere } from '@/lib/auth';
import { useSession } from '@/hooks/use-session';
import { Avatar } from './avatar';
import { buttonClass, ButtonLink } from './button';
import { Icon } from './icons';
import { Panel, PanelDivider, panelItemClass } from './panel';

const OPENER = `${buttonClass({ variant: 'quiet' })} pr-2! pl-1!`;

/**
 * The right end of the header: the account, or the ways to get one.
 *
 * While the session loads, both are there, and CSS shows the one that the hint cookie promises (lib/start-script.ts).
 * The disabled button is as big as the real one, so nothing moves when the answer comes.
 */
export function AccountMenu() {
  const session = useSession();
  if (session.status === 'authenticated') return <Account user={session.user} />;
  if (session.status === 'anonymous') return <Visitor className="flex" />;
  return (
    <>
      <button
        type="button"
        disabled
        aria-label="Your account"
        className={`${OPENER} hidden! opacity-100! signed-in:inline-flex!`}
      >
        <span className="size-9.5 rounded-full bg-surface" />
        <Icon name="chevron" size={18} />
      </button>
      <Visitor className="flex signed-in:hidden" />
    </>
  );
}

function Visitor({ className }: { className: string }) {
  return (
    <span className={`items-center gap-1.5 ${className}`}>
      <ButtonLink href="/login" variant="quiet" className="px-3.5!">
        Sign in
      </ButtonLink>
      <ButtonLink href="/register" variant="primary" className="hidden! sm:inline-flex!">
        Create an account
      </ButtonLink>
    </span>
  );
}

function Account({ user }: { user: AuthUser }) {
  const [pending, setPending] = useState<'logout' | 'everywhere' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: 'logout' | 'everywhere') {
    setPending(action);
    setError(null);
    try {
      // Ends the session in the store. This menu goes, and RequireAuth leaves a private page for /login.
      await (action === 'logout' ? logout() : logoutEverywhere());
    } catch {
      setError('Signing out failed. Please try again.');
      setPending(null);
    }
  }

  return (
    <Panel
      label={`Your account, @${user.username}`}
      button={
        <>
          <Avatar person={user} size={38} />
          <Icon name="chevron" size={18} />
        </>
      }
      buttonClassName={OPENER}
      panelClassName="top-13 right-0 w-70"
    >
      {(close) => (
        <>
          <p className="px-3.5 pt-2 pb-2.5 leading-snug wrap-anywhere">
            <span className="block font-bold">{user.name}</span>
            <span className="text-small text-muted">{user.email}</span>
          </p>
          <PanelDivider />
          <nav aria-label="Your profile and account">
            <Link href={`/u/${user.username}`} onClick={close} className={panelItemClass}>
              <Icon name="account" />
              Your profile
            </Link>
            <Link href="/settings/profile" onClick={close} className={panelItemClass}>
              <Icon name="pencil" />
              Edit profile
            </Link>
            <Link href="/settings/account" onClick={close} className={panelItemClass}>
              <Icon name="lock" />
              Password and account
            </Link>
          </nav>
          <PanelDivider />
          <button
            type="button"
            onClick={() => void run('logout')}
            disabled={pending !== null}
            className={panelItemClass}
          >
            <Icon name="sign-out" />
            {pending === 'logout' ? 'Signing out…' : 'Sign out'}
          </button>
          <button
            type="button"
            onClick={() => void run('everywhere')}
            disabled={pending !== null}
            className={panelItemClass}
          >
            <Icon name="sign-out" />
            {pending === 'everywhere' ? 'Signing out everywhere…' : 'Sign out on all devices'}
          </button>
          {error && (
            <p role="alert" className="px-3.5 py-2 text-small text-danger">
              {error}
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
