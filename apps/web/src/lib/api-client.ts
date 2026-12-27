import { apiErrorSchema, apiSuccessSchema, type ErrorCode } from '@devconnect/shared';
import { z, type ZodType } from 'zod';
import { getAccessToken, refreshSession } from './session';

/**
 * The one way the web app calls the API.
 *
 * Requests go to /api/v1/... on this site; Next.js forwards them to the Express API (the rewrite
 * in next.config.ts), so the browser only ever talks to one origin.
 *
 * With `auth: true` the access token is attached, and one that is no longer accepted is handled transparently:
 *   request → 401 → refresh the session → repeat the request once.
 * TOKEN_EXPIRED is the everyday case. UNAUTHENTICATED comes when the API has a new JWT secret: without this, every
 * open page would need a reload then.
 */

/** A failed API call, carrying the API's error code and details for the UI. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: unknown;
  /** From the Retry-After header of a 429. */
  readonly retryAfterSeconds: number | undefined;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    extra: { details?: unknown; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.details = extra.details;
    this.retryAfterSeconds = extra.retryAfterSeconds;
  }
}

type RequestOptions<TData> = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Sent as JSON; a Blob (an image) is sent as it is, with its own type. */
  body?: unknown;
  /** Schema of the response's `data`; omit it for endpoints that answer 204 No Content. */
  schema?: ZodType<TData>;
  /**
   * Attach the access token (and refresh it when it expired). 'no-refresh' only attaches it: for
   * requests sent under the refresh lock (withSessionLock).
   */
  auth?: boolean | 'no-refresh';
  /** Cancels the request (TanStack Query passes one, to abort requests nobody needs any more). */
  signal?: AbortSignal;
};

export async function apiFetch<TData = undefined>(
  path: string,
  options: RequestOptions<TData> = {},
): Promise<TData> {
  const response = await request(path, options);
  if (response.status === 204 || options.schema === undefined) return undefined as TData;
  // No meta expected. .optional() matters: in Zod 4 a key typed z.unknown() is still required,
  // so without it every response without `meta` would be refused.
  return (await parseEnvelope(response, options.schema, z.unknown().optional())).data;
}

/**
 * Like apiFetch, for responses whose envelope also carries `meta` (the post lists' nextCursor):
 * returns both, each checked against its schema.
 */
export async function apiFetchWithMeta<TData, TMeta>(
  path: string,
  options: RequestOptions<TData> & { schema: ZodType<TData>; metaSchema: ZodType<TMeta> },
): Promise<{ data: TData; meta: TMeta }> {
  const response = await request(path, options);
  return parseEnvelope(response, options.schema, options.metaSchema);
}

/** Sends the request (refreshing an expired token once) and throws for any non-2xx answer. */
async function request<TData>(
  path: string,
  { method = 'GET', body, auth = false, signal }: RequestOptions<TData>,
): Promise<Response> {
  // First authenticated call after a page load: get an access token before sending anything.
  if (auth === true && getAccessToken() === null) await refreshSession();

  const send = () => {
    const token = auth ? getAccessToken() : null;
    return fetch(`/api/v1${path}`, {
      method,
      headers: {
        ...(body !== undefined && {
          'Content-Type': body instanceof Blob ? body.type : 'application/json',
        }),
        ...(token !== null && { Authorization: `Bearer ${token}` }),
      },
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
      cache: 'no-store',
      signal,
    }).catch((error: unknown) => {
      // A cancelled request isn't a network problem: let the AbortError through unchanged, so
      // whoever cancelled it (TanStack Query) recognises it and ignores it.
      if (signal?.aborted) throw error;
      // Otherwise fetch() only fails when no response arrives at all.
      throw new ApiRequestError(
        0,
        'SERVICE_UNAVAILABLE',
        'Cannot reach DevConnect. Check your connection.',
      );
    });
  };

  const hadToken = getAccessToken() !== null;
  let response = await send();
  if (auth === true && hadToken && response.status === 401 && (await isTokenRefused(response))) {
    if (await refreshSession()) response = await send();
  }

  if (!response.ok) throw await toApiRequestError(response);
  return response;
}

async function parseEnvelope<TData, TMeta>(
  response: Response,
  schema: ZodType<TData>,
  metaSchema: ZodType<TMeta>,
): Promise<{ data: TData; meta: TMeta }> {
  const envelope = apiSuccessSchema(schema).extend({ meta: metaSchema });
  const parsed = envelope.safeParse(await response.json());
  if (!parsed.success) {
    throw new ApiRequestError(
      response.status,
      'INTERNAL_ERROR',
      'The server sent an unexpected response.',
    );
  }
  return { data: parsed.data.data, meta: parsed.data.meta };
}

async function isTokenRefused(response: Response): Promise<boolean> {
  const code = await errorCodeOf(response);
  return code === 'TOKEN_EXPIRED' || code === 'UNAUTHENTICATED';
}

/** Reads the error code without consuming the body (a clone is read instead). */
async function errorCodeOf(response: Response): Promise<ErrorCode | undefined> {
  const parsed = apiErrorSchema.safeParse(
    await response
      .clone()
      .json()
      .catch(() => null),
  );
  return parsed.success ? parsed.data.error.code : undefined;
}

async function toApiRequestError(response: Response): Promise<ApiRequestError> {
  const parsed = apiErrorSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    // Not our JSON envelope. A 429 is then Vercel's firewall, which counts every request to the site.
    if (response.status === 429) {
      return new ApiRequestError(
        429,
        'RATE_LIMITED',
        'Too many requests. Please wait a minute and try again.',
      );
    }
    // Anything else is typically the Next.js proxy answering 500 because the API is
    // down.
    return new ApiRequestError(
      response.status,
      'SERVICE_UNAVAILABLE',
      'DevConnect is not reachable right now. Please try again in a moment.',
    );
  }
  const retryAfter = Number(response.headers.get('retry-after'));
  return new ApiRequestError(response.status, parsed.data.error.code, parsed.data.message, {
    details: parsed.data.error.details,
    ...(Number.isFinite(retryAfter) && retryAfter > 0 && { retryAfterSeconds: retryAfter }),
  });
}
