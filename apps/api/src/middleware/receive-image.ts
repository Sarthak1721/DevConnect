import { IMAGE_CONTENT_TYPES, IMAGE_MAX_BYTES, WRONG_IMAGE_TYPE_MESSAGE } from '@devconnect/shared';
import express, { type Request, type RequestHandler, type Response } from 'express';
import { AppError } from '../lib/errors';
import { enforceRateLimits, RATE_LIMITS, userKey } from '../lib/rate-limit';
import { type UploadPlaces, uploadPlaces } from '../modules/images/image-queue';
import { assertImageUploadAvailable } from '../modules/images/images.service';
import { ImageRefusedError, type RefusalReason } from '../modules/images/process-image';
import { authOf } from './authenticate';

/** Handles a completely received file. */
export type ImageHandler = (
  req: Request,
  res: Response,
  file: Buffer,
  clientGone: () => boolean,
) => Promise<void>;

const BODY_TIMEOUT_MS = 60_000;
const RETRY_AFTER_SECONDS = 5;

/**
 * Receives an image whose bytes are the request body (docs/adr/0025): one file per request needs
 * no multipart parser. Use it after `authenticate`.
 *
 * Elsewhere validation comes before the rate limit, so that a typo costs no attempt. Here only the
 * headers do: the body can be 4 MB, and reading it is the expensive part, so everything that can
 * refuse a request does so before a single byte is read:
 *
 *   configured (503) → Content-Type (415), Content-Length (413) → a free place (503)
 *   → rate limit (429) → the body → `handler`
 *
 * The place comes before the rate limit: being turned away because others are uploading must not
 * use up one's attempts.
 */
export function receiveImage(
  handler: ImageHandler,
  options: { places?: UploadPlaces; bodyTimeoutMs?: number } = {},
): RequestHandler {
  const { places = uploadPlaces, bodyTimeoutMs = BODY_TIMEOUT_MS } = options;

  return async (req, res) => {
    const { userId } = authOf(req);
    const logRefusal = (reason: RefusalReason) => {
      req.log.info({ event: 'image.refused', userId, reason }, 'Image refused');
    };

    assertImageUploadAvailable();
    const headerProblem = checkHeaders(req);
    if (headerProblem) {
      logRefusal(headerProblem.reason);
      throw headerProblem.error;
    }

    const place = places.take();
    if (!place) {
      logRefusal('busy');
      throw new AppError(
        503,
        'SERVICE_UNAVAILABLE',
        'Many images are being uploaded right now. Please try again in a moment.',
        { headers: { 'Retry-After': String(RETRY_AFTER_SECONDS) } },
      );
    }
    // The connection's half of the place. The client may have hung up during authentication, and
    // then "close" has already been.
    const clientGone = () => res.destroyed || req.socket.destroyed;
    res.once('close', place.connectionClosed);
    if (clientGone()) place.connectionClosed();

    try {
      await enforceRateLimits([{ rule: RATE_LIMITS.imageUploadPerUser, key: userKey(userId) }]);
      const file = await readBody(req, res, bodyTimeoutMs);
      await handler(req, res, file, clientGone);
    } catch (error) {
      if (!(error instanceof ImageRefusedError)) throw error;
      logRefusal(error.reason);
      // Nobody is there to read an answer.
      if (error.reason === 'client_gone' || error.reason === 'body_timeout') return;
      if (error.reason === 'too_large') throw tooLarge();
      throw new AppError(400, 'VALIDATION_ERROR', error.message, { cause: error });
    } finally {
      // The work's half: whatever happened above, nothing uses the file any more.
      place.workEnded();
    }
  };
}

const TOO_LARGE_MESSAGE = 'Choose an image of at most 4 MB.';
const tooLarge = () => new AppError(413, 'PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);

/** What the headers alone can tell. The type is only a hint; the first bytes decide later. */
function checkHeaders(req: Request): { reason: RefusalReason; error: AppError } | null {
  const contentType = req.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (!IMAGE_CONTENT_TYPES.some((type) => type === contentType)) {
    return {
      reason: 'type',
      error: new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', WRONG_IMAGE_TYPE_MESSAGE),
    };
  }
  if (Number(req.get('content-length') ?? 0) > IMAGE_MAX_BYTES) {
    return { reason: 'too_large', error: tooLarge() };
  }
  return null;
}

// The limit again, for a missing or false Content-Length. `inflate: false`: a compressed body could
// unpack to far more than was sent, and an image doesn't get smaller by compressing it.
const parseBody = express.raw({ type: () => true, limit: IMAGE_MAX_BYTES, inflate: false });

/** Reads the whole body, or throws an ImageRefusedError. */
async function readBody(req: Request, res: Response, timeoutMs: number): Promise<Buffer> {
  let timedOut = false;
  // A body that trickles in would hold its place, and up to 4 MB, for as long as it likes.
  const timer = setTimeout(() => {
    timedOut = true;
    req.destroy();
  }, timeoutMs);

  try {
    await new Promise<void>((resolve, reject) => {
      parseBody(req, res, (error?: unknown) => {
        if (error === undefined) resolve();
        else reject(error instanceof Error ? error : new Error('Reading the body failed'));
      });
    });
  } catch (error) {
    if (timedOut) throw new ImageRefusedError('body_timeout', 'Too slow.', { cause: error });
    const type = error instanceof Error && 'type' in error ? error.type : undefined;
    if (type === 'entity.too.large') {
      throw new ImageRefusedError('too_large', TOO_LARGE_MESSAGE, { cause: error });
    }
    if (type === 'request.aborted' || req.socket.destroyed) {
      throw new ImageRefusedError('client_gone', 'The client has gone.', { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
  // An empty body leaves req.body unset; the first-bytes check refuses it.
  const body: unknown = req.body;
  return Buffer.isBuffer(body) ? body : Buffer.alloc(0);
}
