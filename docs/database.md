# Database

PostgreSQL 18, accessed through Drizzle ORM's SQL-like query builder (ADR 0005). The schema lives in
`apps/api/src/db/schema/`, migrations in `apps/api/src/db/migrations/`.

## Entity-relationship diagram

```mermaid
erDiagram
  users ||--|| profiles : "has (1:1)"
  users ||--o| github_accounts : "links (0..1)"
  github_accounts ||--o{ github_repositories : "snapshot of"
  users ||--o{ refresh_tokens : "sessions"
  users ||--o{ user_skills : "has"
  skills ||--o{ user_skills : "used by"
  users ||--o{ follows : "follower_id"
  users ||--o{ follows : "followee_id"
  users ||--o{ posts : "writes"
  posts ||--o{ post_likes : "receives"
  users ||--o{ post_likes : "gives"
  posts ||--o{ comments : "has"
  users ||--o{ comments : "writes"
  comments ||--o{ comments : "replies (one level)"

  users {
    uuid id PK
    text email UK "lower-case"
    text username UK "3-30, a-z 0-9 -"
    text name
    text password_hash "Argon2id"
    int follower_count "trigger"
    int following_count "trigger"
    int post_count "trigger"
  }
  posts {
    uuid id PK
    uuid author_id FK
    text content "1-3000 chars"
    int like_count "trigger"
    int comment_count "trigger"
    tsvector search_vector "generated, stored"
  }
  comments {
    uuid id PK
    uuid post_id FK
    uuid author_id FK
    uuid parent_id FK "same post, one level"
    text content "1-1000 chars"
  }
  follows {
    uuid follower_id PK, FK
    uuid followee_id PK, FK
  }
  post_likes {
    uuid user_id PK, FK
    uuid post_id PK, FK
  }
```

## Tables

| Table                                    | Holds                                                   | Notable rules                                                               |
| ---------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------- |
| `users`                                  | identity + the fields shown on every post card          | unique lower-case email; username format; counters ≥ 0                      |
| `profiles`                               | headline, bio, links, experience and education (JSONB)  | http(s)-only portfolio link; https-only known social links; ≤ 20 entries    |
| `skills`, `user_skills`                  | shared skill vocabulary; who has which skill, in order  | ≤ 20 skills per user (positions 0–19, unique per user)                      |
| `follows`                                | who follows whom                                        | composite primary key; no self-follow                                       |
| `posts`                                  | posts and their counters                                | 1–3,000 characters, not blank; image URL and id together                    |
| `post_likes`                             | one row per (user, post)                                | composite primary key: a second like is impossible                          |
| `comments`                               | comments and one level of replies                       | reply on the same post (composite FK); replies to replies blocked (trigger) |
| `github_accounts`, `github_repositories` | a linked GitHub account and its repo snapshot (Phase 5) | one GitHub account per user, one user per GitHub account                    |
| `refresh_tokens`                         | one row per issued refresh token (ADR 0011)             | only SHA-256 hex digests are stored, never raw tokens                       |

Conventions (ADR 0009): `uuid DEFAULT uuidv7()` keys, `timestamptz(3)` timestamps, `text` + named
`CHECK` constraints, `ON DELETE CASCADE` on every foreign key.

## Where each rule is enforced

| Rule                                     | API                                                   | Database                                          |
| ---------------------------------------- | ----------------------------------------------------- | ------------------------------------------------- |
| Field formats and lengths                | Zod (shared with the web forms): friendly messages    | `CHECK`: the guarantee                            |
| Unique email / username / like / follow  | translates 23505 into `EMAIL_TAKEN`, ... (409)        | `UNIQUE`, primary keys                            |
| Ownership ("only the author may edit")   | `WHERE author_id = $me` in the query                  | —                                                 |
| Counters                                 | never written by the API                              | statement-level triggers (ADR 0010)               |
| Cleanup when a user/post is deleted      | —                                                     | `ON DELETE CASCADE`                               |
| Reserved usernames (admin, support, ...) | `RESERVED_USERNAMES` in `packages/shared`             | — (`me` is impossible anyway: 3-char minimum)     |
| A session is revoked                     | checks the whole family at use time (ADR 0011)        | partial index `refresh_tokens_revoked_family_idx` |
| At most 6 featured GitHub repositories   | `MAX_FEATURED_REPOS`; one `UPDATE` sets the whole set | — (one statement, so no race; see below)          |
| Post text characters (Phase 6)           | `postContentSchema`: friendly messages                | `posts_content_characters` (0006)                 |
| An edit is based on the current version  | `edited_at IS NOT DISTINCT FROM $v` in the `UPDATE`   | — (one statement; see Posts below)                |

