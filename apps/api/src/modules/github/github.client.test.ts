import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGithubClient, GITHUB_API_VERSION, GithubError, rateLimitOf } from './github.client';

const SECRET = 'unit_tests_only_not_a_real_client_secret';
const client = createGithubClient({
  clientId: 'Ov23liUnitTests',
  clientSecret: SECRET,
  oauthUrl: 'https://github.example',
  apiUrl: 'https://api.github.example',
});

/** A Response as fetch would return it, including its final URL (Response's constructor can't). */
function reply(
  url: string,
  status: number,
  body: unknown = null,
  headers: Record<string, string> = {},
): Response {
  const response = new Response(
    body === null ? null : typeof body === 'string' ? body : JSON.stringify(body),
    { status, headers },
  );
  Object.defineProperty(response, 'url', { value: url });
  return response;
}

/** The URL, init and body text of the n-th call to the stubbed fetch. */
function requestOf(fetchMock: ReturnType<typeof stubFetch>, n = 0) {
  const [input, init] = fetchMock.mock.calls[n] ?? [];
  const url = input instanceof URL ? input.href : typeof input === 'string' ? input : input?.url;
  const body = init?.body;
  const bodyText =
    typeof body === 'string' ? body : body instanceof URLSearchParams ? body.toString() : '';
  return { url, init, bodyText };
}

