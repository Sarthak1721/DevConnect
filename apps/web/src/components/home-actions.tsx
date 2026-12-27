'use client';

import { useSession } from '@/hooks/use-session';
import { ButtonLink } from './ui/button';

/**
 * The start page's buttons. While the session loads, both first ones are there and CSS shows the right one, as in
 * the header (ui/account-menu.tsx): known before the first paint, on a page that is the same for everyone.
 */
export function HomeActions() {
  const { status } = useSession();
  return (
    <div className="flex flex-wrap gap-2.5">
      {status !== 'authenticated' && (
        <ButtonLink
          href="/register"
          variant="primary"
          className={status === 'loading' ? 'signed-in:hidden!' : ''}
        >
          Create an account
        </ButtonLink>
      )}
      {status !== 'anonymous' && (
        <ButtonLink
          href="/feed"
          variant="primary"
          className={status === 'loading' ? 'hidden! signed-in:inline-flex!' : ''}
        >
          Open your feed
        </ButtonLink>
      )}
      <ButtonLink href="/explore" className="bg-canvas">
        Read the latest posts
      </ButtonLink>
    </div>
  );
}
