import { describe, expect, it } from 'vitest';
import { cloudinaryConfig, githubOAuthConfig, parseEnv } from './env';

// A made-up value in GitHub's format (40 hex characters): not a real secret.
const GITHUB_SECRET = '0123456789abcdef0123456789abcdef01234567';

// Made-up values in Cloudinary's format.
const CLOUDINARY = {
  CLOUDINARY_CLOUD_NAME: 'example-cloud',
  CLOUDINARY_API_KEY: '123456789012345',
  CLOUDINARY_API_SECRET: 'not_a_real_secret_0123456789',
};

// The variables without a default. Every test starts from them.
const required = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://devconnect:devconnect@127.0.0.1:5432/devconnect',
  REDIS_URL: 'redis://127.0.0.1:6379',
  JWT_ACCESS_SECRET: 'x'.repeat(43),
};

describe('parseEnv', () => {
  it('applies safe defaults when optional variables are missing', () => {
    expect(parseEnv(required)).toEqual({
      NODE_ENV: 'development',
      PORT: 4000,
      LOG_LEVEL: 'info',
      WEB_ORIGIN: 'http://localhost:3000',
      TRUST_PROXY_HOPS: 0,
      DATABASE_URL: required.DATABASE_URL,
      DATABASE_POOL_MAX: 10,
      REDIS_URL: required.REDIS_URL,
      JWT_ACCESS_SECRET: required.JWT_ACCESS_SECRET,
      JWT_ACCESS_TTL_SECONDS: 900,
      REFRESH_TOKEN_TTL_DAYS: 7,
      GITHUB_CLIENT_ID: undefined,
      GITHUB_CLIENT_SECRET: undefined,
      GITHUB_OAUTH_URL: 'https://github.com',
      GITHUB_API_URL: 'https://api.github.com',
      CLOUDINARY_CLOUD_NAME: undefined,
      CLOUDINARY_API_KEY: undefined,
      CLOUDINARY_API_SECRET: undefined,
      CLOUDINARY_API_URL: 'https://api.cloudinary.com',
      PWNED_PASSWORDS_URL: 'https://api.pwnedpasswords.com',
      PROXY_SECRETS: [],
      REQUIRE_PROXY_SECRET: false,
    });
  });

  it('converts numeric strings into numbers', () => {
    expect(
      parseEnv({
        ...required,
        PORT: '8080',
        TRUST_PROXY_HOPS: '2',
        DATABASE_POOL_MAX: '5',
        JWT_ACCESS_TTL_SECONDS: '600',
        REFRESH_TOKEN_TTL_DAYS: '14',
      }),
    ).toMatchObject({
      PORT: 8080,
      TRUST_PROXY_HOPS: 2,
      DATABASE_POOL_MAX: 5,
      JWT_ACCESS_TTL_SECONDS: 600,
      REFRESH_TOKEN_TTL_DAYS: 14,
    });
  });

  it('reduces WEB_ORIGIN to a bare origin (no path, no trailing slash)', () => {
    const env = parseEnv({ ...required, WEB_ORIGIN: 'https://devconnect.example.com/some/path/' });

    expect(env.WEB_ORIGIN).toBe('https://devconnect.example.com');
  });

  it('accepts both postgres:// and postgresql:// connection strings', () => {
    expect(() =>
      parseEnv({ ...required, DATABASE_URL: 'postgres://u:p@db.example.com/app' }),
    ).not.toThrow();
  });

  it('accepts a TLS Redis URL (rediss://), as managed Redis services require', () => {
    expect(() =>
      parseEnv({ ...required, REDIS_URL: 'rediss://default:secret@cache.example.com:6379' }),
    ).not.toThrow();
  });

  it('does not require TLS outside production (local URLs have no sslmode and use redis://)', () => {
    for (const NODE_ENV of ['development', 'test']) {
      expect(() =>
        parseEnv({
          ...required,
          NODE_ENV,
          DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/app',
          REDIS_URL: 'redis://127.0.0.1:6379',
        }),
      ).not.toThrow();
    }
  });

  it.each(['NODE_ENV', 'DATABASE_URL', 'REDIS_URL', 'JWT_ACCESS_SECRET'] as const)(
    'refuses to start without %s instead of guessing',
    (name) => {
      const source: Record<string, string | undefined> = { ...required };
      delete source[name];
      expect(() => parseEnv(source)).toThrow(name);
    },
  );

  it.each([
    ['PORT', { PORT: 'not-a-number' }],
    ['PORT', { PORT: '70000' }],
    ['NODE_ENV', { NODE_ENV: 'staging' }],
    ['WEB_ORIGIN', { WEB_ORIGIN: 'ftp://example.com' }],
    ['LOG_LEVEL', { LOG_LEVEL: 'loud' }],
    ['DATABASE_URL', { DATABASE_URL: 'mysql://u:p@localhost/app' }],
    ['DATABASE_POOL_MAX', { DATABASE_POOL_MAX: '0' }],
    ['REDIS_URL', { REDIS_URL: 'http://127.0.0.1:6379' }],
    ['JWT_ACCESS_SECRET', { JWT_ACCESS_SECRET: 'change-me' }],
    ['JWT_ACCESS_TTL_SECONDS', { JWT_ACCESS_TTL_SECONDS: '86400' }],
    ['REFRESH_TOKEN_TTL_DAYS', { REFRESH_TOKEN_TTL_DAYS: '365' }],
  ])('rejects an invalid %s with a message naming the variable', (name, source) => {
    expect(() => parseEnv({ ...required, ...source })).toThrow(name);
  });
});

