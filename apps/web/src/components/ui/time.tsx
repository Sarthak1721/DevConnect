'use client';

import { useSyncExternalStore } from 'react';
import { formatUtcDateTime, formatUtcDay } from '@/lib/profile-format';
import { timeWords } from '@/lib/time-words';

// One clock for every time on the page, and only while there is one.
const MINUTE = 60_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let now: number | null = null;

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const tell of listeners) tell();
    }, MINUTE);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) clearInterval(timer);
  };
}

/** null until the clock runs: then the date is shown, as on the server. */
const getSnapshot = () => now;
const getServerSnapshot = () => null;

/**
 * "2 h ago", or the date from the second day on (lib/time-words.ts). The server and the first render say the
 * date, because a cached page can't know when it will be read: the words come after hydration.
 *
 * They stand in the place of the date, which stays there unseen. Words of another width would break the line
 * elsewhere on a phone, and everything below would jump.
 */
export function Time({ iso }: { iso: string }) {
  const at = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const date = formatUtcDay(iso.slice(0, 10));
  const words =
    at === null ? null : timeWords(iso, at, Intl.DateTimeFormat().resolvedOptions().timeZone);
  return (
    <time
      dateTime={iso}
      title={formatUtcDateTime(iso)}
      className="inline-grid whitespace-nowrap *:col-start-1 *:row-start-1"
    >
      <span className={words === null ? undefined : 'invisible'}>{date}</span>
      {words !== null && <span>{words}</span>}
    </time>
  );
}
