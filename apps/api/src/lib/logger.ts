import { pino } from 'pino';
import { env } from '../config/env';

type SerializedError = ReturnType<typeof pino.stdSerializers.err>;

/** Errors that carry a failed query's parameters, like Drizzle's DrizzleQueryError. */
function hasQueryParams(error: unknown): error is Error & { params: unknown[] } {
  return error instanceof Error && 'params' in error && Array.isArray(error.params);
}

/** The output of pino's standard error serializer, which keeps the original error in `raw`. */
function isSerializedError(value: unknown): value is SerializedError {
  return (
    typeof value === 'object' && value !== null && 'raw' in value && value.raw instanceof Error
  );
}

/**
 * How errors are written to the logs: pino's standard error serializer (type, message, stack with
 * the whole `cause` chain, and the error's own fields), minus user data.
 *
 * When a query fails, Drizzle puts its PARAMETERS into the error: in the message and the stack
 * ("Failed query: select … where email = $1\nparams: alice@example.com") and in a `params` field.
 * Parameters are user data (emails, names, password and token hashes), so only their number is
 * kept. The SQL itself stays: values are always sent as parameters, never written into the SQL.
 * Postgres's `detail` field can quote stored values too ("Failing row contains (…)"), so it goes.
 */
export function serializeError(value: unknown): unknown {
  // The logger passes the error itself; pino-http passes the standard serializer's output.
  const serialized =
    value instanceof Error
      ? pino.stdSerializers.err(value)
      : isSerializedError(value)
        ? value
        : null;
  if (serialized === null) return value; // not an error (e.g. a thrown string): leave it as it is

  const original = serialized.raw;
  const safe: SerializedError = { ...serialized };

  if (hasQueryParams(original) && original.message !== '') {
    const cut = original.message.indexOf('\nparams: ');
    const withoutParams = cut === -1 ? original.message : original.message.slice(0, cut);
    const safeMessage = `${withoutParams}\nparams: [${original.params.length} redacted]`;
    safe.message = serialized.message.replaceAll(original.message, safeMessage);
    safe.stack = serialized.stack.replaceAll(original.message, safeMessage);
    delete safe.params;
  }
  if (typeof safe.detail === 'string') safe.detail = '[REDACTED]';

  return safe;
}

/**
 * Readable, coloured one-liners while developing. pino-pretty runs in this process, as a stream: pino's
 * usual way, a "transport", starts a worker thread from a file next to pino's own, and the build has no
 * such file (docs/adr/0036). Loaded only here: production doesn't even have the package.
 */
const prettyStream =
  env.NODE_ENV === 'development'
    ? (await import('pino-pretty')).default({
        colorize: true,
        translateTime: 'SYS:HH:MM:ss',
        // The message already says "GET /path → 200 (3 ms)"; hide the repeated fields.
        ignore: 'pid,hostname,service,env,req,res,responseTime',
      })
    : undefined;

export type LoggerOptions = {
  /** Defaults to LOG_LEVEL. */
  level?: string;
  /** Where lines go. Defaults to standard output; tests pass a stream to capture real lines. */
  destination?: pino.DestinationStream;
};

/**
 * Structured logger. Every log line is one JSON object, e.g.
 *   {"level":30,"time":"2026-10-10T10:00:00.000Z","req":{"id":"…","method":"GET"},"msg":"…"}
 * so a log platform can filter by field (requestId, statusCode, …) instead of grepping text.
 *
 * A factory, so a test can build a logger with exactly the production options (serializers,
 * redaction) but its own destination, and check what really gets written.
 */
export function createLogger(options: LoggerOptions = {}) {
  const pinoOptions: pino.LoggerOptions = {
    level: options.level ?? env.LOG_LEVEL,
    base: { service: 'devconnect-api', env: env.NODE_ENV },
    timestamp: pino.stdTimeFunctions.isoTime,

    // `logger.error({ err }, '…')` writes the error through serializeError (above).
    serializers: { err: serializeError },

    // Defence in depth: even if a header or object containing secrets reaches the logger,
    // these fields are replaced before anything is written. The snake_case names are the ones
    // GitHub's OAuth requests and responses use (Phase 5).
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-devconnect-via"]',
        'res.headers["set-cookie"]',
        '*.password',
        '*.passwordHash',
        '*.currentPassword',
        '*.newPassword',
        '*.token',
        '*.accessToken',
        '*.refreshToken',
        '*.access_token',
        '*.client_secret',
        '*.code_verifier',
      ],
      censor: '[REDACTED]',
    },
  };
  // Full JSON everywhere but in development. A custom destination always gets JSON.
  const destination = options.destination ?? prettyStream;
  return destination === undefined ? pino(pinoOptions) : pino(pinoOptions, destination);
}

/** The API's logger. */
export const logger = createLogger();
