import { z } from 'zod';

/**
 * Every environment variable the API reads is declared and validated here, in one place.
 * A missing or malformed value stops the server at startup with a clear message,
 * instead of failing later in the middle of a request.
 *
 * Variables are added in the phase that first needs them.
 */
function emptyToUndefined(value: unknown): unknown {
  return value === '' ? undefined : value;
}

/** GitHub's real addresses: the defaults, and the only values production accepts. */
const GITHUB_DEFAULTS = {
  GITHUB_OAUTH_URL: 'https://github.com',
  GITHUB_API_URL: 'https://api.github.com',
} as const;

/** Cloudinary's real address: the default, and the only value production accepts. */
const CLOUDINARY_API_URL = 'https://api.cloudinary.com';

/** Pwned Passwords' real address: the default, and the only value production accepts. */
const PWNED_PASSWORDS_URL = 'https://api.pwnedpasswords.com';

const CLOUDINARY_CREDENTIALS = [
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
] as const;

const envSchema = z.object({
  // Required, with no default: a server that quietly fell back to 'development' would put debug
  // details (stack traces) into its error responses. Locally apps/api/.env sets it; in production,
  // render.yaml does.
  NODE_ENV: z.enum(['development', 'test', 'production'], {
    error: 'Set NODE_ENV to development, test or production',
  }),

  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // Browsers send Origin as scheme://host:port with no path or trailing slash,
  // so normalise the value to exactly that form, or CORS comparisons would never match.
  // The default only suits local development: production must set it (see PRODUCTION_RULES).
  WEB_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .default('http://localhost:3000')
    .transform((value) => new URL(value).origin),

  // How many reverse proxies (load balancer, CDN) sit in front of the API.
  // Express uses it to find the real client IP in X-Forwarded-For.
  // 0 suits local development; production must state its real value (docs/deployment.md).
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),

  // PostgreSQL connection string: postgresql://user:password@host:port/database
  // Required, with no default: a production server must never quietly fall back to localhost.
  // It contains a password, so it is never logged.
  DATABASE_URL: z.url({
    protocol: /^postgres(ql)?$/,
    error: 'Set DATABASE_URL to a postgresql:// connection string (see apps/api/.env.example)',
  }),

  // Most connections this process opens at once. Managed databases cap total connections,
  // so this is set deliberately per environment.
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  // Redis: rate-limit counters now; locks and OAuth state in later phases. redis:// locally,
  // rediss:// (TLS) in production, where anything else is refused (see productionProblems).
  // Required like DATABASE_URL: no silent fallback to localhost.
  REDIS_URL: z.url({
    protocol: /^rediss?$/,
    error: 'Set REDIS_URL to a redis:// or rediss:// URL (see apps/api/.env.example)',
  }),

  // Signs access tokens (HMAC-SHA256). Whoever knows it can sign in as anyone, so it must be long
  // and random (43+ characters = 32 random bytes in base64url), different in every environment,
  // and never committed or logged. apps/api/.env.example shows how to generate one.
  JWT_ACCESS_SECRET: z
    .string({ error: 'Set JWT_ACCESS_SECRET (apps/api/.env.example shows how to generate one)' })
    .min(43, {
      error:
        'JWT_ACCESS_SECRET is too short: use 32 random bytes (apps/api/.env.example shows how)',
    }),

  // Lifetime of an access token, in seconds. Short on purpose: a stolen one can't be revoked.
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),

  // A refresh token unused for this many days expires. Every refresh issues a new one, so an
  // active user stays signed in, up to the 30-day cap per login (see modules/auth).
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),

  // GitHub OAuth App (Phase 5, docs/auth.md). Optional in development and test: without them the
  // endpoints that call GitHub answer 503 "isn't configured". Required in production
  // (productionProblems). Both or neither (see githubCredentialProblems).
  // The client id is public (it appears in every authorize URL); the secret is not, so its
  // messages never quote the value. Empty counts as unset, like a blank line in .env.example.
  GITHUB_CLIENT_ID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,100}$/, { error: 'GITHUB_CLIENT_ID has an unexpected format' })
      .optional(),
  ),
  GITHUB_CLIENT_SECRET: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9_]{20,100}$/, {
        error: 'GITHUB_CLIENT_SECRET has an unexpected format (copy it again from GitHub)',
      })
      .optional(),
  ),

  // Where GitHub lives. Overridable only outside production, so integration tests can point the
  // API at a fake GitHub server; production refuses any other value (productionProblems).
  GITHUB_OAUTH_URL: z
    .url({ protocol: /^https?$/ })
    .default(GITHUB_DEFAULTS.GITHUB_OAUTH_URL)
    .transform((value) => new URL(value).origin),
  GITHUB_API_URL: z
    .url({ protocol: /^https?$/ })
    .default(GITHUB_DEFAULTS.GITHUB_API_URL)
    .transform((value) => new URL(value).origin),

  // Cloudinary stores the uploaded images (Phase 10, docs/adr/0025). Like GitHub's credentials:
  // optional locally (uploads then answer 503 "isn't configured"), all three or none, required in
  // production. No message ever quotes a value.
  CLOUDINARY_CLOUD_NAME: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,100}$/, { error: 'CLOUDINARY_CLOUD_NAME has an unexpected format' })
      .optional(),
  ),
  CLOUDINARY_API_KEY: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[0-9]{6,30}$/, {
        error: 'CLOUDINARY_API_KEY has an unexpected format (digits only)',
      })
      .optional(),
  ),
  CLOUDINARY_API_SECRET: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9_-]{20,100}$/, {
        error: 'CLOUDINARY_API_SECRET has an unexpected format (copy it again from Cloudinary)',
      })
      .optional(),
  ),
  // Overridable only outside production, for the tests' fake Cloudinary.
  CLOUDINARY_API_URL: z
    .url({ protocol: /^https?$/ })
    .default(CLOUDINARY_API_URL)
    .transform((value) => new URL(value).origin),

  // New passwords are checked against known data breaches (docs/adr/0034): free, no account needed.
  // Overridable only outside production, for the tests' fake service.
  PWNED_PASSWORDS_URL: z
    .url({ protocol: /^https?$/ })
    .default(PWNED_PASSWORDS_URL)
    .transform((value) => new URL(value).origin),

  // Proof that a request came through our website (docs/adr/0032). The web app sends the secret with
  // every request; the API compares. Two, separated by a comma, while one replaces the other. Without
  // any, nothing is checked, so local work needs none. No message ever quotes a value.
  PROXY_SECRETS: z.preprocess(
    (value) => (typeof value === 'string' && value !== '' ? value.split(',') : []),
    z
      .array(
        z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9_-]{32,200}$/, {
            error: 'Each secret in PROXY_SECRETS needs at least 32 characters: A-Z a-z 0-9 _ -',
          }),
      )
      .max(2, { error: 'PROXY_SECRETS holds one secret, or two while replacing it' }),
  ),
  // Whether requests without a secret are refused. Switched on only after the web app sends it.
  REQUIRE_PROXY_SECRET: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false'], { error: 'REQUIRE_PROXY_SECRET must be true or false' })
      .default('false')
      .transform((value) => value === 'true'),
  ),
});

