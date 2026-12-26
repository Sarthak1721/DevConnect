import {
  apiSuccessSchema,
  type AuthSession,
  authSessionSchema,
  type AuthUser,
  SESSION_HINT_COOKIE_NAME,
} from '@devconnect/shared';

/**
 * The browser side of the session (docs/adr/0006, 0011): a tiny store outside React.
 *
 * The ACCESS TOKEN lives in a module variable: in memory only. Not in localStorage, where any
 * script injected through an XSS bug could read it and use it from anywhere; not in a cookie,
 * where the browser would attach it to requests by itself (CSRF). Reloading the page loses it,
 * which is fine: the REFRESH TOKEN, in its HttpOnly cookie, gets a new one (restoreSession).
 *
 * Only the browser ever changes this module's state: login, refresh and logout happen in event
 * handlers and effects, which don't run during server rendering. On the server every visitor is
 * "loading" (getServerSnapshot), so one visitor's session can never leak into another's page.
 */

export type SessionState =
  { status: 'loading' } | { status: 'anonymous' } | { status: 'authenticated'; user: AuthUser };

const LOADING: SessionState = { status: 'loading' };
const ANONYMOUS: SessionState = { status: 'anonymous' };

let state: SessionState = LOADING;
let accessToken: string | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function setState(next: SessionState): void {
  state = next;
  // What the script in <head> could only guess from the hint cookie (lib/start-script.ts). Some unit tests have
  // no document.
  if (typeof document !== 'undefined') {
    if (next.status === 'authenticated') document.documentElement.dataset.session = 'in';
    else delete document.documentElement.dataset.session;
  }
  for (const listener of listeners) listener();
}

// ---- The store interface React's useSyncExternalStore expects (see hooks/use-session.ts) ----

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getSnapshot = (): SessionState => state;

export const getServerSnapshot = (): SessionState => LOADING;

// ---- Token handling ---------------------------------------------------------------------------

export function getAccessToken(): string | null {
  return accessToken;
}

/** After login, registration or a refresh: keep the token, and plan the next refresh. */
export function startSession(session: AuthSession): void {
  accessToken = session.accessToken;
  // Refresh a minute before the token expires, so requests rarely meet an expired token. (If the
  // computer sleeps through that moment, refresh-on-401 in api-client.ts catches up.)
  clearTimeout(refreshTimer);
  const delaySeconds = Math.max(session.expiresIn - 60, session.expiresIn / 2);
  refreshTimer = setTimeout(() => {
    refreshSession().catch(() => {
      // Network trouble: the next API call will retry through refresh-on-401.
    });
  }, delaySeconds * 1000);
  setState({ status: 'authenticated', user: session.user });
}

/** The signed-in user's photo changed (profile editor). */
export function setSessionAvatar(avatarUrl: string | null): void {
  if (state.status !== 'authenticated') return;
  setState({ status: 'authenticated', user: { ...state.user, avatarUrl } });
}

export function endSession(): void {
  accessToken = null;
  clearTimeout(refreshTimer);
  setState(ANONYMOUS);
}

// ---- Refresh ----------------------------------------------------------------------------------

let refreshInFlight: Promise<AuthSession | null> | null = null;

/**
 * Trades the refresh cookie for a new session; resolves to null if there is no valid session.
 *
 * One refresh at a time:
 *  - within a tab, callers share the request in flight (ten 401s → one refresh);
 *  - across tabs, the Web Locks API queues them. All tabs share one cookie, and each refresh
 *    replaces it, so a second tab must wait for the first one's new cookie instead of racing
 *    it with the old one (which the server would take for a replayed, stolen token).
 */
export function refreshSession(): Promise<AuthSession | null> {
  refreshInFlight ??= withRefreshLock(callRefreshEndpoint).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

function withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  // Older browsers without Web Locks still work: the server's 10-second grace period covers them.
  if (typeof navigator === 'undefined' || !('locks' in navigator)) return task();
  return navigator.locks.request('devconnect:refresh', task);
}

/** How long a 429 asks us to wait: at least 1 s, and never longer than 5 s. */
function busyWaitMs(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'));
  return Math.min(Math.max(Number.isFinite(seconds) ? seconds : 0, 1), 5) * 1000;
}

/**
 * For a request whose answer replaces or deletes the session cookie itself (a new password, a deleted
 * account). It runs under the refresh lock, so that no tab refreshes with the old cookie in the
 * meantime and then finds itself signed out.
 *
 * The refresh comes first, on its own: it needs the same lock, and asking for that again while holding
 * it would wait forever. For the same reason `send` must never refresh (apiFetch: 'no-refresh').
 */
export async function withSessionLock<T>(send: () => Promise<T>): Promise<T> {
  // If the refresh fails, `send` most likely fails too, and with a message for the form.
  await refreshSession().catch(() => null);
  return withRefreshLock(send);
}

async function callRefreshEndpoint(): Promise<AuthSession | null> {
  // The browser attaches the dc_rt cookie by itself; JavaScript never sees it.
  const send = () => fetch('/api/v1/auth/refresh', { method: 'POST', cache: 'no-store' });
  let response = await send();
  if (response.status === 429) {
    // Many people on one address, or a burst of requests: the session is fine. Without a second try
    // the page would look signed out.
    await new Promise((resolve) => setTimeout(resolve, busyWaitMs(response)));
    response = await send();
  }
  if (response.status === 401) {
    endSession();
    return null;
  }
  if (!response.ok) throw new Error(`Refreshing the session failed (HTTP ${response.status})`);

  const session = apiSuccessSchema(authSessionSchema).parse(await response.json()).data;
  startSession(session);
  return session;
}

/**
 * On page load: the access token died with the previous page, but the refresh cookie may still
 * be valid. Ends in "authenticated" or "anonymous", never stuck in "loading".
 */
export async function restoreSession(): Promise<void> {
  // The refresh cookie is invisible to JavaScript (HttpOnly), but its companion hint cookie isn't.
  // No hint means no refresh cookie: a visitor who isn't signed in costs no request at all.
  if (!document.cookie.split('; ').includes(`${SESSION_HINT_COOKIE_NAME}=1`)) {
    endSession();
    return;
  }
  try {
    await refreshSession();
  } catch {
    // API unreachable: treat as signed out for now; a later action will retry.
    endSession();
  }
}
