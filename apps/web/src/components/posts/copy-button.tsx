'use client';

import { type MouseEvent, useEffect, useState, useSyncExternalStore } from 'react';
// Relative, like in post-content.tsx: its unit test renders this too.
import { Icon } from '../ui/icons';

const never = () => () => {};
const canCopy = () => 'clipboard' in navigator;
const unknown = () => false;

/**
 * Copies the code of the block it stands in. Read from the page, not given as a prop: that would send every code
 * block to the browser twice.
 *
 * Not in the server's HTML, because only the browser knows if it can copy (not without HTTPS). The row has its
 * height without it, so nothing moves.
 */
export function CopyButton() {
  const available = useSyncExternalStore(never, canCopy, unknown);
  // How often it was copied, so that a second click starts the two seconds again.
  const [copies, setCopies] = useState(0);

  useEffect(() => {
    if (copies === 0) return;
    const timer = setTimeout(() => setCopies(0), 2000);
    return () => clearTimeout(timer);
  }, [copies]);

  async function copy(event: MouseEvent<HTMLButtonElement>) {
    const code = event.currentTarget.closest('figure')?.querySelector('pre')?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(code);
      setCopies((before) => before + 1);
    } catch {
      // The browser refused. The text can still be selected.
    }
  }

  if (!available) return null;
  return (
    <span className="ml-auto">
      <button
        type="button"
        onClick={(event) => void copy(event)}
        className="inline-flex min-h-9 cursor-pointer items-center gap-1.75 rounded-full px-3 text-small leading-none font-medium text-muted hover:text-ink"
      >
        <Icon name={copies > 0 ? 'check' : 'copy'} size={17} />
        {copies > 0 ? 'Copied' : 'Copy'}
        <span className="sr-only"> the code</span>
      </button>
      <span role="status" className="sr-only">
        {copies > 0 && 'Copied.'}
      </span>
    </span>
  );
}
