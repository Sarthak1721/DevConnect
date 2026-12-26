import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

/**
 * A fake GitHub for the integration tests: no test ever talks to the real one. It serves the
 * OAuth endpoints (github.com) and the REST endpoints (api.github.com) on one port, the one
 * vitest.integration.config.ts gives the API as GITHUB_OAUTH_URL and GITHUB_API_URL.
 *
 * It behaves like GitHub where our code depends on it, and checks what our code must get right:
 *  - the token exchange checks the client credentials, the code (known, unused, issued for this
 *    redirect URI) and PKCE: SHA-256(code_verifier) must equal the challenge sent to /authorize;
 *  - a failed exchange answers HTTP 200 with an `error` field, as GitHub does;
 *  - /users/{login}/repos sends an ETag and answers 304 to a matching If-None-Match;
 *  - modes for rate limiting and server errors, plus redirects, to test our reactions.
 * Every request is recorded (method, path, headers), so tests can check what was sent.
 */

export const FAKE_GITHUB_PORT = 4011;
export const FAKE_GITHUB_ORIGIN = `http://127.0.0.1:${FAKE_GITHUB_PORT}`;
/** The same server under another origin: a redirect there counts as leaving GitHub. */
export const FAKE_GITHUB_OTHER_ORIGIN = `http://localhost:${FAKE_GITHUB_PORT}`;

/** Must match vitest.integration.config.ts. */
export const FAKE_GITHUB_APP = {
  clientId: 'Ov23liIntegrationTests',
  clientSecret: 'integration_tests_only_not_a_real_secret',
};
const { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET } = FAKE_GITHUB_APP;

export type FakeUser = { id: number; login: string };

export type FakeRepo = {
  id: number;
  name: string;
  description?: string | null;
  language?: string | null;
  stargazers_count?: number;
  forks_count?: number;
  fork?: boolean;
  archived?: boolean;
  pushed_at?: string | null;
  /** Defaults to the account the repos are listed under. */
  owner?: FakeUser;
  html_url?: string;
};

export type RecordedRequest = {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
};

type IssuedCode = { userId: number; challenge: string; redirectUri: string; used: boolean };

export type FakeGithubOptions = {
  /** Another port lets the browser tests run beside the integration tests. */
  port?: number;
  /**
   * An account number it doesn't know becomes an account with one repository, the moment it signs in. For the
   * browser tests: they run in parallel, and each picks a random number instead of sharing a list.
   */
  inventAccounts?: boolean;
};

/** What the REST endpoints do: answer normally, or fail in one of GitHub's ways. */
export type ApiMode = 'ok' | 'rate_limited' | 'secondary_rate_limited' | 'server_error';

/** The body of a fake server error: tests check that none of it reaches our data or logs. */
export const FAKE_ERROR_BODY = '<html>upstream internals: do-not-copy-this</html>';

export class FakeGithub {
  private readonly server: Server;
  readonly users = new Map<number, FakeUser>();
  /** Repositories by owner id; listed under whatever login the owner has now. */
  readonly repos = new Map<number, FakeRepo[]>();
  readonly codes = new Map<string, IssuedCode>();
  readonly tokens = new Map<string, number>();
  readonly deletedGrants: string[] = [];
  readonly requests: RecordedRequest[] = [];
  apiMode: ApiMode = 'ok';
  /** When true, the token endpoint fails like GitHub does for a bad code (200 + error). */
  failTokenExchange = false;
  /** When true, grant deletion answers 422. */
  failGrantDeletion = false;
  /** Path → redirect target (absolute URL), answered with 301 before anything else. */
  readonly redirects = new Map<string, string>();
  /** Delay before answering /users/{login}/repos, in ms (to make two syncs overlap). */
  reposDelayMs = 0;

  private readonly port: number;
  private readonly inventAccounts: boolean;