## Indexes and the queries they serve

Plans below are from a verification run (Linux, PostgreSQL 18.6) on 10,000 users and 100,000
posts generated with `pnpm db:seed:large`; the development machine's numbers are under
[Measurements](#measurements). "Buffers" counts the 8 kB pages read: it shows how much work a
query does, independent of how fast the machine is.

| Query                                                               | Index                                                                  | Plan                                                                | Buffers |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------- | ------- |
| Explore, first page (`ORDER BY created_at DESC, id DESC LIMIT 21`)  | `posts_created_idx`                                                    | Index Only Scan                                                     | 4       |
| Explore, next page (keyset: `WHERE (created_at, id) < (…)`)         | `posts_created_idx`                                                    | Index Only Scan                                                     | 4       |
| Explore, page 2,000 with `OFFSET 40000`                             | `posts_created_idx`                                                    | Index Only Scan, 40,021 rows read and thrown away                   | 426     |
| Profile timeline (`WHERE author_id = …`)                            | `posts_author_created_idx`                                             | Index Only Scan                                                     | 4       |
| Comment thread (`WHERE post_id = … AND parent_id IS NULL`)          | `comments_post_created_idx`                                            | Index Scan + filter                                                 | 4       |
| Followers list of the most-followed user                            | `follows_followee_created_idx`                                         | Index Only Scan                                                     | 4       |
| "Which of these 20 posts did I like?"                               | `post_likes_pkey`                                                      | Index Only Scan                                                     | 3       |
| Full-text search (`search_vector @@ websearch_to_tsquery(…)`)       | `posts_search_vector_idx` (GIN)                                        | Bitmap Index Scan                                                   | 54      |
| "Has this session been revoked?" (every refresh, lesson 4)          | `refresh_tokens_revoked_family_idx` (partial)                          | Index Only Scan                                                     | 2       |
| Public profile by username (users + profiles + skills, Phase 4)     | `users_username_key`, `profiles_pkey`, `user_skills_user_position_key` | Index Scans (dev machine, 2026-12-18)                               | 13      |
| …plus the GitHub section (30 repos, Phase 5)                        | + `github_accounts_pkey`, `github_repositories_user_repo_key`          | Index Scan + Bitmap Heap Scan, top-N sort (dev machine, 2026-12-18) | 62      |
| `/posts` as the API sends it, any page (content + authors, Phase 6) | `posts_created_idx`, `users_pkey`                                      | Index Scan + Memoize (dev machine, 2026-12-21)                      | 87      |
| `/users/:username/posts`, any page (Phase 6)                        | `posts_author_created_idx`                                             | Index Scan (dev machine, 2026-12-21)                                | 24–25   |

Reproduce any of them with `pnpm db:psql` and `EXPLAIN (ANALYZE, BUFFERS) <query>;`.

### Lesson 1: an index only replaces a sort if its NULL ordering matches

In Postgres, `ORDER BY created_at DESC` means `DESC NULLS FIRST`. Drizzle's `.desc()` in an index
definition writes `DESC NULLS LAST`. Same column, same direction, but the planner can't use that
index for the default ordering. Measured on 50,000 posts:

```
-- index created as (created_at DESC NULLS LAST, id DESC NULLS LAST)
EXPLAIN SELECT id FROM posts ORDER BY created_at DESC, id DESC LIMIT 20;
  Limit  (cost=2839.48..2839.53 rows=20)
    ->  Sort  (Sort Key: created_at DESC, id DESC)
          ->  Seq Scan on posts  (rows=50000)

-- the same query once the index matches (DESC NULLS FIRST, what the schema uses now)
  Limit  (cost=0.29..1.92 rows=20)
    ->  Index Only Scan using posts_created_idx on posts
```

The fix is `.desc().nullsFirst()` in the schema. The columns are `NOT NULL`, yet the planner still
requires the orderings to match.

### Lesson 2: Postgres doesn't index foreign keys for you

Deleting a post makes Postgres find its likes and comments (`ON DELETE CASCADE`). Without an index
on `post_likes.post_id`, that is a full scan of every like, for every deleted post. Every foreign key
column here leads some index. And `comments (post_id, …)` is deliberately not a partial index
(`WHERE parent_id IS NULL`): the cascade must find replies too.

### Lesson 3: the planner skips an index that wouldn't help

On the generated data, a trigram search for `load-usr-123` used a sequential scan: every generated
username starts with `load-user-`, so nearly every row is "similar" and reading the whole table is
cheaper. Indexes pay off for selective conditions. Phase 11 revisits this with realistic names.

### Lesson 4: a partial index for a question about rare rows

Every token refresh asks whether any token of the session has been revoked (ADR 0011):

```sql
select exists (
  select 1 from refresh_tokens r where r.family_id = $1 and r.revoked_at is not null
);
```

Measured in the verification run (12 runs) on 202,891 tokens: one 30-day session of 2,880 tokens
(one per 15-minute refresh, none revoked) among 20,000 sessions of 10 tokens, one session in ten
revoked. The question was asked about the long session:

| Indexes available                                       | Plan the planner chose         | Rows read and thrown away | Buffers | Time         |
| ------------------------------------------------------- | ------------------------------ | ------------------------- | ------- | ------------ |
| `refresh_tokens_revoked_family_idx` (only revoked rows) | Index Only Scan (every run)    | 0                         | 2       | ≈ 0.01 ms    |
| `refresh_tokens_family_idx` only                        | Index Scan + filter (10 of 12) | 2,880                     | 72–73   | 0.37–0.72 ms |
| `refresh_tokens_family_idx` only                        | Seq Scan (2 of 12)             | 202,891                   | 4,513   | 21.7 ms      |

On the development machine (one run, 2026-11-24) the planner picked the sequential scan: without the
partial index, 4,513 pages and 20.9 ms; with it, 2 pages and 0.14 ms.

Two lessons in one table:

1. **A partial index holds only the rows a query asks about** (`WHERE revoked_at IS NOT NULL`), so
   the answer costs two pages however many tokens the table and the session accumulate. Without it,
   Postgres has to read every token of the session to prove that none is revoked. Migration `0003`
   adds it.
2. **Why the planner sometimes read the whole table.** It estimated 2,800 tokens for this session
   (right) and 278 revoked among them (wrong). It assumes columns are independent: 10% of all tokens
   are revoked, so 10% of this session's should be. `EXISTS` stops at the first match, and with 278
   expected matches a sequential scan "should" find one after reading about 1/279 of the table
   (estimated cost 25, slightly below the index's). There were none, so it read all 202,891 rows.
   Which plan wins depends on statistics that `ANALYZE` takes from a random sample and on the
   table's physical layout, so it can change from one run to the next. The partial index makes the
   cost small and predictable. (Extended statistics, `CREATE STATISTICS`, are the general tool for
   telling the planner about correlated columns.)

Reproduce it with `pnpm db:psql` (after `pnpm db:migrate` and `pnpm db:seed`). Everything runs in a
transaction and is rolled back, so no data is kept:

```sql
begin;
select id as uid from users order by created_at limit 1 \gset
select uuidv7() as fam \gset
-- one 30-day session: 2,880 tokens, all but the newest rotated, none revoked
insert into refresh_tokens (user_id, family_id, token_hash, expires_at, family_expires_at, rotated_at)
select :'uid', :'fam', encode(sha256(('long-' || g)::bytea), 'hex'),
       now() + interval '7 days', now() + interval '30 days', case when g < 2880 then now() end
from generate_series(1, 2880) g;
-- 20,000 other sessions of 10 tokens; every 10th session revoked
insert into refresh_tokens (user_id, family_id, token_hash, expires_at, family_expires_at, revoked_at)
select :'uid', f.id, encode(sha256(('other-' || f.n || '-' || t)::bytea), 'hex'),
       now() + interval '7 days', now() + interval '30 days', case when f.n % 10 = 0 then now() end
from (select uuidv7() as id, n from generate_series(1, 20000) n) f, generate_series(1, 10) t;
analyze refresh_tokens;
explain (analyze, buffers)
select exists (select 1 from refresh_tokens r where r.family_id = :'fam' and r.revoked_at is not null);
drop index refresh_tokens_revoked_family_idx; -- only inside this transaction
explain (analyze, buffers)
select exists (select 1 from refresh_tokens r where r.family_id = :'fam' and r.revoked_at is not null);
rollback;
```

## Profiles and skills (Phase 4)

### What the database checks, and what only the API checks

`profiles` keeps social links, experience and education as JSONB: they're always read and written
whole with the profile, never queried on their own, and their shape is still young. The trade-off is
that Postgres can't see inside them the way it sees columns, so the guarantees are split:

| Field                     | Database (`CHECK`)                                                                                                           | API only (shared Zod schema)                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `social_links`            | a JSON object; only the keys `github`, `linkedin`, `x`, `website`; every value a string starting `https://` (migration 0004) | which host each key accepts, URL parsing, no credentials, ≤ 2048 |
| `experience`, `education` | a JSON array of at most 20 entries (Phase 2)                                                                                 | every field inside an entry: types, lengths, dates               |
| `portfolio_url`           | starts `http://` or `https://` (Phase 2)                                                                                     | URL parsing, normalisation, no credentials                       |

The `https://` check is what makes a `javascript:` link impossible to store even if the API had a
bug: rendering such a link is the one way user data here could run script. The inner shape of
experience and education can't run anything (it is rendered as text), so a database check for it
would cost complexity for little: if it's ever wrong, the API's response schema fails loudly.

A `CHECK` can't contain a subquery, so "every value starts with https://" uses an SQL/JSON path
expression, which is allowed (`jsonb_path_exists` is immutable; only its `_tz` variants aren't):

```sql
not jsonb_path_exists(social_links, '$.* ? (@.type() != "string" || !(@ starts with "https://"))')
```

`starts with` is case-sensitive, which is why the API stores the normalised `url.href`
(`HTTPS://X.COM` → `https://x.com/`): stored raw, a valid link would fail the check with a 500.

### Migration 0004 and `NOT VALID`

`ADD CONSTRAINT … CHECK` scans the whole table while holding an ACCESS EXCLUSIVE lock, which blocks
reads and writes of `profiles` for the scan. With a few rows that is milliseconds. For a large or
busy table, the lock-friendly way is two steps: `ADD CONSTRAINT … NOT VALID` (instant: checks only
new writes), then `VALIDATE CONSTRAINT` (scans under SHARE UPDATE EXCLUSIVE, so reads and writes go
on). drizzle-kit can't generate `NOT VALID`, so that would need a hand-written migration; not worth
it at this size. Before running 0004 in production, check that no existing row breaks it
([deployment.md](deployment.md#phase-4-release)).

### Skills: one vocabulary, slugs as identity

`skills` is shared: "TypeScript" exists once, and `user_skills` points to it with a position. The
slug (unique, `^[a-z0-9]+(-[a-z0-9]+)*$`, ≤ 40) decides identity: `Node.js` and `node.JS` are
the same skill (`node-js`), while `NodeJS` (`nodejs`) is a different one. The rules and why: [ADR 0016](adr/0016-skills-vocabulary-and-slugs.md).

Replacing a user's skills deletes their `user_skills` rows and inserts the new list, in one
transaction. Reordering in place can't work row by row: `user_skills_user_position_key` is a unique
_index_, which can't be `DEFERRABLE`, so swapping two positions collides halfway. A row lock on the
user (`SELECT … FOR NO KEY UPDATE`) queues two concurrent saves instead of letting them collide.

### The profile read

One statement: `users` → `profiles` (left join: a missing row is an empty profile) → a lateral
`jsonb_agg` of the skills in position order. On the large seed (`pnpm db:seed:large`, 10,000
users, 30,000 `user_skills` rows), `EXPLAIN (ANALYZE, BUFFERS)` for `load-user-5000`, 2026-12-18:

```text
Nested Loop Left Join  (actual time=0.571..0.576 rows=1.00 loops=1)
  Buffers: shared hit=5 read=8
  ->  Nested Loop Left Join
        ->  Index Scan using users_username_key on users u          Buffers: shared hit=1 read=2
        ->  Index Scan using profiles_pkey on profiles p            Buffers: shared hit=1 read=2
  ->  Aggregate
        ->  Sort  (Sort Key: us."position"; quicksort, 25kB)
              ->  Hash Join  (Hash Cond: (sk.id = us.skill_id))
                    ->  Seq Scan on skills sk  (rows=18.00)         Buffers: shared read=1
                    ->  Index Scan using user_skills_user_position_key on user_skills us
                                                                    Buffers: shared read=3
Planning Time: 5.610 ms
Execution Time: 0.769 ms
```

Three index lookups and 13 pages. The sequential scan reads all of `skills`, 18 rows in one page:
cheaper than an index. With a large vocabulary the planner would switch to `skills_pkey` (lesson 3).
A single cold run (first query after the seed): repeat it before quoting the time.

## GitHub snapshot (Phase 5)

`github_accounts` holds one linked account per user (primary key `user_id`) and one user per GitHub
account (`github_accounts_github_user_id_key` on GitHub's numeric id, which survives renames). No
token column: none is kept ([ADR 0017](adr/0017-github-account-linking.md)).
`github_repositories` is a **snapshot** of that account's public repositories, refreshed only when
the account is linked and when its owner presses Refresh
([ADR 0018](adr/0018-github-repo-snapshot-refresh.md)). Unlinking deletes the account row; the
foreign key cascades to the snapshot.

### How a refresh writes

GitHub returns at most 100 repositories, the most recently pushed (one page, one ETag). In one
transaction, after `SELECT … FOR UPDATE` on the account row (an unlink in the meantime ends the
refresh quietly):

1. a multi-row `INSERT … ON CONFLICT (user_id, github_repo_id) DO UPDATE` of the returned rows. The
   update sets name, description, URL, language, counts, fork/archived flags and push time from
   `excluded`, and **leaves `is_pinned` alone**, so a refresh never undoes the owner's featured
   choice;
2. `DELETE` of the user's rows whose `github_repo_id` isn't in the list (deleted at GitHub, made
   private, or pushed out of the 100); all of them when the list is empty;
3. the account: login (a rename is followed), ETag, `sync_status = 'ok'`, `last_synced_at`,
   `last_sync_error = null`.

A `304 Not Modified` writes only `last_synced_at` and the status. A failure writes only
`sync_status = 'error'` and one of our sentences in `last_sync_error`; the snapshot stays as it
was.

### Featured repositories

`PUT /users/me/github/featured` runs one statement, ownership in the `WHERE`:

```sql
UPDATE github_repositories
   SET is_pinned = (github_repo_id = ANY($ids))
 WHERE user_id = $me
RETURNING is_pinned;
```

If fewer rows come back pinned than ids were sent, an id wasn't the caller's: the transaction rolls
back (`400`). Two concurrent saves queue on the row locks, and each sets a complete set, so the cap
of 6 can't be exceeded without a database rule.

### Migration 0005 (text checks)

`github_repositories`: `name` 1–100 characters, `description` ≤ 300, `language` ≤ 50;
`github_accounts`: `repos_etag` ≤ 200. The API cuts GitHub's texts to these lengths in **code
points** (an emoji is one; `Array.from`, never `.slice()` on UTF-16 units), the `…` included, so a
cut never leaves half an emoji. Plain `ADD CONSTRAINT` (no `NOT VALID`): both tables are empty in
production until Phase 5 is released, so the scan is instant; the pre-check is in
[deployment.md](deployment.md#phase-5-release).

### The profile read, with GitHub

A second `LEFT JOIN LATERAL` adds the account (`github_accounts_pkey`) and a subquery that picks at
most 6 repositories: `WHERE is_pinned OR (NOT is_fork AND NOT is_archived)`, `ORDER BY is_pinned
DESC, stargazers_count DESC, pushed_at DESC NULLS LAST, github_repo_id LIMIT 6`. `jsonb_agg`
repeats the `ORDER BY`, because SQL doesn't promise to keep a subquery's order. Days are formatted
by Postgres in UTC (`to_char(pushed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')`).

On the large seed (1,000 linked accounts × 30 repositories), for `load-user-5490`, 2026-12-18,
`EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)`, the GitHub part of the plan:

```text
->  Index Scan using github_accounts_pkey on github_accounts ga   Buffers: shared hit=49
      SubPlan 1
        ->  Aggregate
              ->  Limit (rows=6.00)
                    ->  Sort  (Sort Key: gr.is_pinned DESC, gr.stargazers_count DESC,
                               gr.pushed_at DESC NULLS LAST, gr.github_repo_id;
                               top-N heapsort, 27kB)
                          ->  Bitmap Heap Scan on github_repositories gr (rows=24.00)
                                Filter: (is_pinned OR ((NOT is_fork) AND (NOT is_archived)))
                                Rows Removed by Filter: 6
                                Heap Blocks: exact=30           Buffers: shared hit=32
                                ->  Bitmap Index Scan on github_repositories_user_repo_key
                                      (rows=30.00)              Buffers: shared hit=2
Buffers (whole query): shared hit=62
Execution Time: 0.826 ms
```

62 pages for the whole profile, against 13 before Phase 5. 30 of them are heap blocks, one per
repository of this user. The likely reason (not verified): the seed's single `INSERT … SELECT` over
accounts × `generate_series` wrote the 1,000 users' rows interleaved, so each user's 30 rows sit in
30 different pages. A real snapshot is written by one upsert, so its rows should sit closer
together. Six runs: 1.473 ms (first, cold), then 0.915, 0.979, 0.832, 0.785, 0.826 ms: **median of
the five warm runs 0.832 ms**.

## Posts (Phase 6)

`posts` existed since migration 0001 (with its counters from 0002); Phase 6 adds the API that
writes it. One row per post: `author_id` (cascades from `users`), `content` (1–3,000 code points,
checked since 0001), `created_at`, `edited_at` (null until the first real edit), `updated_at`, the
like and comment counters, and a generated `search_vector` for a later phase.

### What the database checks, and what only the API checks

| Rule                                             | API (`postContentSchema`, friendly messages) | Database                                    |
| ------------------------------------------------ | -------------------------------------------- | ------------------------------------------- |
| 1–3,000 code points, not blank                   | yes                                          | `posts_content_valid` (0001)                |
| No control characters but `\t` and `\n`; no `\r` | yes (`\r\n` and `\r` become `\n`)            | `posts_content_characters` (0006)           |
| No bidi controls U+202A–U+202E, U+2066–U+2069    | yes ("Remove invisible text-direction …")    | `posts_content_characters` (0006)           |
| Only the author edits or deletes                 | `WHERE id = $id AND author_id = $me`         | —                                           |
| An edit is based on the current version          | `AND edited_at IS NOT DISTINCT FROM $v`      | — (same statement as the write, so no race) |

### Migration 0006 (`posts_content_characters`)

```sql
ALTER TABLE "posts" ADD CONSTRAINT "posts_content_characters"
  CHECK ("posts"."content" !~ '[\u0001-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]');
```

In a UTF-8 database, Postgres reads `\uXXXX` inside a regular expression as that code point, so the
class is the real characters. Text that only _spells_ an escape (`\u202E` typed as six characters,
`C:\Users\dev`) is ordinary text and is accepted; a constraint test checks both, which also proves
the backslashes survived drizzle-kit. NUL can't be stored in `text` at all, so the class starts at
U+0001. Right-to-left marks (U+061C, U+200E, U+200F) are allowed. Plain `ADD CONSTRAINT` (no
`NOT VALID`): production had no posts before Phase 6, and the pre-check in
[deployment.md](deployment.md#phase-6-release) confirms it. On the large seed (100,000 posts) the
same pre-check found 0 breaking rows.

### Lists: keyset pagination

Both lists are ordered `created_at DESC, id DESC` and fetch `limit + 1` rows: if the extra row
comes back, there is a next page, and its cursor is the last row kept. The cursor is
`base64url("<created_at ISO>|<id>")`, decoded strictly (one spelling per cursor) and passed as
bound parameters:

```sql
-- /posts (posts_created_idx); the second condition only with a cursor
select p.id, p.content, to_char(p.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), …,
       u.username, u.name
  from posts as p join users as u on u.id = p.author_id
 where true and (p.created_at, p.id) < ($1::timestamptz, $2::uuid)
 order by p.created_at desc, p.id desc
 limit 21;

-- /users/:username/posts: first the author (users_username_key; none means 404), then
-- (posts_author_created_idx), without the join
select … from posts as p
 where p.author_id = $1 and (p.created_at, p.id) < ($2::timestamptz, $3::uuid)
 order by p.created_at desc, p.id desc limit 21;
```

The row comparison continues exactly after the previous page's last post; the id breaks ties
between posts of the same millisecond. Timestamps are formatted by Postgres in UTC with
milliseconds, so the ISO string the client sees, the cursor and the `timestamptz(3)` column agree
to the millisecond (a JavaScript `Date` holds milliseconds exactly too).

Measured on the large seed (dev machine, 2026-12-21; `EXPLAIN (ANALYZE, BUFFERS)`, the first run
after the seed and the median of the next 5):

| Query (as the API sends it, `limit 21`)        | Plan                                                    | Buffers | First run | Median of 5 |
| ---------------------------------------------- | ------------------------------------------------------- | ------- | --------- | ----------- |
| `/posts`, first page                           | Index Scan `posts_created_idx` + Memoize + `users_pkey` | 87      | 1.023 ms  | 0.381 ms    |
| `/posts`, the page after 40,000 posts (keyset) | same                                                    | 87      | 0.552 ms  | 0.436 ms    |
| Most prolific author (1,016 posts), first page | Index Scan `posts_author_created_idx`                   | 24      | 0.235 ms  | 0.080 ms    |
| Same author, the page after 508 posts (keyset) | same                                                    | 25      | 0.226 ms  | 0.087 ms    |
| One post by id (`/posts/:id`)                  | Index Scan `posts_pkey` + `users_pkey`                  | 7       | 0.072 ms  | 0.064 ms    |

The deep page costs the same as the first: that is what the keyset buys. Why 87 buffers and not
Phase 2's 4 (table above): Phase 2 measured an index-only query that read no column outside the
index. The real query also reads each post's content from the table (21 posts on 21 different
pages, plus 3 index pages: 24) and looks up each author in `users_pkey` (21 lookups of 3 pages:
63; Memoize had no repeats to reuse on this page). The author list needs no join, hence 24. All
pages came from the cache (`shared hit`): the seed had just written them.

### Editing: `edited_at` is the version

One statement does the precondition, the no-op rule and the growing version
([ADR 0020](adr/0020-post-editing-with-a-version-precondition.md)):

```sql
with upd as (
  update posts
     set content    = $content,
         edited_at  = case when content is distinct from $content       -- old value on the right
                           then greatest(now(), edited_at + interval '1 millisecond')
                           else edited_at end,                          -- unchanged text keeps it
         updated_at = now()
   where id = $id and author_id = $me
     and edited_at is not distinct from $expected::timestamptz
  returning …)
select … from upd join users u on u.id = upd.author_id;
```

- `IS NOT DISTINCT FROM` matches two NULLs ("never edited"), which `=` doesn't.
- `greatest(now(), edited_at + 1 ms)` makes every real edit a new version, even two edits in one
  millisecond. GREATEST ignores NULLs, so the first edit gets `now()`. A test sets `edited_at`
  into the future and checks that the next edit gives exactly that plus 1 ms.
- `updated_at` is set in the SQL: Drizzle's `$onUpdate` only runs in its query builder.
- No row back: a second query (`select 1 … where id = $id and author_id = $me`) tells a conflict
  (`409`) from a missing or foreign post (`404`).
- The counter triggers update `like_count` and `comment_count` but never `edited_at`, so a like
  never makes an open editor's save fail.

Deleting a post cascades to its likes and comments, and the statement-level trigger lowers the
author's `post_count` (ADR 0010).

## Triggers

Migration `0002_counters_and_rules.sql`:

- **Counters** (`posts.like_count`, `posts.comment_count`, `users.post_count`,
  `users.follower_count`, `users.following_count`): statement-level triggers with transition
  tables. Why: ADR 0010.
- **One level of replies:** a `BEFORE INSERT` trigger on `comments` raising error 23514 with the
  constraint name `comments_one_reply_level`.

## Changing the schema

1. Edit the tables in `apps/api/src/db/schema/`.
2. `pnpm db:generate`: drizzle-kit writes a new SQL file into `apps/api/src/db/migrations/`.
   For things drizzle-kit can't express (triggers, extensions):
   `pnpm --filter @devconnect/api exec drizzle-kit generate --custom --name <what>`, then write SQL.
3. Read the generated SQL. It's what will run in production.
4. `pnpm db:migrate` applies it locally; `pnpm test:integration` applies all migrations to an empty
   test database and runs the tests.
5. Commit the schema change and the migration together. CI fails if they disagree.

Never edit a migration that has already run somewhere other than your machine; add a new one.
In production, migrations run before the new API version starts, so each one must also work with
the code that is still running ("expand, then contract": add the new column, deploy, then remove the
old one).

## Seed data

| Command                              | What you get                                                                                                                                                                                               |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm db:seed`                       | 8 fictional developers with profiles, skills, posts, likes, comments and follows; `aarav-mehta` has a linked GitHub account with 8 repositories. Password for every account: `seed-password-for-local-dev` |
| `pnpm db:seed:large`                 | 10,000 users, 100,000 posts, ~480,000 follows, ~300,000 likes, 100,000 comments; every 10th user has a linked GitHub account with 30 repositories (1,000 accounts, 30,000 repositories)                    |
| `pnpm db:seed:large --posts 1000000` | the size for the Phase 9 feed benchmark                                                                                                                                                                    |

Both replace all data and refuse to run against anything but a database on this machine. The seeded
GitHub logins contain two hyphens in a row (`devconnect--seed-aarav`, `devconnect--load-<n>`),
which GitHub doesn't allow, so no seeded link can lead to a real person's account.
`db:seed:large` prints each step's duration and the final table sizes.

The dev seed's 17 posts include code blocks (` ```ts `, ` ```sql `), inline code, one
edited post (`aarav-mehta`) and one long post of 2,939 code points (`diego`); `dev.ts` checks every
seeded post with `postContentSchema`, so a seed can't store what the API would refuse.

## Measurements

Measured on the development machine: Windows 11, Docker Desktop (WSL 2), PostgreSQL 18.6
(`postgres:18-alpine`), 2026-11-08. These are single runs unless noted: repeat a measurement and
report the median before quoting it anywhere. Nothing is claimed until it is measured.

### `pnpm db:seed:large` (10,000 users, 100,000 posts)

| Step                                             | Rows    | Time        | Per row |
| ------------------------------------------------ | ------- | ----------- | ------- |
| Follows                                          | 477,819 | 43.0 s      | 90 µs   |
| Likes                                            | 299,974 | 31.8 s      | 106 µs  |
| Comments                                         | 100,000 | 12.8 s      | 128 µs  |
| Posts                                            | 100,000 | 7.2 s       | 72 µs   |
| Everything else (users, skills, VACUUM, recount) |         | 5.5 s       |         |
| **Total**                                        |         | **100.3 s** |         |

Comments cost the most per row: five index entries, two foreign-key checks and the reply-depth
trigger for every row. Likes and comments also rewrite post rows through the counter triggers.

| Table        | Table data | Indexes |
| ------------ | ---------- | ------- |
| `follows`    | 31 MB      | 94 MB   |
| `posts`      | 74 MB      | 38 MB   |
| `post_likes` | 20 MB      | 30 MB   |
| `comments`   | 12 MB      | 20 MB   |

`follows` has three times more index than data: each row is two ids and a timestamp, and three
indexes each store a copy of those columns. Each post was written three times (insert, then one
rewrite per counter trigger); VACUUM makes the old copies' space reusable but doesn't shrink the
file.

### Pagination: page 2,000 of the explore timeline

| Query                                           | Pages read (buffers)               | Execution time |
| ----------------------------------------------- | ---------------------------------- | -------------- |
| `LIMIT 21 OFFSET 40000`                         | 444 (345 from cache, 99 from disk) | 210.1 ms       |
| Keyset: `WHERE (created_at, id) < (…) LIMIT 21` | 4 (all from cache)                 | 0.31 ms        |

Pages read is the fair comparison: 444 / 4 = 111 times more work for OFFSET, because it reads and
discards 40,000 index entries. The times aren't comparable: the OFFSET query ran first after a
Postgres restart (cold cache, 99 pages from disk), the keyset query ran warm.

### Other

| Metric                                                                     | Value                                                                                                                                    |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Integration test suite (49 tests, Phase 2)                                 | 10.9 s, 11.1 s (two runs)                                                                                                                |
| Integration test suite (83 tests, Phase 3)                                 | 23.6 s with the dev server stopped; 36.8 s with the dev server and a browser running                                                     |
| CI pipeline, Phase 2 (PR #1, GitHub Actions)                               | 54 s                                                                                                                                     |
| CI pipeline, Phase 3 (PR #2, GitHub Actions)                               | about 1 min (as GitHub displays it, rounded)                                                                                             |
| Revoked-session check (lesson 4), one run                                  | 2 pages, 0.14 ms with the partial index; 4,513 pages, 20.9 ms without it (Seq Scan)                                                      |
| Integration test suite (137 tests, Phase 4)                                | 36.6 s (one run, 2026-12-18, no servers running)                                                                                         |
| `db:seed:large` GitHub step (1,000 accounts, 30,000 repositories), one run | 1.2 s (2026-12-18); whole seed 111.4 s that run                                                                                          |
| `pnpm db:seed:large --posts 1000000` total time                            | To be measured                                                                                                                           |
| Size of `posts` at 1,000,000 posts                                         | To be measured                                                                                                                           |
| OFFSET vs keyset time, warm cache, median of 5 runs                        | To be measured (Phase 9)                                                                                                                 |
| `db:seed:large`, one run (2026-12-21)                                      | 105.8 s in total; posts step 6.9 s                                                                                                       |
| API time per request, dev seed, `pnpm dev:api` (2026-12-21)                | median of runs 2–6 (first run): `POST /posts` 10 ms (20), `GET /posts` 3 ms (5), `GET /posts/:id` 2 ms (3), `DELETE /posts/:id` 5 ms (8) |
| `GET /posts?limit=20` response size, dev seed (17 posts, uncompressed)     | 8,964 bytes                                                                                                                              |
| `GET /posts` worst case, computed (3,000 four-byte code points per post)   | 249,132 bytes for 20 posts; 622,632 bytes for 50 (uncompressed)                                                                          |