function stubFetch(response: Response) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** The error a call throws (fails the test if it doesn't throw a GithubError). */
async function failureOf(promise: Promise<unknown>): Promise<GithubError> {
  const error: unknown = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(GithubError);
  return error as GithubError;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('requests', () => {
  it('send the headers GitHub asks for, app credentials as Basic auth, and a timeout', async () => {
    const fetchMock = stubFetch(
      reply(
        'https://api.github.example/users/octocat/repos?type=owner&sort=pushed&per_page=100',
        200,
        [],
        {
          etag: 'W/"abc"',
          'x-ratelimit-remaining': '4999',
        },
      ),
    );

    const result = await client.listUserRepos('octocat', 'W/"old"');

    expect(result).toEqual({
      notModified: false,
      body: [],
      etag: 'W/"abc"',
      rateLimitRemaining: 4999,
    });
    const { url, init } = requestOf(fetchMock);
    expect(url).toBe(
      'https://api.github.example/users/octocat/repos?type=owner&sort=pushed&per_page=100',
    );
    const headers = new Headers(init?.headers);
    expect(headers.get('user-agent')).toBe('DevConnect');
    expect(headers.get('accept')).toBe('application/vnd.github+json');
    expect(headers.get('x-github-api-version')).toBe(GITHUB_API_VERSION);
    expect(headers.get('if-none-match')).toBe('W/"old"');
    expect(headers.get('authorization')).toBe(
      `Basic ${Buffer.from(`Ov23liUnitTests:${SECRET}`).toString('base64')}`,
    );
    expect(init?.redirect).toBe('follow');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('report a 304 as "not modified"', async () => {
    stubFetch(
      reply('https://api.github.example/users/octocat/repos', 304, null, {
        'x-ratelimit-remaining': '4999',
      }),
    );
    expect(await client.listUserRepos('octocat', 'W/"abc"')).toEqual({
      notModified: true,
      rateLimitRemaining: 4999,
    });
  });

  it('refuse an answer that a redirect brought from another origin', async () => {
    stubFetch(reply('https://elsewhere.example/user/1', 200, { id: 1, login: 'x' }));
    const error = await failureOf(client.getUserById(1));
    expect(error.failure.kind).toBe('upstream');
  });

  it('turn network failures into an upstream error', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed')));
    const error = await failureOf(client.getUserById(1));
    expect(error.failure).toEqual({ kind: 'upstream', status: null });
  });

  it("never put GitHub's response body into the error", async () => {
    stubFetch(
      reply('https://api.github.example/user/1', 502, '<html>internal details token=gho_x</html>'),
    );
    const error = await failureOf(client.getUserById(1));
    expect(error.failure).toEqual({ kind: 'upstream', status: 502 });
    expect(error.message).not.toContain('internal details');
    expect(error.message).not.toContain('gho_');
  });

  it('report a 404 as not found', async () => {
    stubFetch(reply('https://api.github.example/user/1', 404, { message: 'Not Found' }));
    expect((await failureOf(client.getUserById(1))).failure.kind).toBe('not_found');
  });
});

describe('exchangeCode', () => {
  it('posts the code, the verifier and the redirect URI, and returns the token', async () => {
    const fetchMock = stubFetch(
      reply('https://github.example/login/oauth/access_token', 200, {
        access_token: 'gho_unit_test_token',
        token_type: 'bearer',
        scope: '',
      }),
    );

    const token = await client.exchangeCode({
      code: 'the-code',
      codeVerifier: 'the-verifier',
      redirectUri: 'http://localhost:3000/api/v1/github/callback',
    });

    expect(token).toBe('gho_unit_test_token');
    const { init, bodyText } = requestOf(fetchMock);
    expect(new Headers(init?.headers).get('accept')).toBe('application/json');
    const body = new URLSearchParams(bodyText);
    expect(Object.fromEntries(body)).toEqual({
      client_id: 'Ov23liUnitTests',
      client_secret: SECRET,
      code: 'the-code',
      redirect_uri: 'http://localhost:3000/api/v1/github/callback',
      code_verifier: 'the-verifier',
    });
  });

  it("treats a 200 without an access token (GitHub's error answer) as a failure", async () => {
    stubFetch(
      reply('https://github.example/login/oauth/access_token', 200, {
        error: 'bad_verification_code',
        error_description: 'The code passed is incorrect or expired.',
      }),
    );
    const error = await failureOf(
      client.exchangeCode({
        code: 'x',
        codeVerifier: 'y',
        redirectUri: 'http://localhost:3000/cb',
      }),
    );
    expect(error.failure).toEqual({ kind: 'upstream', status: 200 });
    expect(error.message).not.toContain('incorrect');
  });
});

describe('deleteGrant', () => {
  it('sends the token in the body to the grant endpoint, with Basic auth', async () => {
    const fetchMock = stubFetch(
      reply('https://api.github.example/applications/Ov23liUnitTests/grant', 204),
    );
    await client.deleteGrant('gho_unit_test_token');
    const { url, init, bodyText } = requestOf(fetchMock);
    expect(url).toBe('https://api.github.example/applications/Ov23liUnitTests/grant');
    expect(init?.method).toBe('DELETE');
    expect(JSON.parse(bodyText)).toEqual({ access_token: 'gho_unit_test_token' });
    expect(new Headers(init?.headers).get('authorization')).toMatch(/^Basic /);
  });

  it('fails on anything but 204', async () => {
    stubFetch(reply('https://api.github.example/applications/Ov23liUnitTests/grant', 422));
    expect((await failureOf(client.deleteGrant('t'))).failure.kind).toBe('upstream');
  });
});

describe('rateLimitOf', () => {
  const now = 1_800_000_000_000;

  it('reads retry-after first (secondary limits)', () => {
    expect(rateLimitOf(reply('u', 403, null, { 'retry-after': '30' }), now)).toBe(30);
  });

  it('waits until the reset time when nothing is left', () => {
    const reset = String(now / 1000 + 120);
    expect(
      rateLimitOf(
        reply('u', 403, null, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }),
        now,
      ),
    ).toBe(120);
  });

  it('treats a bare 429 as a minute, and an ordinary 403 as no rate limit', () => {
    expect(rateLimitOf(reply('u', 429), now)).toBe(60);
    expect(rateLimitOf(reply('u', 403, null, { 'x-ratelimit-remaining': '42' }), now)).toBeNull();
    expect(rateLimitOf(reply('u', 500), now)).toBeNull();
  });

  it('stays within 1 s and 1 h', () => {
    expect(rateLimitOf(reply('u', 429, null, { 'retry-after': '0' }), now)).toBe(1);
    expect(rateLimitOf(reply('u', 429, null, { 'retry-after': '99999' }), now)).toBe(3600);
  });
});

describe('a rate-limited call', () => {
  it('throws rate_limited with the wait', async () => {
    stubFetch(
      reply('https://api.github.example/users/x/repos', 429, null, { 'retry-after': '45' }),
    );
    expect((await failureOf(client.listUserRepos('x', null))).failure).toEqual({
      kind: 'rate_limited',
      status: 429,
      retryAfterSeconds: 45,
    });
  });
});