  constructor({ port = FAKE_GITHUB_PORT, inventAccounts = false }: FakeGithubOptions = {}) {
    this.port = port;
    this.inventAccounts = inventAccounts;
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        res.statusCode = 500;
        res.end();
      });
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, '127.0.0.1', () => {
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Back to an empty GitHub, between tests. */
  reset(): void {
    this.users.clear();
    this.repos.clear();
    this.codes.clear();
    this.tokens.clear();
    this.deletedGrants.length = 0;
    this.requests.length = 0;
    this.redirects.clear();
    this.apiMode = 'ok';
    this.failTokenExchange = false;
    this.failGrantDeletion = false;
    this.reposDelayMs = 0;
  }

  addUser(user: FakeUser, repos: FakeRepo[] = []): FakeUser {
    this.users.set(user.id, { ...user });
    this.repos.set(user.id, repos);
    return user;
  }

  /** A GitHub rename: the id stays, the login changes. */
  rename(userId: number, login: string): void {
    const user = this.users.get(userId);
    if (!user) throw new Error(`No fake user ${userId}`);
    user.login = login;
  }

  /** Requests to a path (without the query string). */
  requestsTo(method: string, pathPrefix: string): RecordedRequest[] {
    return this.requests.filter((r) => r.method === method && r.path.startsWith(pathPrefix));
  }

  /**
   * Plays the browser at GitHub: opens the authorize URL as user `githubUserId` (who approves, or
   * denies with `deny`) and returns the query GitHub would send to the callback.
   */
  async authorize(
    authorizeUrl: string,
    githubUserId: number,
    options: { deny?: boolean } = {},
  ): Promise<URLSearchParams> {
    const url = new URL(authorizeUrl);
    url.searchParams.set('as', String(githubUserId));
    if (options.deny) url.searchParams.set('deny', '1');
    const response = await fetch(url, { redirect: 'manual' });
    const location = response.headers.get('location');
    if (response.status !== 302 || location === null) {
      throw new Error(`The fake /authorize answered ${response.status}`);
    }
    return new URL(location).searchParams;
  }

  // -------------------------------------------------------------------------------------------

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', FAKE_GITHUB_ORIGIN);
    const method = req.method ?? 'GET';
    this.requests.push({ method, path: url.pathname, headers: req.headers });
    const body = await readBody(req);

    const redirect = this.redirects.get(url.pathname);
    if (redirect !== undefined) {
      res.writeHead(301, { location: redirect }).end();
      return;
    }

    if (method === 'GET' && url.pathname === '/login/oauth/authorize') {
      this.authorizeEndpoint(url, res);
      return;
    }
    if (method === 'POST' && url.pathname === '/login/oauth/access_token') {
      this.tokenEndpoint(req, body, res);
      return;
    }

    // The REST API: modes first, as GitHub would refuse before doing anything.
    if (this.failApiCall(res)) return;

    if (method === 'GET' && url.pathname === '/user') {
      const userId = this.tokens.get(bearerOf(req) ?? '');
      const user = userId === undefined ? undefined : this.users.get(userId);
      if (!user) {
        json(res, 401, { message: 'Bad credentials' });
        return;
      }
      json(res, 200, userJson(user));
      return;
    }

    const grant = /^\/applications\/([^/]+)\/grant$/.exec(url.pathname);
    if (method === 'DELETE' && grant) {
      if (!this.hasAppCredentials(req) || grant[1] !== CLIENT_ID) {
        json(res, 404, { message: 'Not Found' });
        return;
      }
      const token = parseJson(body)?.access_token;
      if (this.failGrantDeletion || typeof token !== 'string' || !this.tokens.has(token)) {
        json(res, 422, { message: 'Validation Failed' });
        return;
      }
      // The grant goes with every token of this user for the app.
      const userId = this.tokens.get(token);
      for (const [other, owner] of this.tokens) if (owner === userId) this.tokens.delete(other);
      this.deletedGrants.push(token);
      res.writeHead(204).end();
      return;
    }

    if (!this.hasAppCredentials(req)) {
      json(res, 401, { message: 'Bad credentials' });
      return;
    }

    const reposOf = /^\/users\/([^/]+)\/repos$/.exec(url.pathname);
    if (method === 'GET' && reposOf) {
      await this.reposEndpoint(req, decodeURIComponent(reposOf[1] ?? ''), res);
      return;
    }

    const byId = /^\/user\/(\d+)$/.exec(url.pathname);
    if (method === 'GET' && byId) {
      const user = this.users.get(Number(byId[1]));
      if (!user) {
        json(res, 404, { message: 'Not Found' });
        return;
      }
      json(res, 200, userJson(user));
      return;
    }

    json(res, 404, { message: 'Not Found' });
  }

  private authorizeEndpoint(url: URL, res: ServerResponse): void {
    const params = url.searchParams;
    const redirectUri = params.get('redirect_uri') ?? '';
    const state = params.get('state') ?? '';
    const back = new URL(redirectUri);
    back.searchParams.set('state', state);
    if (params.get('deny') === '1') {
      back.searchParams.set('error', 'access_denied');
      back.searchParams.set('error_description', 'The user has denied your application access.');
    } else {
      if (params.get('client_id') !== CLIENT_ID || params.get('code_challenge_method') !== 'S256') {
        json(res, 400, { message: 'bad authorize request' });
        return;
      }
      const userId = Number(params.get('as'));
      if (this.inventAccounts && !this.users.has(userId)) this.inventAccount(userId);
      const code = randomBytes(10).toString('hex');
      this.codes.set(code, {
        userId,
        challenge: params.get('code_challenge') ?? '',
        redirectUri,
        used: false,
      });
      back.searchParams.set('code', code);
    }
    res.writeHead(302, { location: back.href }).end();
  }

  private inventAccount(id: number): void {
    const repo = {
      id,
      name: `project-${id}`,
      description: 'A small tool',
      language: 'TypeScript',
      stargazers_count: 7,
    };
    this.addUser({ id, login: `octo-${id}` }, [repo]);
  }

  private tokenEndpoint(req: IncomingMessage, body: string, res: ServerResponse): void {
    const form = new URLSearchParams(body);
    const issued = this.codes.get(form.get('code') ?? '');
    const verifier = form.get('code_verifier') ?? '';
    const valid =
      !this.failTokenExchange &&
      req.headers.accept === 'application/json' &&
      form.get('client_id') === CLIENT_ID &&
      form.get('client_secret') === CLIENT_SECRET &&
      issued !== undefined &&
      !issued.used &&
      issued.redirectUri === form.get('redirect_uri') &&
      createHash('sha256').update(verifier).digest('base64url') === issued.challenge;
    if (!valid) {
      json(res, 200, {
        error: 'bad_verification_code',
        error_description: 'The code passed is incorrect or expired.',
      });
      return;
    }
    issued.used = true;
    const token = `gho_fake_${randomBytes(12).toString('hex')}`;
    this.tokens.set(token, issued.userId);
    json(res, 200, { access_token: token, token_type: 'bearer', scope: '' });
  }

  private async reposEndpoint(req: IncomingMessage, login: string, res: ServerResponse) {
    if (this.reposDelayMs > 0) await new Promise((r) => setTimeout(r, this.reposDelayMs));
    const owner = [...this.users.values()].find(
      (user) => user.login.toLowerCase() === login.toLowerCase(),
    );
    if (!owner) {
      json(res, 404, { message: 'Not Found' });
      return;
    }
    const list = (this.repos.get(owner.id) ?? []).map((repo) => repoJson(owner, repo));
    const text = JSON.stringify(list);
    const etag = `W/"${createHash('sha256').update(text).digest('hex').slice(0, 32)}"`;
    const headers = { etag, 'x-ratelimit-remaining': '4999', 'x-ratelimit-limit': '5000' };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers).end();
      return;
    }
    res.writeHead(200, { ...headers, 'content-type': 'application/json' }).end(text);
  }

  private failApiCall(res: ServerResponse): boolean {
    switch (this.apiMode) {
      case 'ok':
        return false;
      case 'rate_limited':
        res
          .writeHead(403, {
            'content-type': 'application/json',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 120),
          })
          .end(JSON.stringify({ message: 'API rate limit exceeded' }));
        return true;
      case 'secondary_rate_limited':
        res
          .writeHead(429, { 'content-type': 'application/json', 'retry-after': '30' })
          .end(JSON.stringify({ message: 'You have exceeded a secondary rate limit' }));
        return true;
      case 'server_error':
        res.writeHead(502, { 'content-type': 'text/html' }).end(FAKE_ERROR_BODY);
        return true;
    }
  }

  private hasAppCredentials(req: IncomingMessage): boolean {
    const expected = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;
    return req.headers.authorization === expected;
  }
}