describe('the proxy secret', () => {
  const [first, second] = ['first-fake-secret-', 'second-fake-secret-'].map((s) =>
    s.padEnd(43, 'x'),
  );

  it.each([
    ['', []],
    [first, [first]],
    [`${first}, ${second}`, [first, second]],
  ])('reads one or two secrets', (value, expected) => {
    expect(parseEnv({ ...required, PROXY_SECRETS: value }).PROXY_SECRETS).toEqual(expected);
  });

  it.each(['short', `${first},`, `${first},short`, `${first},${second},${first}`, `${first} x`])(
    'refuses a malformed value without quoting it (%#)',
    (value) => {
      let message = '';
      try {
        parseEnv({ ...required, PROXY_SECRETS: value });
      } catch (error) {
        message = String(error);
      }
      expect(message).toContain('PROXY_SECRETS');
      expect(message).not.toContain(first);
      expect(message).not.toContain('short');
    },
  );

  it('can only be required when there is one', () => {
    expect(() => parseEnv({ ...required, REQUIRE_PROXY_SECRET: 'true' })).toThrow('PROXY_SECRETS');
    expect(() => parseEnv({ ...required, REQUIRE_PROXY_SECRET: 'yes' })).toThrow('true or false');
    const env = parseEnv({ ...required, REQUIRE_PROXY_SECRET: 'true', PROXY_SECRETS: first });
    expect(env.REQUIRE_PROXY_SECRET).toBe(true);
  });
});

