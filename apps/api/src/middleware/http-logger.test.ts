import { Writable } from 'node:stream';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppError, BusyError } from '../lib/errors';
import { createLogger } from '../lib/logger';
import { errorHandler } from './error-handler';
import { createHttpLogger, loggedPath } from './http-logger';

/** A logger with the production options whose lines land in `lines`. */
function capturingLogger() {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { lines, logger: createLogger({ level: 'trace', destination }) };
}

describe('loggedPath', () => {
  it('keeps the full path and drops the query string', () => {
    expect(loggedPath({ originalUrl: '/api/v1/github/callback?code=abc&state=xyz' } as never)).toBe(
      '/api/v1/github/callback',
    );
    expect(loggedPath({ url: '/api/v1/health' } as never)).toBe('/api/v1/health');
  });
});

describe('createHttpLogger', () => {
  it('never writes the query string of a request to the log', async () => {
    const { lines, logger } = capturingLogger();
    const app = express();
    app.use(createHttpLogger(logger));
    const router = express.Router();
    router.get('/callback', (_req, res) => {
      res.status(303).location('/done').end();
    });
    app.use('/api/v1/github', router);

    await request(app).get('/api/v1/github/callback?code=secret-code-123&state=secret-state-456');

    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(line).toContain('GET /api/v1/github/callback → 303');
    expect(line).not.toContain('secret-code-123');
    expect(line).not.toContain('secret-state-456');
    expect(line).not.toContain('?');
  });

  it('writes a full waiting line as one warning without a stack, a real 503 as an error', async () => {
    const { lines, logger } = capturingLogger();
    const app = express();
    app.use(createHttpLogger(logger));
    app.get('/busy', () => {
      throw new BusyError('Busy.');
    });
    app.get('/down', () => {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Down.');
    });
    app.use(errorHandler);

    const busy = await request(app).get('/busy');
    expect(busy.status).toBe(503);
    expect(busy.headers['retry-after']).toBe('5');
    await request(app).get('/down');

    expect(lines).toHaveLength(2);
    const [first, second] = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(first).toMatchObject({ level: 40, res: { statusCode: 503 } });
    expect(first).not.toHaveProperty('err');
    expect(second).toMatchObject({ level: 50, err: { message: 'Down.' } });
  });
});