/** A repository as GitHub's list endpoint returns it. */
export function repoJson(owner: FakeUser, repo: FakeRepo) {
  const repoOwner = repo.owner ?? owner;
  return {
    id: repo.id,
    node_id: `R_${repo.id}`,
    name: repo.name,
    full_name: `${repoOwner.login}/${repo.name}`,
    private: false,
    owner: { id: repoOwner.id, login: repoOwner.login, type: 'User' },
    html_url: repo.html_url ?? `https://github.com/${repoOwner.login}/${repo.name}`,
    description: repo.description ?? null,
    fork: repo.fork ?? false,
    language: repo.language ?? null,
    stargazers_count: repo.stargazers_count ?? 0,
    watchers_count: repo.stargazers_count ?? 0,
    forks_count: repo.forks_count ?? 0,
    archived: repo.archived ?? false,
    visibility: 'public',
    pushed_at: repo.pushed_at === undefined ? '2026-12-01T10:00:00Z' : repo.pushed_at,
  };
}

function userJson(user: FakeUser) {
  return {
    id: user.id,
    login: user.login,
    avatar_url: `https://avatars.githubusercontent.com/u/${user.id}?v=4`,
    html_url: `https://github.com/${user.login}`,
    type: 'User',
  };
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

function bearerOf(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString();
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
