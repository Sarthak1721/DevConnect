import { Writable } from 'node:stream';
import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { serializeError } from './logger';

const EMAIL = 'alice@example.com';
const PASSWORD_HASH = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNo';

/** What Drizzle throws when Postgres rejects a query: the driver's error becomes the `cause`. */
function failedQuery(): DrizzleQueryError {
  const cause = new DatabaseError('relation "users" does not exist', 0, 'error');
  return new DrizzleQueryError(
    'select "id" from "users" where "users"."email" = $1 and "users"."password_hash" = $2',
    [EMAIL, PASSWORD_HASH],
    cause,
  );
}

describe('serializeError', () => {
  it('keeps the SQL and the cause of a failed query, but not its parameters', () => {
    const serialized = serializeError(failedQuery()) as Record<string, unknown>;

    expect(JSON.stringify(serialized)).not.toContain(EMAIL);
    expect(JSON.stringify(serialized)).not.toContain(PASSWORD_HASH);
    expect(serialized).not.toHaveProperty('params');
    expect(serialized.type).toBe('DrizzleQueryError');
    expect(serialized.message).toContain('params: [2 redacted]');
    expect(serialized.message).toContain('relation "users" does not exist');
    expect(serialized.stack).toContain('params: [2 redacted]');
    expect(serialized.query).toContain('"users"."email" = $1');
  });

  it("also cleans the standard serializer's output, which is what pino-http passes in", () => {
    // pino-http calls custom error serializers as serializeError(pino.stdSerializers.err(error)).
    const serialized = serializeError(pino.stdSerializers.err(failedQuery()));

    expect(JSON.stringify(serialized)).not.toContain(EMAIL);
    expect(JSON.stringify(serialized)).not.toContain(PASSWORD_HASH);
    expect(JSON.stringify(serialized)).toContain('params: [2 redacted]');
  });

  it('applies to whatever a logger configured with it writes', () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const testLogger = pino({ serializers: { err: serializeError } }, sink);

    testLogger.error({ err: failedQuery() }, 'Request failed');

    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain(EMAIL);
    expect(lines[0]).toContain('params: [2 redacted]');
  });

  it("drops a Postgres error's detail, which can quote stored values", () => {
    const error = new DatabaseError(
      'new row violates check constraint "users_email_check"',
      0,
      'error',
    );
    error.detail = `Failing row contains (01936f, alice, Alice, ${EMAIL}, ${PASSWORD_HASH}).`;

    const serialized = serializeError(error) as Record<string, unknown>;

    expect(JSON.stringify(serialized)).not.toContain(EMAIL);
    expect(serialized.detail).toBe('[REDACTED]');
    expect(serialized.message).toContain('violates check constraint');
  });

  it('leaves ordinary errors, and values that are not errors, as they are', () => {
    const serialized = serializeError(new Error('boom')) as Record<string, unknown>;

    expect(serialized).toMatchObject({ type: 'Error', message: 'boom' });
    expect(serialized.stack).toContain('boom');
    expect(serializeError('a thrown string')).toBe('a thrown string');
  });
});
