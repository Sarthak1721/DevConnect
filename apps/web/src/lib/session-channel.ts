/**
 * Tells the site's other open tabs about a sign-out. Without it they would look signed in until their next
 * request fails. Only the fact is sent, never a token.
 */

const NAME = 'devconnect:session';
const SIGNED_OUT = 'signed-out';

// One object for sending and listening: a channel never hears itself. With two, the tab that deletes its account
// would hear its own message and leave for /login instead of the home page.
let channel: BroadcastChannel | null = null;

function open(): BroadcastChannel | null {
  if (typeof window === 'undefined') return null; // unit tests
  channel ??= new BroadcastChannel(NAME);
  return channel;
}

export function announceSignOut(): void {
  open()?.postMessage(SIGNED_OUT);
}

/** Returns how to stop listening. */
export function onSignOutElsewhere(callback: () => void): () => void {
  const listener = (event: MessageEvent) => {
    if (event.data === SIGNED_OUT) callback();
  };
  const opened = open();
  opened?.addEventListener('message', listener);
  return () => opened?.removeEventListener('message', listener);
}
