import { Writable } from 'node:stream';
import {
  apiErrorSchema,
  apiSuccessSchema,
  healthStatusSchema,
  VIA_HEADER,
} from '@devconnect/shared';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../lib/logger';
import { RATE_LIMITS, resetRateLimits } from '../lib/rate-limit';
import { createGate, type GateOptions } from './gate';
import { createHttpLogger } from './http-logger';

// Obviously not real.
const SECRET = 'fake-secret-one-fake-secret-one-fake-secret';
const NEXT_SECRET = 'fake-secret-two-fake-secret-two-fake-secret';
const LIMIT = RATE_LIMITS.perAddress.limit;

/** The gate in front of a route that reports what later code can still see. */
function appWith(options: Partial<GateOptions> = {}) {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  const logger = createLogger({ level: 'trace', destination });
  const app = express();
  app.set('trust proxy', 1);
  app.use(createGate({ secrets: [SECRET, NEXT_SECRET], requireSecret: false, logger, ...options }));
  app.use(createHttpLogger(logger));
  app.use((req, res) => {
    res.json({ via: req.via ?? null, headers: req.headers, raw: req.rawHeaders });
  });
  return { app, lines };
}

/** A request that passed a proxy, from this address: the kind the address rule counts. */
const from = (app: express.Express, address: string, path = '/x') =>
  request(app).get(path).set('X-Forwarded-For', address);

beforeEach(resetRateLimits);
afterEach(() => {
  vi.useRealTimers();
});

describe('how a request got here', () => {
  it.each([
    [`edge:${SECRET}`, 'edge'],
    [`web:${SECRET}`, 'web'],
    [`edge:${NEXT_SECRET}`, 'edge'], // the second one, while one replaces the other
    [`web:${NEXT_SECRET}`, 'web'],
    [`other:${SECRET}`, 'direct'],
    [SECRET, 'direct'],
    [`edge:${SECRET}x`, 'direct'],
    ['edge:', 'direct'],
    ['edge:${PROXY_SECRET}', 'direct'], // what Vercel sends when the variable is missing
  ])('case %#: is recognised, and the header is gone afterwards', async (header, via) => {
    const { app, lines } = appWith();
    const response = await request(app).get('/x').set(VIA_HEADER, header);

    expect(response.body).toMatchObject({ via });
    expect(JSON.stringify(response.body).toLowerCase()).not.toContain(VIA_HEADER);
    expect(response.text).not.toContain('fake-secret');
    expect(lines.join('')).toContain(`"via":"${via}"`);
    expect(lines.join('')).not.toContain('fake-secret');
  });

  it('is "direct" without the header, and unknown when no secret is configured', async () => {
    expect((await request(appWith().app).get('/x')).body).toMatchObject({ via: 'direct' });

    const { app, lines } = appWith({ secrets: [] });
    const response = await request(app).get('/x').set(VIA_HEADER, `edge:${SECRET}`);
    expect(response.body).toMatchObject({ via: null });
    expect(response.text).not.toContain('fake-secret');
    expect(lines.join('')).not.toContain('"via"');
  });
});

describe('when the secret is required', () => {
  it('refuses a direct request with 403, and lets the website through', async () => {
    const { app, lines } = appWith({ requireSecret: true });

    const refused = await request(app).get('/x').set(VIA_HEADER, 'edge:wrong');
    expect(refused.status).toBe(403);
    expect(refused.headers['cache-control']).toBe('no-store');
    expect(apiErrorSchema.parse(refused.body)).toEqual({
      success: false,
      message: 'The DevConnect API only answers through the DevConnect website.',
      error: { code: 'FORBIDDEN' },
    });
    expect(lines).toEqual([]);

    for (const from of ['edge', 'web']) {
      const answer = await request(app).get('/x').set(VIA_HEADER, `${from}:${SECRET}`);
      expect(answer.status).toBe(200);
    }
  });
});

