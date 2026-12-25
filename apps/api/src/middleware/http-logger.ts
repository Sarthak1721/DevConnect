import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Via } from '@devconnect/shared';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { BusyError } from '../lib/errors';
import { logger, serializeError } from '../lib/logger';

// Accept a correlation id from an upstream proxy only if it looks like an id.
// Anything else (spaces, newlines, huge strings) could be used to forge log lines.
const SAFE_INCOMING_ID = /^[A-Za-z0-9._-]{8,128}$/;

/**
 * The path a log line shows: the full path, WITHOUT the query string.
 *
 * Inside a mounted router Express shortens req.url ("/api/v1/health/ready" becomes "/ready");
 * originalUrl keeps the full path. The query string is dropped because it can carry secrets: the
 * GitHub OAuth callback arrives as /api/v1/github/callback?code=…&state=…, and that code is a
 * credential until it is exchanged (docs/auth.md).
 */
export function loggedPath(req: IncomingMessage & { originalUrl?: string }): string {
  return withoutQuery(req.originalUrl ?? req.url ?? '');
}

function withoutQuery(url: string): string {
  const queryStart = url.indexOf('?');
  return queryStart === -1 ? url : url.slice(0, queryStart);
}

/**
 * Per-request logging middleware:
 *  - gives every request an id and returns it in the X-Request-Id response header
 *  - writes exactly one log line when the response finishes (method, path, status, duration)
 *
 * The health check never gets here: the gate answers it (platforms poll it every few seconds).
 *
 * A factory so tests can pass a logger that captures its lines.
 */
export function createHttpLogger(baseLogger: Logger) {
  return pinoHttp({
    logger: baseLogger,

    genReqId(req, res) {
      const incoming = req.headers['x-request-id'];
      const id =
        typeof incoming === 'string' && SAFE_INCOMING_ID.test(incoming) ? incoming : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },

    // The log level follows the outcome: server errors are errors, client errors are warnings.
    customLogLevel(_req, res, err) {
      if (res.err instanceof BusyError) return 'warn';
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },

    customSuccessMessage: (req, res, responseTime) =>
      `${req.method} ${loggedPath(req)} → ${res.statusCode} (${Math.round(responseTime)} ms)`,
    // A full waiting line is no fault: no stack trace, or a burst of requests would fill the log.
    customErrorObject: (_req, res, _error, line: Record<string, unknown>) => {
      if (!(res.err instanceof BusyError)) return line;
      const { err: _err, ...rest } = line;
      return rest;
    },
    customErrorMessage: (req, res) => `${req.method} ${loggedPath(req)} → ${res.statusCode}`,

    // "edge", "web" or "direct" (middleware/gate.ts), when a proxy secret is configured.
    customProps: (req: IncomingMessage & { via?: Via }) =>
      req.via === undefined ? {} : { via: req.via },

    // Keep access logs small and free of personal data: no headers, no bodies, no IP addresses.
    serializers: {
      // pino-http hands this serializer its own request object, whose `url` is the raw URL with
      // the query string: log the path only (see loggedPath).
      req: (req: { id: unknown; method: string; url: string }) => ({
        id: req.id,
        method: req.method,
        url: withoutQuery(req.url),
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      // The error behind a 500 (error-handler.ts attaches it), without user data: see lib/logger.ts.
      // pino-http would otherwise use pino's standard serializer, which keeps query parameters.
      err: serializeError,
    },
  });
}

export const httpLogger = createHttpLogger(logger);
