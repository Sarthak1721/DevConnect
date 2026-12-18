import { z } from 'zod';

/**
 * Every environment variable the API reads is declared and validated here, in one place.
 * A missing or malformed value stops the server at startup with a clear message,
 * instead of failing later in the middle of a request.
 *
 * Variables are added in the phase that first needs them.
 */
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
 *  - DATABASE_URL must end in sslmode=verify-full (encrypted, and the server's certificate checked);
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
          'DATABASE_URL must end in ?sslmode=verify-full in production (encrypted, server certificate checked; docs/deployment.md)',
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

  // The same layout as z.prettifyError, so both kinds of problem read alike.
  return problems.map(({ variable, message }) => `✖ ${message}\n  → at ${variable}`);
}

/** Validates a set of variables. Exported separately so tests can pass their own values. */
export function parseEnv(source: EnvSource): Env {
  const result = envSchema.safeParse(source);
  // Report every problem at once: on a hosting platform, each round of fixes costs a deploy.
  const problems = [
    ...(result.success ? [] : [z.prettifyError(result.error)]),
    ...productionProblems(source),
  ];
  if (!result.success || problems.length > 0) {
    throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}

/** The validated configuration for this process. Read config from here, never from process.env. */
export const env = parseEnv(process.env);