describe('the health check', () => {
  it('always answers, says how the caller came in, and is not logged', async () => {
    const { app, lines } = appWith({ requireSecret: true });
    for (let i = 0; i < LIMIT + 20; i += 1) {
      expect((await from(app, '203.0.113.7', '/api/v1/health')).status).toBe(200);
    }
    const via = async (header: string) => {
      const response = await request(app).get('/api/v1/health').set(VIA_HEADER, header);
      return apiSuccessSchema(healthStatusSchema).parse(response.body).data.via;
    };
    expect(await via(`edge:${SECRET}`)).toBe('edge');
    expect(await via(`web:${SECRET}`)).toBe('web');
    expect(await via('nothing')).toBe('direct');
    expect(lines).toEqual([]);

    const unconfigured = await request(appWith({ secrets: [] }).app).get('/api/v1/health');
    expect(unconfigured.body).not.toHaveProperty('data.via');
  });
});

describe('the address rule', () => {
  /** Uses up the bucket of one address. */
  async function exhaust(app: express.Express, address: string) {
    for (let i = 0; i < LIMIT; i += 1) expect((await from(app, address)).status).toBe(200);
  }

  it('refuses request 301 with 429 and Retry-After, but nobody else', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const { app } = appWith();
    await exhaust(app, '203.0.113.7');

    const refused = await from(app, '203.0.113.7');
    expect(refused.status).toBe(429);
    expect(refused.headers['retry-after']).toBe('1');
    expect(refused.headers['cache-control']).toBe('no-store');
    expect(apiErrorSchema.parse(refused.body).error).toEqual({
      code: 'RATE_LIMITED',
      details: { retryAfterSeconds: 1, rules: ['address'] },
    });
    expect((await from(app, '203.0.113.8')).status).toBe(200);

    // One more every 50 ms.
    vi.setSystemTime(Date.now() + 50);
    expect((await from(app, '203.0.113.7')).status).toBe(200);
    expect((await from(app, '203.0.113.7')).status).toBe(429);
  });

  it('exempts our own web server, but not a browser that came through Vercel', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const { app } = appWith();
    await exhaust(app, '203.0.113.7');
    const send = (header: string) => from(app, '203.0.113.7').set(VIA_HEADER, header);
    expect((await send(`web:${SECRET}`)).status).toBe(200);
    expect((await send(`edge:${SECRET}`)).status).toBe(429);
    expect((await send('web:wrong')).status).toBe(429);
  });

  it('exempts this machine, but only without X-Forwarded-For', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const { app } = appWith();
    for (let i = 0; i < LIMIT + 5; i += 1) expect((await request(app).get('/x')).status).toBe(200);

    await exhaust(app, '127.0.0.1');
    expect((await from(app, '127.0.0.1')).status).toBe(429);
  });
});

describe('what the log says about refusals', () => {
  it('is one line a minute, with numbers and reasons and no address', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'], now: Date.now() });
    const { app, lines } = appWith({ requireSecret: true });
    for (const address of ['203.0.113.7', '203.0.113.7', '203.0.113.8']) {
      expect((await from(app, address)).status).toBe(403);
    }
    for (let i = 0; i < LIMIT + 2; i += 1) {
      await from(app, '203.0.113.9').set(VIA_HEADER, `edge:${SECRET}`);
    }
    const summaries = () => lines.filter((line) => line.includes('api.refused'));
    expect(summaries()).toHaveLength(0);

    vi.advanceTimersByTime(60_000);
    expect(summaries()).toHaveLength(1);
    expect(JSON.parse(summaries()[0] ?? '')).toMatchObject({
      level: 40,
      refused: { not_via_website: 3, rate_limited: 2 },
      addresses: 3,
    });
    expect(lines.join('')).not.toContain('203.0.113');

    // Quiet minutes write nothing.
    vi.advanceTimersByTime(300_000);
    expect(summaries()).toHaveLength(1);
  });
});
