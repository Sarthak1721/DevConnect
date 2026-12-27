'use client';

import type { ReactNode } from 'react';
import { useSession } from '@/hooks/use-session';

/**
 * For people without an account or signed out. Until the session is known, CSS goes by the hint cookie
 * (lib/start-script.ts), so nobody who is signed in sees it for a moment.
 */
export function VisitorOnly({ children }: { children: ReactNode }) {
  const { status } = useSession();
  if (status === 'authenticated') return null;
  return <div className={status === 'loading' ? 'signed-in:hidden' : undefined}>{children}</div>;
}
