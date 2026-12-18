import { z } from 'zod';
import { env, githubOAuthConfig, type GithubOAuthConfig } from '../../config/env';

/**
 * Every HTTP call the API makes to GitHub, in one place (docs/auth.md, ADRs 0017 and 0018).
 *
 * Rules that apply to every call:
 *  - the headers GitHub asks for: a User-Agent (required: requests without one are rejected), the
 *    JSON media type, and a pinned API version, so a new GitHub default can't change responses
 *    under us;
 *  - a timeout per call, so a slow GitHub can't hold a request (or the sync lock) for long;
 *  - redirects are followed, as GitHub's best practices ask, but the final answer must come from
 *    the origin we called: a redirect to anywhere else is refused (fetch also drops the
 *    Authorization header on a cross-origin redirect);
 *  - calls are made one after another, never concurrently (GitHub's best practices; the service
 *    awaits each one);
 *  - a failure is a GithubError with a kind and the HTTP status. GitHub's response body is never
 *    copied into an error, a log line or a response: it is untrusted and could echo what we sent.
 *
 * No token is stored anywhere. The user's access token lives only in the callback's local
 * variables: it reads GET /user once and is then deleted at GitHub (deleteGrant).
 */

/** The REST API version every request asks for (GitHub's current one, docs checked 2026-12-18). */
export const GITHUB_API_VERSION = '2026-03-10';

const USER_AGENT = 'DevConnect';
const TIMEOUT_MS = 5_000;

export type GithubFailure =
  | { kind: 'rate_limited'; status: number; retryAfterSeconds: number }
  | { kind: 'not_found'; status: number }
  | { kind: 'upstream'; status: number | null };

export class GithubError extends Error {
  readonly failure: GithubFailure;

  constructor(operation: string, failure: GithubFailure, options: { cause?: unknown } = {}) {
    // Only our own words: the operation, the kind and the status.
    super(
      `GitHub ${operation} failed (${failure.kind}, HTTP ${failure.status ?? 'none'})`,
      options,
    );
    this.name = 'GithubError';
    this.failure = failure;
  }
}

export type GithubClientConfig = GithubOAuthConfig & {
  /** https://github.com in production: the OAuth endpoints. */
  oauthUrl: string;
  /** https://api.github.com in production: the REST API. */
  apiUrl: string;
};

/** The configured client, or null when no OAuth App is set up (local development, unit tests). */
export function githubClientFromEnv(): GithubClient | null {
  const credentials = githubOAuthConfig();
  if (!credentials) return null;
  return createGithubClient({
    ...credentials,
    oauthUrl: env.GITHUB_OAUTH_URL,
    apiUrl: env.GITHUB_API_URL,
  });
}

export type RepoListResult =
  | { notModified: true; rateLimitRemaining: number | null }
  | { notModified: false; body: unknown; etag: string | null; rateLimitRemaining: number | null };

export type GithubClient = ReturnType<typeof createGithubClient>;

const tokenResponseSchema = z.object({
  // Visible ASCII, bounded: whatever we got goes back out in an Authorization header.
  access_token: z
    .string()
    .min(1)
    .max(512)
    .regex(/^[\x21-\x7e]+$/),
});

