import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { VIA_HEADER, type Via } from '@devconnect/shared';
import type { RequestHandler, Response } from 'express';
import type { Logger } from 'pino';
import { addressKey } from '../lib/address-key';
import { AppError, toErrorResponse } from '../lib/errors';
import { ipKey, RATE_LIMITS, rateLimited, takeInMemory } from '../lib/rate-limit';
import { livenessBody } from '../modules/health/liveness';
import { RefusalSummary } from './refusal-summary';

export type GateOptions = {
  /** The secrets a request may carry: one, or two while replacing it. Empty: nothing is checked. */
  secrets: readonly string[];
  /** Refuse requests that carry none of them. */
  requireSecret: boolean;
  logger: Pick<Logger, 'warn'>;
};

const LIVENESS_PATHS = new Set(['/api/v1/health', '/api/v1/health/']);

/**
 * The first thing every request meets, before the request logger (docs/adr/0031, 0032):
 *
 *  1. How did it get here? Then the header with the secret is removed, so that no log line and no
 *     later code can see it.
 *  2. The health check always gets its answer.
 *  3. Requests that didn't come through the website are refused, once that is switched on.
 *  4. No address may send more than its share. Calls from our own web server are exempt: they arrive
 *     from Vercel's few addresses, for all visitors together.
 *
 * What it refuses costs as little as possible: no log line of its own, no Redis, no database.
 */
export function createGate({ secrets, requireSecret, logger }: GateOptions): RequestHandler {
  const digests = secrets.map(sha256);
  const summary = new RefusalSummary(logger);

  return (req, res, next) => {
    const via = digests.length === 0 ? undefined : viaOf(req.headers[VIA_HEADER], digests);
    removeHeader(req, VIA_HEADER);
    if (via !== undefined) req.via = via;

    if (req.method === 'GET' && LIVENESS_PATHS.has(req.path)) {
      res.set('Cache-Control', 'no-store').json(livenessBody(via));
      return;
    }

    if (requireSecret && via === 'direct') {
      summary.add('not_via_website', addressKey(req.ip));
      refuse(
        res,
        new AppError(
          403,
          'FORBIDDEN',
          'The DevConnect API only answers through the DevConnect website.',
        ),
      );
      return;
    }

    if (via !== 'web' && !isLocalCall(req)) {
      const refusal = takeInMemory({ rule: RATE_LIMITS.perAddress, key: ipKey(req) });
      if (refusal) {
        summary.add('rate_limited', addressKey(req.ip));
        refuse(res, rateLimited(refusal));
        return;
      }
    }
    next();
  };
}

/** The usual error envelope. It has no requestId: the request logger, which makes them, comes later. */
function refuse(res: Response, error: AppError): void {
  const { statusCode, body, headers } = toErrorResponse(error, { exposeDebug: false });
  res
    .status(statusCode)
    .set({ 'Cache-Control': 'no-store', ...headers })
    .json(body);
}

const sha256 = (value: string): Buffer => createHash('sha256').update(value).digest();

/**
 * Compares with every secret, always all of them, and in constant time: how long the answer takes says
 * nothing about how much of a guess was right. Comparing digests makes the lengths equal, which
 * timingSafeEqual needs.
 */
function viaOf(header: string | string[] | undefined, digests: readonly Buffer[]): Via {
  if (typeof header !== 'string') return 'direct';
  const colon = header.indexOf(':');
  const from = header.slice(0, Math.max(colon, 0));
  const presented = sha256(header.slice(colon + 1));
  let known = false;
  for (const digest of digests) {
    if (timingSafeEqual(presented, digest)) known = true;
  }
  return known && (from === 'edge' || from === 'web') ? from : 'direct';
}

function removeHeader(req: IncomingMessage, name: string): void {
  if (!(name in req.headers)) return;
  delete req.headers[name];
  // The same headers once more, as they arrived: name, value, name, value, …
  for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) {
    if (req.rawHeaders[i]?.toLowerCase() === name) req.rawHeaders.splice(i, 2);
  }
}

/**
 * From this machine, and through no proxy: tests, benchmarks, curl, and the web app's server code in
 * development. Behind Render every request has passed a proxy, so it never applies there.
 */
function isLocalCall(req: IncomingMessage): boolean {
  if (req.headers['x-forwarded-for'] !== undefined) return false;
  const address = req.socket.remoteAddress ?? '';
  return address === '::1' || addressKey(address).startsWith('127.');
}
