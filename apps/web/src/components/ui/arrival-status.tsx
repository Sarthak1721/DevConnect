'use client';

import { useEffect, useRef, useState } from 'react';
import {
  type Arrival,
  type ArrivalNotice,
  readArrival,
  scheduleArrival,
} from '@/lib/arrival-notice';

/**
 * A one-line message for a page reached with a one-word parameter in its address (lib/arrival-notice.ts),
 * like /u/<me>?deleted=1.
 *
 * The parameter is read from window.location in the browser, never on the server, so the cached
 * HTML stays the same for everyone: an empty status line. On arrival the parameter is
 * removed from the address at once; the message follows a moment later (scheduleArrival), and
 * focus moves to it, so keyboard users continue from here instead of the top of the page.
 */
export function ArrivalStatus<TValue extends string>({
  param,
  notices,
}: {
  param: string;
  /** A constant: it is read once. */
  notices: Readonly<Record<TValue, ArrivalNotice>>;
}) {
  const [notice, setNotice] = useState<ArrivalNotice | null>(null);
  const ref = useRef<HTMLParagraphElement>(null);
  // The first reading, kept: in development React runs effects twice, and the second run would
  // otherwise read the address after the first one cleaned it.
  const arrival = useRef<Arrival<TValue> | null>(null);

  // Read in an effect, not during render: after router.replace the address is only updated once
  // the new page has been committed, and effects run after that.
  useEffect(() => {
    arrival.current ??= readArrival(window.location.href, param, notices);
    const { cleanUrl } = arrival.current;
    if (cleanUrl) window.history.replaceState(null, '', cleanUrl);
    return scheduleArrival(arrival.current, (arrived) => {
      setNotice(arrived);
      ref.current?.focus();
    });
  }, [param, notices]);

  return (
    <p
      ref={ref}
      role="status"
      tabIndex={-1}
      className="text-sm font-medium text-success focus-visible:outline-2 focus-visible:outline-accent"
    >
      {notice?.text}
    </p>
  );
}