describe('parseEnv with NODE_ENV=production', () => {
  const production = {
    ...required,
    NODE_ENV: 'production',
    WEB_ORIGIN: 'https://devconnect.example.com',
    TRUST_PROXY_HOPS: '2',
    DATABASE_URL: 'postgresql://app:pw@db.example.com/app?sslmode=verify-full',
    REDIS_URL: 'rediss://default:pw@cache.example.com:6379',
    GITHUB_CLIENT_ID: 'Ov23liExampleClientId',
    GITHUB_CLIENT_SECRET: GITHUB_SECRET,
    ...CLOUDINARY,
  };

  it.each(Object.keys(CLOUDINARY))('requires %s', (name) => {
    expect(() => parseEnv({ ...production, [name]: '' })).toThrow(`Set ${name} in production`);
  });

  it('refuses another Cloudinary address, but accepts the real one', () => {
    expect(() =>
      parseEnv({ ...production, CLOUDINARY_API_URL: 'https://cloudinary.example.com' }),
    ).toThrow("CLOUDINARY_API_URL can't be overridden in production");
    expect(() =>
      parseEnv({ ...production, CLOUDINARY_API_URL: 'https://api.cloudinary.com' }),
    ).not.toThrow();
  });

  it('refuses another Pwned Passwords address, but accepts the real one', () => {
    expect(() =>
      parseEnv({ ...production, PWNED_PASSWORDS_URL: 'https://pwned.example.com' }),
    ).toThrow("PWNED_PASSWORDS_URL can't be overridden in production");
    expect(() =>
      parseEnv({ ...production, PWNED_PASSWORDS_URL: 'https://api.pwnedpasswords.com' }),
    ).not.toThrow();
  });

  it('accepts a complete production configuration', () => {
    expect(parseEnv(production)).toMatchObject({
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://devconnect.example.com',
      TRUST_PROXY_HOPS: 2,
    });
  });

  it.each(['WEB_ORIGIN', 'TRUST_PROXY_HOPS'] as const)(
    'refuses to fall back to the local default for %s',
    (name) => {
      const source: Record<string, string | undefined> = { ...production };
      delete source[name];
      expect(() => parseEnv(source)).toThrow(`Set ${name} explicitly in production`);
    },
  );

  it('treats an empty TRUST_PROXY_HOPS as missing, not as 0', () => {
    expect(() => parseEnv({ ...production, TRUST_PROXY_HOPS: '' })).toThrow('TRUST_PROXY_HOPS');
  });

  it('requires an https:// WEB_ORIGIN', () => {
    expect(() => parseEnv({ ...production, WEB_ORIGIN: 'http://devconnect.example.com' })).toThrow(
      'must be an https:// origin',
    );
  });

  it.each([
    ['no sslmode', 'postgresql://app:pw@db.example.com/app'],
    ['sslmode=require', 'postgresql://app:pw@db.example.com/app?sslmode=require'],
    // pg applies the last sslmode it reads, so a later one must not slip past the check.
    [
      'a second sslmode after verify-full',
      'postgresql://app:pw@db.example.com/app?sslmode=verify-full&sslmode=disable',
    ],
  ])('refuses a DATABASE_URL with %s', (_, DATABASE_URL) => {
    expect(() => parseEnv({ ...production, DATABASE_URL })).toThrow(
      'DATABASE_URL must use sslmode=verify-full',
    );
  });

  it('accepts sslmode=verify-full next to other parameters', () => {
    expect(() =>
      parseEnv({
        ...production,
        DATABASE_URL:
          'postgres://app:pw@db.example.com/app?application_name=api&sslmode=verify-full',
      }),
    ).not.toThrow();
  });

  it('refuses a REDIS_URL without TLS (redis://)', () => {
    expect(() =>
      parseEnv({ ...production, REDIS_URL: 'redis://default:pw@cache.example.com:6379' }),
    ).toThrow('REDIS_URL must be a rediss:// (TLS) URL');
  });

  it('never puts a connection string or its password into the error message', () => {
    const password = 'S3cretPassw0rd-xyz';
    const DATABASE_URL = `postgresql://app:${password}@db.example.com/app`;
    const REDIS_URL = `redis://default:${password}@cache.example.com:6379`;

    let message = '';
    try {
      parseEnv({ ...production, DATABASE_URL, REDIS_URL });
    } catch (error) {
      if (error instanceof Error) message = error.message;
    }

    // Both problems are reported, in one error...
    expect(message).toMatch(/DATABASE_URL[\s\S]*REDIS_URL/);
    // ...without the values themselves.
    expect(message).not.toContain(password);
    expect(message).not.toContain('db.example.com');
    expect(message).not.toContain('cache.example.com');
  });

  it('reports schema and production problems together, in one error', () => {
    const source: Record<string, string | undefined> = { ...production };
    delete source.JWT_ACCESS_SECRET;
    delete source.WEB_ORIGIN;

    expect(() => parseEnv(source)).toThrow(/JWT_ACCESS_SECRET[\s\S]*WEB_ORIGIN/);
  });
});

