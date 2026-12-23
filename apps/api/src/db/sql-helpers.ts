import { sql, type SQL } from 'drizzle-orm';

/**
 * A timestamptz formatted by Postgres, in UTC with milliseconds: the ISO string the client sees,
 * the cursor built from it and the timestamptz(3) column then agree to the millisecond.
 */
export const iso = (column: SQL) =>
  sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