export function createGithubClient(config: GithubClientConfig) {
  const basicAuth = `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`;
  const apiHeaders = {
    'User-Agent': USER_AGENT,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
  };

  /** One call: timeout, redirects checked, network failures turned into GithubError. */
  async function call(
    operation: string,
    origin: string,
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(new URL(path, origin), {
        ...init,
        redirect: 'follow',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      // Timeout, DNS, connection refused, TLS: the cause names the network problem, never data.
      throw new GithubError(operation, { kind: 'upstream', status: null }, { cause: error });
    }
    if (!URL.canParse(response.url) || new URL(response.url).origin !== origin) {
      await response.body?.cancel();
      throw new GithubError(operation, { kind: 'upstream', status: response.status });
    }
    return response;
  }

  /** Throws the right GithubError for an unsuccessful response (and discards its body). */
  async function fail(operation: string, response: Response): Promise<never> {
    await response.body?.cancel();
    const rateLimit = rateLimitOf(response);
    if (rateLimit !== null) {
      throw new GithubError(operation, {
        kind: 'rate_limited',
        status: response.status,
        retryAfterSeconds: rateLimit,
      });
    }
    if (response.status === 404) {
      throw new GithubError(operation, { kind: 'not_found', status: 404 });
    }
    throw new GithubError(operation, { kind: 'upstream', status: response.status });
  }

  async function readJson(operation: string, response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch (error) {
      throw new GithubError(
        operation,
        { kind: 'upstream', status: response.status },
        { cause: error },
      );
    }
  }

  return {
    /** The authorize URL's base: where the browser is sent to approve the link. */
    authorizeEndpoint: new URL('/login/oauth/authorize', config.oauthUrl).href,
    clientId: config.clientId,

    /**
     * Exchanges the authorization code for the user's access token, proving with the PKCE verifier
     * that we started this flow. GitHub doesn't document the error format of this endpoint (it
     * answers 200 with an `error` field in practice), so anything without a usable access_token
     * is a failure, whatever the status.
     */
    async exchangeCode(input: {
      code: string;
      codeVerifier: string;
      redirectUri: string;
    }): Promise<string> {
      const operation = 'token exchange';
      const response = await call(operation, config.oauthUrl, '/login/oauth/access_token', {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          code: input.code,
          redirect_uri: input.redirectUri,
          code_verifier: input.codeVerifier,
        }),
      });
      if (!response.ok) return fail(operation, response);
      const parsed = tokenResponseSchema.safeParse(await readJson(operation, response));
      if (!parsed.success) {
        throw new GithubError(operation, { kind: 'upstream', status: response.status });
      }
      return parsed.data.access_token;
    },

    /** GET /user with the user's token: who authorized the app. Returns the raw body. */
    async getAuthenticatedUser(accessToken: string): Promise<unknown> {
      const operation = 'GET /user';
      const response = await call(operation, config.apiUrl, '/user', {
        headers: { ...apiHeaders, Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) return fail(operation, response);
      return readJson(operation, response);
    },

    /**
     * Deletes the user's authorization of our app at GitHub, with all its tokens: after the link,
     * no usable token exists anywhere, and the app disappears from the user's GitHub settings.
     * Basic auth with the app's credentials; the token only identifies whose grant to delete.
     */
    async deleteGrant(accessToken: string): Promise<void> {
      const operation = 'grant deletion';
      const response = await call(
        operation,
        config.apiUrl,
        `/applications/${encodeURIComponent(config.clientId)}/grant`,
        {
          method: 'DELETE',
          headers: { ...apiHeaders, Authorization: basicAuth, 'Content-Type': 'application/json' },
          body: JSON.stringify({ access_token: accessToken }),
        },
      );
      if (response.status !== 204) return fail(operation, response);
    },

    /**
     * The user's public repositories, most recently pushed first, at most 100 (one page: the
     * snapshot's cap). With the previous ETag GitHub can answer 304 Not Modified, which doesn't
     * count against our rate limit when the request is authorized, as this one is (app
     * credentials, 5,000 requests an hour for the app).
     */
    async listUserRepos(login: string, etag: string | null): Promise<RepoListResult> {
      const operation = 'GET /users/{login}/repos';
      const response = await call(
        operation,
        config.apiUrl,
        `/users/${encodeURIComponent(login)}/repos?type=owner&sort=pushed&per_page=100`,
        {
          headers: {
            ...apiHeaders,
            Authorization: basicAuth,
            ...(etag !== null && { 'If-None-Match': etag }),
          },
        },
      );
      const rateLimitRemaining = remainingOf(response);
      if (response.status === 304) {
        await response.body?.cancel();
        return { notModified: true, rateLimitRemaining };
      }
      if (!response.ok) return fail(operation, response);
      return {
        notModified: false,
        body: await readJson(operation, response),
        etag: response.headers.get('etag'),
        rateLimitRemaining,
      };
    },

    /** GET /user/{id}: the account by its numeric id, which never changes (renames do). */
    async getUserById(githubUserId: number): Promise<unknown> {
      const operation = 'GET /user/{id}';
      const response = await call(operation, config.apiUrl, `/user/${githubUserId}`, {
        headers: { ...apiHeaders, Authorization: basicAuth },
      });
      if (!response.ok) return fail(operation, response);
      return readJson(operation, response);
    },
  };
}

function remainingOf(response: Response): number | null {
  const value = response.headers.get('x-ratelimit-remaining');
  return value !== null && /^\d+$/.test(value) ? Number(value) : null;
}

/**
 * Seconds to wait if this response means "rate limited", else null. GitHub answers 403 or 429:
 * with `retry-after` (secondary limits) wait that long; with `x-ratelimit-remaining: 0` wait until
 * `x-ratelimit-reset` (epoch seconds). A 429 without either still means "slow down": a minute,
 * as GitHub's docs suggest. Clamped to 1 s – 1 h.
 */
export function rateLimitOf(response: Response, nowMs = Date.now()): number | null {
  if (response.status !== 403 && response.status !== 429) return null;
  const clamp = (seconds: number) => Math.min(Math.max(Math.ceil(seconds), 1), 3600);

  const retryAfter = response.headers.get('retry-after');
  if (retryAfter !== null && /^\d+$/.test(retryAfter)) return clamp(Number(retryAfter));

  if (response.headers.get('x-ratelimit-remaining') === '0') {
    const reset = response.headers.get('x-ratelimit-reset');
    const resetSeconds = reset !== null && /^\d+$/.test(reset) ? Number(reset) : null;
    return clamp(resetSeconds === null ? 60 : resetSeconds - nowMs / 1000);
  }
  return response.status === 429 ? 60 : null;
}