describe('GitHub OAuth settings', () => {
  const production = {
    ...required,
    NODE_ENV: 'production',
    WEB_ORIGIN: 'https://devconnect.example.com',
    TRUST_PROXY_HOPS: '2',
    DATABASE_URL: 'postgresql://app:pw@db.example.com/app?sslmode=verify-full',
    REDIS_URL: 'rediss://default:pw@cache.example.com:6379',
    GITHUB_CLIENT_ID: 'Ov23liExampleClientId',
    GITHUB_CLIENT_SECRET: GITHUB_SECRET,
    ...CLOUDINARY,
  };

  it('is optional outside production: linking is then unavailable', () => {
    expect(githubOAuthConfig(parseEnv(required))).toBeNull();
    // An empty line copied from .env.example counts as unset.
    expect(
      githubOAuthConfig(parseEnv({ ...required, GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '' })),
    ).toBeNull();
  });

  it('returns both credentials when both are set', () => {
    const env = parseEnv({
      ...required,
      GITHUB_CLIENT_ID: 'Ov23liExampleClientId',
      GITHUB_CLIENT_SECRET: GITHUB_SECRET,
    });
    expect(githubOAuthConfig(env)).toEqual({
      clientId: 'Ov23liExampleClientId',
      clientSecret: GITHUB_SECRET,
    });
  });

  it('refuses one credential without the other, naming the missing one', () => {
    expect(() => parseEnv({ ...required, GITHUB_CLIENT_ID: 'Ov23liExampleClientId' })).toThrow(
      'Set GITHUB_CLIENT_SECRET too',
    );
    expect(() => parseEnv({ ...required, GITHUB_CLIENT_SECRET: GITHUB_SECRET })).toThrow(
      'Set GITHUB_CLIENT_ID too',
    );
  });

  it('never puts the client secret into an error message', () => {
    const malformed = `${GITHUB_SECRET}!`;
    let message = '';
    try {
      parseEnv({
        ...required,
        GITHUB_CLIENT_ID: 'bad id with spaces',
        GITHUB_CLIENT_SECRET: malformed,
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('GITHUB_CLIENT_SECRET');
    expect(message).not.toContain(GITHUB_SECRET);
  });

  it('lets tests point GitHub at another server, outside production', () => {
    const env = parseEnv({
      ...required,
      GITHUB_OAUTH_URL: 'http://127.0.0.1:4011/',
      GITHUB_API_URL: 'http://127.0.0.1:4011',
    });
    expect(env.GITHUB_OAUTH_URL).toBe('http://127.0.0.1:4011');
    expect(env.GITHUB_API_URL).toBe('http://127.0.0.1:4011');
  });

  it('requires both credentials in production', () => {
    for (const name of ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET']) {
      const source: Record<string, string | undefined> = { ...production };
      delete source[name];
      expect(() => parseEnv(source)).toThrow(`Set ${name} in production`);
    }
  });

  it('refuses other GitHub addresses in production, but accepts the real ones written out', () => {
    expect(() => parseEnv({ ...production, GITHUB_API_URL: 'http://127.0.0.1:4011' })).toThrow(
      "GITHUB_API_URL can't be overridden in production",
    );
    expect(() =>
      parseEnv({ ...production, GITHUB_OAUTH_URL: 'https://github.example.com' }),
    ).toThrow("GITHUB_OAUTH_URL can't be overridden in production");
    expect(() =>
      parseEnv({
        ...production,
        GITHUB_OAUTH_URL: 'https://github.com',
        GITHUB_API_URL: 'https://api.github.com/',
      }),
    ).not.toThrow();
  });
});

describe('Cloudinary', () => {
  it('is off without its variables, and on with all three', () => {
    expect(cloudinaryConfig(parseEnv(required))).toBeNull();
    expect(cloudinaryConfig(parseEnv({ ...required, ...CLOUDINARY }))).toEqual({
      cloudName: CLOUDINARY.CLOUDINARY_CLOUD_NAME,
      apiKey: CLOUDINARY.CLOUDINARY_API_KEY,
      apiSecret: CLOUDINARY.CLOUDINARY_API_SECRET,
      apiUrl: 'https://api.cloudinary.com',
    });
  });

  it.each(Object.keys(CLOUDINARY))('refuses two values without %s', (name) => {
    expect(() => parseEnv({ ...required, ...CLOUDINARY, [name]: '' })).toThrow(`Set ${name} too`);
  });

  it.each(Object.keys(CLOUDINARY))('never quotes a wrong %s', (name) => {
    const value = 'wrong value!';
    const parse = () => parseEnv({ ...required, ...CLOUDINARY, [name]: value });
    expect(parse).toThrow(`${name} has an unexpected format`);
    expect(parse).not.toThrow(value);
  });
});