export type Env = z.infer<typeof envSchema>;

type EnvSource = Record<string, string | undefined>;

/**
 * Production rules, on top of the schema. Two defaults above are right on a laptop and wrong on a
 * deployed server, where a forgotten variable must stop the server instead of quietly changing
 * how it behaves:
 *  - WEB_ORIGIN would stay http://localhost:3000, so every real sign-in would get 403;
 *  - TRUST_PROXY_HOPS would stay 0, so every visitor would share the load balancer's IP address,
 *    and one person's failed logins would rate-limit everyone.
 *
 * Two connection strings must also use TLS there. Without these checks a URL that passes the
 * schema can still be wrong: during the smoke test a DATABASE_URL without sslmode was accepted, and
 * the API only failed at its first query ("connection is insecure"). Failing at startup instead
 * keeps the previous deploy serving and names the variable at fault.
 *  - DATABASE_URL must use sslmode=verify-full (encrypted, and the server's certificate checked);
 *  - REDIS_URL must use rediss:// (TLS).
 * The messages never contain the URLs: both carry a password.
 */
const REQUIRED_IN_PRODUCTION = ['WEB_ORIGIN', 'TRUST_PROXY_HOPS'] as const;

function productionProblems(source: EnvSource): string[] {
  if (source.NODE_ENV !== 'production') return [];

  const problems: { variable: string; message: string }[] = [];
  for (const variable of REQUIRED_IN_PRODUCTION) {
    // Empty counts as missing: z.coerce.number() would silently turn '' into 0.
    if (!source[variable]) {
      problems.push({
        variable,
        message: `Set ${variable} explicitly in production: its local default doesn't apply there (docs/deployment.md)`,
      });
    }
  }

  const origin = source.WEB_ORIGIN;
  if (origin && URL.canParse(origin) && new URL(origin).protocol !== 'https:') {
    problems.push({
      variable: 'WEB_ORIGIN',
      message:
        'WEB_ORIGIN must be an https:// origin in production (the session cookies are Secure)',
    });
  }

  const databaseUrl = source.DATABASE_URL;
  if (databaseUrl && URL.canParse(databaseUrl)) {
    // getAll, not get: pg reads every query parameter in order and the last sslmode wins, so
    // '?sslmode=verify-full&sslmode=disable' must not pass.
    const sslModes = new URL(databaseUrl).searchParams.getAll('sslmode');
    if (sslModes.length === 0 || sslModes.some((mode) => mode !== 'verify-full')) {
      problems.push({
        variable: 'DATABASE_URL',
        message:
          'DATABASE_URL must use sslmode=verify-full in production (encrypted, server certificate checked; docs/deployment.md)',
      });
    }
  }

  const redisUrl = source.REDIS_URL;
  if (redisUrl && URL.canParse(redisUrl) && new URL(redisUrl).protocol !== 'rediss:') {
    problems.push({
      variable: 'REDIS_URL',
      message: 'REDIS_URL must be a rediss:// (TLS) URL in production (docs/deployment.md)',
    });
  }

  for (const variable of ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'] as const) {
    if (!source[variable]) {
      problems.push({
        variable,
        message: `Set ${variable} in production: GitHub linking needs the production OAuth App (docs/deployment.md)`,
      });
    }
  }
  for (const variable of ['GITHUB_OAUTH_URL', 'GITHUB_API_URL'] as const) {
    const value = source[variable];
    if (
      value !== undefined &&
      (!URL.canParse(value) || new URL(value).origin !== GITHUB_DEFAULTS[variable])
    ) {
      problems.push({
        variable,
        message: `${variable} can't be overridden in production: remove it (its default is ${GITHUB_DEFAULTS[variable]})`,
      });
    }
  }

  for (const variable of CLOUDINARY_CREDENTIALS) {
    if (!source[variable]) {
      problems.push({
        variable,
        message: `Set ${variable} in production: images are stored at Cloudinary (docs/deployment.md)`,
      });
    }
  }
  for (const [variable, real] of [
    ['CLOUDINARY_API_URL', CLOUDINARY_API_URL],
    ['PWNED_PASSWORDS_URL', PWNED_PASSWORDS_URL],
  ] as const) {
    const value = source[variable];
    if (value !== undefined && (!URL.canParse(value) || new URL(value).origin !== real)) {
      problems.push({
        variable,
        message: `${variable} can't be overridden in production: remove it (its default is ${real})`,
      });
    }
  }

  // The same layout as z.prettifyError, so both kinds of problem read alike.
  return problems.map(({ variable, message }) => `✖ ${message}\n  → at ${variable}`);
}

