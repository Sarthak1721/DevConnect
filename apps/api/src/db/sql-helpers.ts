import { sql, type SQL } from 'drizzle-orm';

/**
 * A timestamptz formatted by Postgres, in UTC with milliseconds: the ISO string the client sees,
 * the cursor built from it and the timestamptz(3) column then agree to the millisecond.
 */
export const iso = (column: SQL) =>
  sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/**
 * The photo shown for a user (docs/adr/0027): their own, else their linked GitHub account's, else
 * null. `user` is the users table's name in the query. The one place that decides this, so the same
 * person looks the same everywhere. The subquery is a lookup by primary key, and COALESCE skips it
 * for someone with an own photo.
 */
export const avatarUrlOf = (user: SQL) =>
  sql`coalesce(${user}.avatar_url, (select g.avatar_url from github_accounts as g where g.user_id = ${user}.id))`;

/** The columns every author needs, for a query whose authors are `u`. */
export const AUTHOR_COLUMNS = sql`u.username, u.name, ${avatarUrlOf(sql`u`)} as avatar_url`;
