'use client';

import { useEffect } from 'react';
import { endSession, restoreSession } from '@/lib/session';
import { onSignOutElsewhere } from '@/lib/session-channel';

/**
 * Mounted once, in the root layout: on every full page load, try to turn the refresh cookie back
 * into a session (the in-memory access token didn't survive the reload). From then on, a sign-out in another tab
 * ends it here too. Renders nothing.
 */
export function SessionRestorer() {
  useEffect(() => {
    void restoreSession();
    return onSignOutElsewhere(endSession);
  }, []);
  return null;
}