/**
 * GitHub's client id and secret work only as a pair: one without the other is a half-finished
 * setup, so it stops the server in every environment instead of failing at the first link.
 */
function githubCredentialProblems(source: EnvSource): string[] {
  const hasId = Boolean(source.GITHUB_CLIENT_ID);
  const hasSecret = Boolean(source.GITHUB_CLIENT_SECRET);
  if (hasId === hasSecret) return [];
  const [variable, other] = hasId
    ? ['GITHUB_CLIENT_SECRET', 'GITHUB_CLIENT_ID']
    : ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'];
  return [
    `✖ Set ${variable} too: ${other} is set, and they only work as a pair\n  → at ${variable}`,
  ];
}

/** Cloudinary's three values work only together (the same reasoning as for GitHub's pair). */
function cloudinaryCredentialProblems(source: EnvSource): string[] {
  const missing = CLOUDINARY_CREDENTIALS.filter((variable) => !source[variable]);
  if (missing.length === CLOUDINARY_CREDENTIALS.length) return [];
  return missing.map(
    (variable) =>
      `✖ Set ${variable} too: the three CLOUDINARY_ values only work together\n  → at ${variable}`,
  );
}

/** Refusing everyone without a secret, with no secret to compare with, would refuse everyone. */
function proxySecretProblems(source: EnvSource): string[] {
  if (source.REQUIRE_PROXY_SECRET !== 'true' || source.PROXY_SECRETS) return [];
  return [
    '✖ Set PROXY_SECRETS too: REQUIRE_PROXY_SECRET refuses every request without one\n  → at PROXY_SECRETS',
  ];
}

/** Validates a set of variables. Exported separately so tests can pass their own values. */
export function parseEnv(source: EnvSource): Env {
  const result = envSchema.safeParse(source);
  // Report every problem at once: on a hosting platform, each round of fixes costs a deploy.
  const problems = [
    ...(result.success ? [] : [z.prettifyError(result.error)]),
    ...productionProblems(source),
    ...proxySecretProblems(source),
    // Production already demands them all, so these rules would only repeat that message there.
    ...(source.NODE_ENV === 'production'
      ? []
      : [...githubCredentialProblems(source), ...cloudinaryCredentialProblems(source)]),
  ];
  if (!result.success || problems.length > 0) {
    throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}

/** The validated configuration for this process. Read config from here, never from process.env. */
export const env = parseEnv(process.env);

export type GithubOAuthConfig = { clientId: string; clientSecret: string };

/** The GitHub OAuth App's credentials, or null when linking isn't configured (local, tests). */
export function githubOAuthConfig(config: Env = env): GithubOAuthConfig | null {
  const { GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret } = config;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export type CloudinaryConfig = {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  apiUrl: string;
};

/** The Cloudinary account, or null when image upload isn't configured (local, tests). */
export function cloudinaryConfig(config: Env = env): CloudinaryConfig | null {
  const {
    CLOUDINARY_CLOUD_NAME: cloudName,
    CLOUDINARY_API_KEY: apiKey,
    CLOUDINARY_API_SECRET: apiSecret,
  } = config;
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret, apiUrl: config.CLOUDINARY_API_URL };
}
