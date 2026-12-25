import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { apiFetch, apiFetchWithMeta, ApiRequestError } from './api-client';

/** Answers every fetch with this JSON body and status. */
function answer(body: unknown, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiFetch', () => {
  // Regression: in Zod 4 an object key typed z.unknown() is required, so an envelope schema with
  // `meta: z.unknown()` refused every response without meta (sign-in, every save).
  it('accepts a success envelope without meta', async () => {
    answer({ success: true, data: { name: 'Ada' } });
    await expect(apiFetch('/x', { schema: z.object({ name: z.string() }) })).resolves.toEqual({
      name: 'Ada',
    });
  });

  it('refuses data that does not match the schema', async () => {
    answer({ success: true, data: { name: 42 } });
    await expect(apiFetch('/x', { schema: z.object({ name: z.string() }) })).rejects.toBeInstanceOf(
      ApiRequestError,
    );
  });
});

describe('a 429', () => {
  it('from the API keeps its message and its wait', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            success: false,
            message: 'Too many attempts. Please wait and try again.',
            error: { code: 'RATE_LIMITED' },
          }),
          { status: 429, headers: { 'retry-after': '90' } },
        ),
      ),
    );
    await expect(apiFetch('/x')).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      message: 'Too many attempts. Please wait and try again.',
      retryAfterSeconds: 90,
    });
  });

  it("that isn't ours (Vercel's firewall) says what to do", async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(new Response('<html>Too Many Requests</html>', { status: 429 })),
    );
    await expect(apiFetch('/x')).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please wait a minute and try again.',
    });
  });
});

describe('apiFetchWithMeta', () => {
  const schema = z.array(z.string());
  const metaSchema = z.object({ nextCursor: z.string().nullable() });

  it('returns the data and the meta', async () => {
    answer({ success: true, data: ['a'], meta: { nextCursor: null } });
    await expect(apiFetchWithMeta('/x', { schema, metaSchema })).resolves.toEqual({
      data: ['a'],
      meta: { nextCursor: null },
    });
  });

  it('refuses a list response without its meta', async () => {
    answer({ success: true, data: ['a'] });
    await expect(apiFetchWithMeta('/x', { schema, metaSchema })).rejects.toBeInstanceOf(
      ApiRequestError,
    );
  });
});

describe('the request body', () => {
  it('is JSON, but a file is sent as it is with its own type', async () => {
    answer({ success: true, data: null });
    const file = new Blob(['bytes'], { type: 'image/webp' });

    await apiFetch('/x', { method: 'POST', body: { a: 1 } });
    await apiFetch('/x', { method: 'PUT', body: file });

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      '/api/v1/x',
      expect.objectContaining({
        body: '{"a":1}',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      '/api/v1/x',
      expect.objectContaining({ body: file, headers: { 'Content-Type': 'image/webp' } }),
    );
  });
});
