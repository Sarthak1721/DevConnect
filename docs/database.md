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
    text image_public_id "one image, or none"
    text image_alt "1-500 chars, or none"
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
  unattached_images {
    uuid id PK
    text public_id UK "the file at Cloudinary"
    uuid owner_id "no foreign key"
    timestamptz delete_after
    int attempts
  }
```

## Tables

| Table                                    | Holds                                                   | Notable rules                                                                                             |
| ---------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `users`                                  | identity + the fields shown on every post card          | unique lower-case email; username format; counters ≥ 0                                                    |
| `profiles`                               | headline, bio, links, experience and education (JSONB)  | http(s)-only portfolio link; https-only known social links; ≤ 20 entries                                  |
| `skills`, `user_skills`                  | shared skill vocabulary; who has which skill, in order  | ≤ 20 skills per user (positions 0–19, unique per user)                                                    |
| `follows`                                | who follows whom                                        | composite primary key; no self-follow                                                                     |
| `posts`                                  | posts and their counters                                | 1–3,000 characters, not blank; image URL, id, width and height together; a description only with an image |
| `post_likes`                             | one row per (user, post)                                | composite primary key: a second like is impossible                                                        |
| `comments`                               | comments and one level of replies                       | reply on the same post (composite FK); replies to replies blocked (trigger)                               |
| `github_accounts`, `github_repositories` | a linked GitHub account and its repo snapshot (Phase 5) | one GitHub account per user, one user per GitHub account                                                  |
| `refresh_tokens`                         | one row per issued refresh token (ADR 0011)             | only SHA-256 hex digests are stored, never raw tokens; `retired_at` marks a token whose answer was lost   |
| `unattached_images`                      | stored images that no post or profile uses (Phase 10)   | one row per image; no foreign key, so it outlives the account                                             |

Conventions (ADR 0009): `uuid DEFAULT uuidv7()` keys, `timestamptz(3)` timestamps, `text` + named
`CHECK` constraints, `ON DELETE CASCADE` on every foreign key.

## Where each rule is enforced

| Rule                                            | API                                                           | Database                                                     |
| ----------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------ |
| Field formats and lengths                       | Zod (shared with the web forms): friendly messages            | `CHECK`: the guarantee                                       |
| Unique email / username / like / follow         | translates 23505 into `EMAIL_TAKEN`, ... (409)                | `UNIQUE`, primary keys                                       |
| Ownership ("only the author may edit")          | `WHERE author_id = $me` in the query                          | —                                                            |
| Counters                                        | never written by the API                                      | statement-level triggers (ADR 0010)                          |
| Cleanup when a user/post is deleted             | —                                                             | `ON DELETE CASCADE`                                          |
| Reserved usernames (admin, support, ...)        | `RESERVED_USERNAMES` in `packages/shared`                     | — (`me` is impossible anyway: 3-char minimum)                |
| A session is revoked                            | checks the whole family at use time (ADR 0011)                | partial index `refresh_tokens_revoked_family_idx`            |
| At most 6 featured GitHub repositories          | `MAX_FEATURED_REPOS`; one `UPDATE` sets the whole set         | — (one statement, so no race; see below)                     |
| Post text characters (Phase 6)                  | `postContentSchema`: friendly messages                        | `posts_content_characters` (0006)                            |
| An edit is based on the current version         | `edited_at IS NOT DISTINCT FROM $v` in the `UPDATE`           | — (one statement; see Posts below)                           |
| Comment text characters (Phase 7)               | `commentContentSchema`: friendly messages                     | `comments_content_characters` (0007)                         |
| Who may delete a comment (Phase 7)              | `USING posts … AND (c.author_id = $me OR p.author_id = $me)`  | — (one statement; see Comments and likes)                    |
| One follow per pair (Phase 8)                   | `ON CONFLICT DO NOTHING`: a repeat is a `200`                 | `follows_pkey` (follower_id, followee_id)                    |
| Every stored image is used or listed (Phase 10) | writes the row before the upload; attaches in one transaction | row triggers on `posts` and `users` (0008)                   |
| Image description characters (Phase 10)         | `imageAltSchema`: friendly messages                           | `posts_image_alt_valid`, `posts_image_alt_characters` (0008) |
| Nobody follows themselves (Phase 8)             | translates 23514 into a `400`                                 | `follows_not_self`                                           |

## Indexes and the queries they serve

Plans below are from a verification run (Linux, PostgreSQL 18.6) on 10,000 users and 100,000
posts generated with `pnpm db:seed:large`; the development machine's numbers are under
[Measurements](#measurements). "Buffers" counts the 8 kB pages read: it shows how much work a
query does, independent of how fast the machine is.

| Query                                                                                                    | Index                                                                                  | Plan                                                                | Buffers |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------- |
| Explore, first page (`ORDER BY created_at DESC, id DESC LIMIT 21`)                                       | `posts_created_idx`                                                                    | Index Only Scan                                                     | 4       |
| Explore, next page (keyset: `WHERE (created_at, id) < (…)`)                                              | `posts_created_idx`                                                                    | Index Only Scan                                                     | 4       |
| Explore, page 2,000 with `OFFSET 40000`                                                                  | `posts_created_idx`                                                                    | Index Only Scan, 40,021 rows read and thrown away                   | 426     |
| Profile timeline (`WHERE author_id = …`)                                                                 | `posts_author_created_idx`                                                             | Index Only Scan                                                     | 4       |
| Comment thread (`WHERE post_id = … AND parent_id IS NULL`)                                               | `comments_post_created_idx`                                                            | Index Scan + filter                                                 | 4       |
| Followers list of the most-followed user                                                                 | `follows_followee_created_idx`                                                         | Index Only Scan                                                     | 4       |
| "Which of these 20 posts did I like?"                                                                    | `post_likes_pkey`                                                                      | Index Only Scan                                                     | 3       |
| Post search, a rare word (926 matches) ([Search](#search-phase-11))                                      | `posts_search_vector_idx` (GIN), `posts_pkey`, `users_pkey`                            | Bitmap Index Scan, then a top-21 sort (dev machine, 2026-12-25)     | 1,108   |
| Post search, a common word (32,780 matches)                                                              | the same                                                                               | the same (dev machine, 2026-12-25)                                  | 12,168  |
| People search, first and last name                                                                       | `users_name_trgm_idx`, `users_username_trgm_idx` (GIN)                                 | BitmapOr of both, per word (dev machine, 2026-12-25)                | 339     |
| "Has this session been revoked?" (every refresh, lesson 4)                                               | `refresh_tokens_revoked_family_idx` (partial)                                          | Index Only Scan                                                     | 2       |
| Public profile by username (users + profiles + skills, Phase 4)                                          | `users_username_key`, `profiles_pkey`, `user_skills_user_position_key`                 | Index Scans (dev machine, 2026-12-18)                               | 13      |
| …plus the GitHub section (30 repos, Phase 5)                                                             | + `github_accounts_pkey`, `github_repositories_user_repo_key`                          | Index Scan + Bitmap Heap Scan, top-N sort (dev machine, 2026-12-18) | 62      |
| `/posts` as the API sent it in Phase 6, any page (content + authors); since Phase 10 [130](#whose-photo) | `posts_created_idx`, `users_pkey`                                                      | Index Scan + Memoize (dev machine, 2026-12-21)                      | 87      |
| `/users/:username/posts`, any page (Phase 6)                                                             | `posts_author_created_idx`                                                             | Index Scan (dev machine, 2026-12-21)                                | 24–25   |
| `/feed`, 48 followees, 1,000,000 posts (Phase 9)                                                         | `follows_follower_created_idx`, `posts_author_created_idx`, `posts_pkey`, `users_pkey` | LATERAL top-21 per followee, then a sort (dev machine, 2026-12-24)  | 296     |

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

"Leads some index" isn't always enough. A reply's foreign key has two columns, `(parent_id, post_id)`,
so for every deleted comment Postgres looks for replies with `parent_id = $1 AND post_id = $2`. Until
migration `0011` no index had both columns. When replies are rare, or sit in few threads, the statistics
make the search by post look cheaper, and then every deleted comment reads all comments of the post:
7,000 comments, 7,000 times. In the reviewer's test (100,000 posts) deleting a post with 7,000 comments
took 8.6 s, close to the API's 10 s statement timeout, and deleting its author as well.
`comments_parent_post_idx (parent_id, post_id) WHERE parent_id IS NOT NULL` brought it to 58 ms, for
112 kB. On `pnpm db:seed:large`: see [Measured](#measured-dev-machine-2026-12-23), "Deleting the busy
post".

### Lesson 3: the planner skips an index that wouldn't help

On the generated data, a trigram search for `load-usr-123` used a sequential scan: every generated
username starts with `load-user-`, so nearly every row is "similar" and reading the whole table is
cheaper. Indexes pay off for selective conditions.

With realistic names (`pnpm db:seed:large --realistic`, Phase 11) the same indexes are used: "sarthak
kankarej" reads 339 pages, and `pnpm bench:search` fails if a rare name stops using them. Test data decides
which plan you see, so it must look like the real thing.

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

### Lesson 5: a table can be mostly empty pages

An `UPDATE` in Postgres writes a new copy of the row. `VACUUM` lets the old copy's space be used again, but
the file doesn't shrink. After the seed's likes and comments, on the development machine:

```sql
with t as (select (ctid::text::point)[0]::int as page from posts)
select count(distinct page) as pages_with_posts, pg_relation_size('posts') / 8192 as pages_in_file from t;
--  pages_with_posts | pages_in_file
--             14921 |         34157
```

Reading the whole table goes through all 34,157 pages; an index goes only to pages with posts. Postgres
chose the whole table for a common search word all the same, because its default `random_page_cost` makes
index reads look expensive. Migration 0010 lowers it ([ADR 0030](adr/0030-random-page-cost.md)). At 1,000,000
posts without likes and comments the table has no empty pages: 117,521 of 117,521 hold posts.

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
like and comment counters, and a generated `search_vector` ([Search](#search-phase-11)).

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

## Comments and likes (Phase 7)

`post_likes` and `comments` existed since migration 0001, with their counters and the reply-depth
trigger from 0002; Phase 7 adds the API that writes them and migration 0007.

### What the database checks, and what only the API checks

| Rule                                              | API                                                                   | Database                                                              |
| ------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------- |
| One like per user and post                        | `ON CONFLICT DO NOTHING`: a repeated PUT is a no-op (200)             | `post_likes_pkey (user_id, post_id)`                                  |
| Comment text: 1–1,000 code points, the post rules | `commentContentSchema`: friendly messages                             | `comments_content_valid` (0001), `comments_content_characters` (0007) |
| A reply's parent is on the same post              | maps the FK error to 404                                              | `comments_parent_same_post_fk (parent_id, post_id)` (0001)            |
| One level of replies                              | maps the trigger's error to 400 (`parentId`)                          | `comments_one_reply_level` trigger (0002)                             |
| Delete: the comment's author or the post's author | `DELETE … USING posts … AND (c.author_id = $me OR p.author_id = $me)` | —                                                                     |
| Counts (`like_count`, `comment_count`)            | never written; read after the change                                  | statement-level triggers (ADR 0010)                                   |
| Replies go with their comment                     | —                                                                     | `ON DELETE CASCADE` on the parent FK                                  |

The depth trigger is `BEFORE INSERT`, so it runs before the foreign keys are checked: a reply
aimed at a reply on another post answers 400, not 404 (decided at plan review). When the post and
the parent are both missing, the API answers 404 either way, so nothing depends on which foreign
key Postgres reports first.

### Migration 0007 (`comments_content_characters`)

```sql
ALTER TABLE "comments" ADD CONSTRAINT "comments_content_characters"
  CHECK ("comments"."content" !~ '[\u0001-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]');
```

The same class as 0006, now built once in `db/schema/columns.ts` (`allowedTextCharacters`) and
used by both tables; `constraints.test.ts` runs the same cases on both and checks that the two
stored definitions are identical. Expand-only: the running Phase 6 code writes no comments.

### A like: two statements, no transaction

```sql
insert into post_likes (user_id, post_id) values ($me, $post)
  on conflict do nothing returning 1;          -- a row back: created (201); none: already liked (200)
-- (unlike: delete from post_likes where user_id = $me and post_id = $post returning 1)
select like_count from posts where id = $post; -- no row: the post was deleted meanwhile (404)
```

Why the count is a second statement:

- **The trigger runs after the statement.** The counter trigger is statement-level, so it updates
  `posts` after the insert's statement finished. A data-modifying CTE
  (`with l as (insert …) select like_count from posts …`) sees the snapshot from before the
  statement: the old count.
- **The lock is held for one statement only.** The trigger's `UPDATE posts` takes the post row's
  lock (FOR NO KEY UPDATE, so it doesn't block foreign-key checks of other likes and comments).
  In autocommit that lock ends with the statement. Wrapping both statements in a transaction
  would keep it through the read and lengthen the queue on a busy post.
- **What it costs:** the count may include another user's like that landed in between; that is
  the truth at the moment of the read, never drift. A post deleted between the two statements
  answers 404; the cascade removed the like too.

### Comment lists

```sql
-- top-level, newest first (comments_post_created_idx, scanned backward)
select c.…, u.username, u.name,
       (select count(*) from comments r where r.parent_id = c.id)::int as reply_count
  from comments c join users u on u.id = c.author_id
 where c.post_id = $post and c.parent_id is null
   and (c.created_at, c.id) < ($1::timestamptz, $2::uuid)   -- with a cursor only
 order by c.created_at desc, c.id desc limit 21;

-- replies, oldest first (comments_parent_created_idx)
… where c.parent_id = $comment and (c.created_at, c.id) > ($1, $2) order by c.created_at, c.id limit 21;
```

`replyCount` is counted per page (21 index-only lookups on `comments_parent_created_idx`), not
stored: no counter column, no trigger, nothing to drift. The cost grows with a comment's replies,
which the measurement below puts at about 0.3 ms for a page holding a 2,000-reply comment.

### Measured (dev machine, 2026-12-23)

On `pnpm db:seed:large` (PostgreSQL 18.7, Docker Desktop on Windows 11). The busy post has 5,001
top-level comments and 2,000 replies to one of them, written in the newest tenth of the post's
year. `EXPLAIN (ANALYZE, BUFFERS)` on the queries as the API sends them: the first run after the
seed (no Postgres restart, so "first" is not a cold disk), then the median of the next 5.

| Query (`limit 21`)                                 | Plan                                                                         | Buffers (first run) | First run                     | Median of 5                 |
| -------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------- | ----------------------------- | --------------------------- |
| Busy post, first top-level page                    | Index Scan Backward `comments_post_created_idx` + filter, 56 replies skipped | 207 (19 read)       | not captured¹                 | 0.459 ms                    |
| Busy post, the page after 4,000 top-level comments | same, no rows skipped                                                        | 150 (20 read)       | 1.220 ms                      | 0.472 ms                    |
| The page holding the 2,000-reply comment           | same; the `replyCount` subplan reads 2,000 index entries                     | 164 (19 read)       | 1.751 ms                      | 0.792 ms                    |
| Replies, first page                                | Index Scan `comments_parent_created_idx` + incremental sort                  | 162 (15 read)       | 1.057 ms                      | 0.602 ms                    |
| Replies, the page after 1,900                      | same                                                                         | 163 (10 read)       | 1.111 ms                      | 0.547 ms                    |
| post-states for 50 ids                             | Bitmap Index Scan `posts_pkey` + the viewer's likes (`post_likes_pkey`)      | 198 (4 read)        | 8.053 ms                      | 0.771 ms                    |
| One like on the busy post (`BEGIN … ROLLBACK`)     | Insert + 2 FK checks + `post_likes_count_after_insert`                       | —                   | 22.487 ms (trigger 16.475 ms) | 7.220 ms (trigger 3.480 ms) |

¹ The first run's timing was lost to a script error; only its buffers were printed. The figure is
the median of 5 runs after it.

- **No partial index needed.** The first page reads past 56 replies because the busy thread's
  replies are the newest rows of the post; deeper pages skip none. A partial index
  `(post_id, created_at desc, id desc) WHERE parent_id IS NULL` would save those 56 entries
  (well under a millisecond), at the price of a second index on every comment insert.
- **Buffers.** Most of the 150–207 pages are the 21 `users_pkey` lookups (3 pages each) and the
  21 `replyCount` lookups; the comment rows themselves are a handful of pages.
- **The replies index has no `id`.** `comments_parent_created_idx` is `(parent_id, created_at)`,
  so the id tie-break costs an incremental sort of the 21–22 rows (30 kB): not worth an index
  change.

**A burst of likes** (`pnpm bench:likes`, the API running under `pnpm dev`; 50 users, fresh
posts every round, 5 rounds after one warm-up burst; the median over the 5 rounds). "API log" is
the API's own `PUT … → 201 (N ms)` line for each request (whole milliseconds); "client" is timed by
the script, network and JSON included:

| Burst                               | Median request (API log) | Slowest request (API log) | Whole burst (client) | Slowest request (client) |
| ----------------------------------- | ------------------------ | ------------------------- | -------------------- | ------------------------ |
| 50 users like the same post at once | 102 ms                   | 112 ms                    | 124.4 ms             | 123.1 ms                 |
| 50 users like 50 different posts    | 50 ms                    | 54 ms                     | 70.0 ms              | 68.1 ms                  |

The difference is the queue on the one post row's lock. After every round the post's
`like_count` was exactly 50, and there was no counter drift after the run.

**Deleting the busy post** (Phase 12): 7,001 comments, 2,000 of them replies, 107,000 comments in the table.
`EXPLAIN (ANALYZE) DELETE FROM posts WHERE id = …` after `ANALYZE comments`, three runs each, rolled back,
PostgreSQL 18.7, 2026-12-25:

| `comments_parent_post_idx` | Execution time               | Of that, the foreign key for replies |
| -------------------------- | ---------------------------- | ------------------------------------ |
| without                    | 10,490, 10,419 and 10,338 ms | 10,477, 10,406 and 10,324 ms         |
| with                       | 216, 210 and 222 ms          | 196, 197 and 210 ms                  |

For each deleted comment Postgres looks for its replies (`comments_parent_same_post_fk`, 7,001 times), and the
index answers exactly that question. It is 32 kB here, because it holds only the replies.

## Follows (Phase 8)

`follows`, its indexes and its counters exist since migrations 0001 and 0002; Phase 8 adds the API
that writes them, and no migration.

### A follow: two statements, two locked users

```sql
insert into follows (follower_id, followee_id)
select $me, id from users where username = $name
    on conflict do nothing returning 1;                    -- a row back: created (201)
-- (unfollow: delete from follows f using users u
--   where u.username = $name and f.followee_id = u.id and f.follower_id = $me returning 1)
select id, follower_count from users where username = $name; -- no row: unknown user (404)
```

Two autocommit statements for the reasons given for [a like](#a-like-two-statements-no-transaction).
The database decides the refusals, by constraint name: 23514 `follows_not_self` (yourself, 400),
23503 `follows_follower_id_users_id_fk` (the caller's account is gone, 401) and
`follows_followee_id_users_id_fk` (the other user was deleted meanwhile, 404).

**Why both users are locked in id order.** One follow changes two rows: the follower's
`following_count` and the followee's `follower_count`. If each request locked "its own" user first,
A following B while B follows A could leave each holding the row the other needs: a deadlock. The
trigger locks both rows with `ORDER BY id … FOR NO KEY UPDATE` before updating, so whoever comes
second waits at the first row, holding nothing. An integration test runs that pair 20 times.

### Lists: the username breaks ties

```sql
select u.username, u.name, p.headline, u.avatar_url, f.created_at
  from follows f
  join users u on u.id = f.follower_id
  left join profiles p on p.user_id = u.id
 where f.followee_id = $user
   and f.created_at <= $c and (f.created_at < $c or u.username < $name)  -- with a cursor only
 order by f.created_at desc, u.username desc limit 21;
-- following: the same with follower_id and followee_id swapped (follows_follower_created_idx)
```

The other lists page by `(created_at, id)`, but a user id must not leave the API, so it can't be in a
cursor ([ADR 0023](adr/0023-follows.md)). `created_at <= $c` is the part the index uses: the scan
starts at the cursor. The second condition only drops rows of the cursor's own millisecond that
were already shown. The index's last column (the user id) doesn't match the username order, so
Postgres adds an **Incremental Sort**: rows arrive sorted by `created_at`, only equal times are
sorted by username, and it stops after one page.

```text
Limit (actual time=0.176..0.180 rows=21.00 loops=1)                     -- the page after 5,000
  Buffers: shared hit=139
  ->  Incremental Sort (rows=21.00)
        Sort Key: f.created_at DESC, u.username DESC
        Presorted Key: f.created_at
        ->  Nested Loop Left Join (rows=22.00)
              ->  Nested Loop (rows=22.00)
                    ->  Index Only Scan using follows_followee_created_idx on follows f (rows=23.00)
                          Index Cond: (followee_id = … AND created_at <= …)
                          Buffers: shared hit=4
                    ->  Index Scan using users_pkey on users u (loops=23)
                          Filter: (f.created_at < … OR username < …)
              ->  Index Scan using profiles_pkey on profiles p (loops=22)
```

### Follow states

`findFollowStates` reads up to 50 users by `users_username_key` and answers two `EXISTS` per user.
Postgres picks the cheaper way for each: a viewer's small set of follows is read once, index-only;
for a viewer with thousands of followers, "follows me" becomes 50 lookups in `follows_pkey`.

### Measured (dev machine, 2026-12-23)

On `pnpm db:seed:large` (478,229 follows; PostgreSQL 18.7, Docker Desktop on Windows 11).
`EXPLAIN (ANALYZE, BUFFERS)`: the first run after the seed (no Postgres restart, so not a cold disk),
then the median of the next 5. The most-followed user has 8,999 followers. A script error (it chose
the same user as follower) meant the last three rows ran a few minutes later, for another user.

| Query                                                          | Buffers (median runs) | First run                   | Median of 5                 |
| -------------------------------------------------------------- | --------------------- | --------------------------- | --------------------------- |
| Most-followed user's followers, first page                     | 136                   | 0.976 ms                    | 0.419 ms                    |
| The page after 5,000 followers                                 | 139                   | 0.776 ms                    | 0.271 ms                    |
| follow-states, 50 names, the most-followed user as viewer      | 283                   | 0.558 ms                    | 0.454 ms                    |
| A following list, first page                                   | 136                   | 0.898 ms                    | 0.257 ms                    |
| follow-states, 50 names, an ordinary viewer                    | 137                   | 0.847 ms                    | 0.370 ms                    |
| One follow of that user (`BEGIN … ROLLBACK`), two users locked | 18                    | 5.146 ms (trigger 4.244 ms) | 0.890 ms (trigger 0.572 ms) |

- **Against Phase 2's 4 buffers:** the followers index still costs 4. The other 132 are the lookups
  Phase 2 didn't need: 22 users and 22 profiles, 3 pages each, for names and headlines.
- **Depth costs nothing:** 139 buffers after 5,000 followers, 136 on the first page.

Response sizes: the dev seed's largest followers page (6 rows) is 790 bytes. Computed worst case
(not measured; every name and headline at its limit in 4-byte characters): 15,464 bytes for 20
rows, 38,474 for 50.

## Feed (Phase 9)

`/feed` is built when it is read ([ADR 0024](adr/0024-feed.md)): no feed table, no migration, no new
index. Two queries were measured. Both find the ids of the page first and read the text of only those
21 rows; they differ in how they find the ids.

```sql
-- A: semi-join. Only in scripts/bench-feed.ts.
select k.id from posts as k
 where k.author_id in (select f.followee_id from follows as f where f.follower_id = $me)
   and (k.created_at, k.id) < ($c, $id)                    -- with a cursor only
 order by k.created_at desc, k.id desc limit 21;

-- B: the newest 21 of each followed author, then the newest 21 of those. feedQuery() in the API.
select k.id from follows as f
 cross join lateral (
   select p.id, p.created_at from posts as p
    where p.author_id = f.followee_id and (p.created_at, p.id) < ($c, $id)
    order by p.created_at desc, p.id desc limit 21         -- one author may fill the whole page
 ) as k
 where f.follower_id = $me
 order by k.created_at desc, k.id desc limit 21;
```

```text
B, typical viewer, 1,000,000 posts          A, short feed, 1,000,000 posts
Limit (rows=21, buffers=149)                Limit (rows=6, buffers=1,044,561)
  Sort (rows=21)                              Nested Loop (rows=6)
    Nested Loop (rows=1,008)                    Index Scan posts_created_idx (rows=1,002,100)
      Index Only Scan follows_follower_…        Memoize (loops=1,002,100)
        (rows=48)                                 Index Only Scan follows_pkey (loops=12,050)
      Limit (rows=21, loops=48)
        Index Only Scan posts_author_created_idx
```

**A walks the newest posts and asks of each "is this author followed?"**, until it has 21. That is quick
when many recent posts match and very slow when few do: with fewer than 21 posts in the feed it reads
every post on the site. **B asks each followed author for their newest posts**, so its work depends on
how many people are followed and not on how many posts exist.

### Measured (dev machine, 2026-12-24)

`pnpm bench:feed`, PostgreSQL 18.7, Docker Desktop on Windows 11, `shared_buffers` 128 MB. Median of 5
runs, timed by the client over one connection; buffers (hit + read) from `EXPLAIN (ANALYZE, BUFFERS)`.
Both queries returned the same rows for every viewer.

| Viewer        | What they follow                                              |
| ------------- | ------------------------------------------------------------- |
| Typical       | 48 seeded authors (the median)                                |
| Quiet         | 50 authors with 2 posts each                                  |
| Many          | 2,000 seeded authors                                          |
| Nobody        | no one                                                        |
| Typical, deep | the typical viewer, after 2,000 feed posts                    |
| Short feed    | 3 authors, 6 posts in all: every new user                     |
| Gone quiet    | 2,000 authors with one post each, older than every other post |

**1,000,000 posts, no likes or comments** (the data the choice was made on):

| Viewer        | A ms     | A buffers | B ms  | B buffers |
| ------------- | -------- | --------- | ----- | --------- |
| Typical       | 7.93     | 4,030     | 3.53  | 296       |
| Quiet         | 623.26   | 236,244   | 3.18  | 303       |
| Many          | 3.49     | 499       | 28.03 | 6,207     |
| Nobody        | 3,032.12 | 1,044,560 | 2.90  | 3         |
| Typical, deep | 5.55     | 3,332     | 3.56  | 298       |
| Short feed    | 2,999.94 | 1,044,603 | 3.37  | 56        |
| Gone quiet    | 3,024.60 | 1,036,782 | 7.90  | 6,170     |

**100,000 posts**, without and with the default likes and comments:

| Viewer        | A ms, without | B ms, without | A ms, with | B ms, with |
| ------------- | ------------- | ------------- | ---------- | ---------- |
| Typical       | 3.76          | 2.26          | 2.59       | 2.17       |
| Quiet         | 22.01         | 2.15          | 2.43       | 3.97       |
| Many          | 2.50          | 10.99         | 2.59       | 10.57      |
| Nobody        | 64.89         | 1.82          | 2.00       | 2.92       |
| Typical, deep | 2.68          | 2.25          | 3.50       | 3.60       |
| Short feed    | 67.65         | 2.33          | 1.97       | 1.83       |
| Gone quiet    | 67.87         | 5.27          | 61.77      | 5.46       |

- **Ten times the posts** ("without" at 100,000 against 1,000,000): A's worst case went from 67.87 ms to
  3,032.12 ms, B's from 10.99 ms to 28.03 ms.
- **A's plan isn't stable.** With likes and comments the `posts` table is about three times larger (74 MB
  against 25 MB), and Postgres then collected and sorted the followees' posts for the typical, quiet,
  short and empty feeds instead of walking the newest posts.
- **A wins only for Many**, where every few recent posts match. "Gone quiet" follows just as many people
  and is A's worst kind of viewer, so the number of followees can't tell when A would be safe.
- **B was chosen:** its worst median (28.03 ms) is under the 50 ms limit set before measuring; A's isn't.

The best case for B is a freshly vacuumed table, because it reads posts index-only. A like rewrites the
post's row, and until the next vacuum such pages are visited in the table too. With index-only scans
switched off, at 1,000,000 posts, B took 3.31 ms and 1,124 buffers (Typical) and 40.85 ms and 34,121
buffers (Many).

The first runs after the seed (no Postgres restart, `EXPLAIN` time) were 1.22 ms for B's typical viewer
and 55.19 ms for Many. A ran first each time, so B found part of its pages already cached.

`GET /feed` at 1,000,000 posts, typical viewer, `pnpm dev:api`, from the API log: 7 ms median of runs 2–6
(first run 16 ms; the slowest of the five 24 ms, with the web app running on the same machine). A page
of 20 generated posts is 5,442 bytes, uncompressed; real posts are longer or shorter.

## Images (Phase 10)

Cloudinary stores the files; the database knows who uses them. One rule holds at all times: **every image
we store is used by exactly one post or profile, or it is a row in `unattached_images`**
([ADR 0026](adr/0026-unattached-images-and-their-cleaner.md)).

| Moment                       | What happens to the row                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| before the upload            | inserted, `delete_after` in 24 hours; `url`, `width`, `height`, `stored_at` are null |
| Cloudinary has the file      | those four are filled in: only now can it be attached                                |
| the upload failed            | stays for its 24 hours, because the file may still arrive                            |
| a post or profile uses it    | deleted, in the transaction that writes the post or user                             |
| that post or profile lets go | inserted again by a trigger, due at once                                             |
| the cleaner deleted the file | deleted                                                                              |

### Attaching

The first statement of the transaction that writes the post or user:

```sql
delete from unattached_images
 where id = $id and owner_id = $me and stored_at is not null
   and delete_after > now() and attempts = 0
returning public_id, url, width, height;
```

- Two posts claiming one upload: the second waits for the first one's row lock, then finds nothing.
- If the rest of the transaction refuses (another version, not the author), everything is rolled back and
  the upload is still there.
- `attempts = 0` keeps out a row the cleaner has taken: its `delete_after` was moved ahead, so it looks
  fresh while the file is being deleted.

### Migration 0008 and its triggers

It adds the table, `posts.image_width`, `image_height` and `image_alt`, and four row triggers: after a
delete, and after an update of the image's id, on `posts` and on `users`. A `WHEN` clause skips rows
without an image, so a like or an edit of the text costs nothing. Unlike the counters these are row
triggers: each old image is a row of its own.

- They use `date_trunc('milliseconds', now())`. `timestamptz(3)` rounds, so a plain `now()` could lie up to
  half a millisecond in the future, and the cleaner that runs right after would miss the row.
- `TRUNCATE` fires no row triggers. Both seeds first copy the images in use onto the list
  (`seed/wipe.ts`).

### The cleaner

`modules/images/image-cleaner.ts` runs when the API starts and after anything that may have listed an
image. It takes rows, deletes the files with no transaction open, and forgets the rows:

```sql
with due as materialized (
  select id from unattached_images where delete_after <= now()
   order by delete_after limit 10 for update skip locked)
update unattached_images as i
   set delete_after = now() + interval '10 minutes', attempts = i.attempts + 1
  from due where i.id = due.id
returning i.id, i.public_id, i.attempts;
```

Two cleaners never take the same row, and one that crashes leaves its rows to be tried again after 10
minutes. When Cloudinary doesn't answer or refuses us, it stops until the next run. What is waiting:

```sql
select public_id, attempts, delete_after from unattached_images order by delete_after;
```

### Whose photo

`coalesce(u.avatar_url, (select g.avatar_url from github_accounts g where g.user_id = u.id))`, written once
in `db/sql-helpers.ts` ([ADR 0027](adr/0027-which-photo-is-shown.md)). Postgres runs the lookup, by primary
key, only for people without a photo of their own.

What it costs, 2026-12-24, PostgreSQL 18.7 on the development machine, `pnpm db:seed:large` (100,000
posts; every 10th user has a linked GitHub account, and nobody has a photo of their own, so the lookup runs
for every post). `EXPLAIN (ANALYZE, BUFFERS)`, first page (21 rows), one run to warm the cache, then 5 runs
with the four queries taking turns. "Before" is the query of commit `420138e`, run on the same data:

| Query                                       | Pages read | Execution time, median of 5 (range) |
| ------------------------------------------- | ---------- | ----------------------------------- |
| `/posts`, before                            | 87         | 0.851 ms (0.670–1.346)              |
| `/posts`, with photo and image              | 130        | 0.814 ms (0.728–0.949)              |
| `/feed`, 48 followees, before               | 302        | 1.450 ms (1.161–1.556)              |
| `/feed`, 48 followees, with photo and image | 344        | 1.557 ms (1.323–1.847)              |

The lookup is an Index Scan on `github_accounts_pkey`, once per post: 43 and 42 more pages, about 2 per
post, all from the cache. The times overlap, so these runs show no measurable difference. The seeded
accounts have no photo address; the lookup reads the same row either way.

### Processing and upload times

`pnpm bench:images`: median of 10 runs, 2026-12-24, on the development machine (Windows 11, Node.js
24.24.0, sharp 0.35.6). Render's instance has a tenth of a CPU.

| Picture                       | Bytes in  | Stored  | CPU time | Elapsed |
| ----------------------------- | --------- | ------- | -------- | ------- |
| Phone photo, as a post        | 3,046,345 | 173,817 | 344 ms   | 330 ms  |
| Phone photo, as an avatar     | 3,046,345 | 16,767  | 78 ms    | 84 ms   |
| Shrunk photo, as a post       | 288,514   | 144,135 | 109 ms   | 84 ms   |
| Shrunk photo, as an avatar    | 288,514   | 17,905  | 62 ms    | 40 ms   |
| Code screenshot, as a post    | 121,357   | 167,996 | 31 ms    | 25 ms   |
| Code screenshot, as an avatar | 121,357   | 11,942  | 31 ms    | 27 ms   |

`POST /images` through the local API to the real Cloudinary, 5 runs each, 2026-12-24:

| Picture         | Bytes sent | Whole request, median (all)             | Stored  | Delivered at 640 | at 1280 |
| --------------- | ---------- | --------------------------------------- | ------- | ---------------- | ------- |
| Code screenshot | 198,014    | 2,342 ms (2743, 2342, 2303, 2980, 2228) | 170,457 | 19,640           | 68,104  |
| Shrunk photo    | 352,642    | 1,740 ms (1568, 1470, 1743, 1740, 2457) | 127,401 | 7,732            | 33,884  |

Peak memory of the API while uploading, on Linux with 512 MB: at most 468 MB
([deployment.md](deployment.md#memory-while-uploading-phase-10)).

## Search (Phase 11)

Posts are found by their words ([ADR 0028](adr/0028-post-search-with-postgres.md)), people by name,
username or skill ([ADR 0029](adr/0029-people-search.md)). PostgreSQL does both.

### Two kinds of index

- **Words (posts).** Postgres cuts a text into tokens, drops very common words ("the") and reduces the rest
  to their roots: "running" and "runs" are both `run`. That list is the column `search_vector`. The GIN index
  on it works like the index of a book: for each root, the posts that hold it.
- **Letters (people).** `pg_trgm` cuts a name into groups of three letters. Two names that share many groups
  are similar, so a typo still finds the person. The GIN indexes on `users.name` and `users.username` list
  the names for each group.

### Developer words: `search_text()` (migration 0009)

Postgres's parser reads "Node.js" and "CI/CD" as one token each and drops the pluses of C++. `search_text()`
rewrites such words first; the migration explains each step. The column and every search use it.

```
Node.js, nodejs, #nodejs → node_js     C++, #cpp → cpp     C# → Csharp     CI/CD → CI_CD
```

**To change the function,** write a migration that replaces it **and** repeats
`ALTER TABLE posts ALTER COLUMN search_vector SET EXPRESSION AS (…)`. Postgres doesn't recompute stored
columns by itself: old posts would keep the old words. drizzle-kit doesn't see the function at all; when the
column's formula changes, it generates DROP COLUMN + ADD COLUMN, which also drops the index. Replace that SQL
by hand, keep the snapshot. SET EXPRESSION locks the table and rewrites every row.

### Post search: matches first, then the page

1. `matches`: the index finds every post that holds the words; each gets a score (`ts_rank`: more mentions,
   and words close together, score higher). For "newest" everyone's score is 0.
2. `page`: the best 21 after the cursor.
3. Only for those: text, author, photo.

`MATERIALIZED` keeps step 1 apart from step 2. Without it Postgres may walk the posts from the newest and
test each one until it has 21. That is quick for a common word, and reads everything for a word nobody uses:
4,407.3 ms against 2.4 ms at 1,000,000 posts.

### People search: every word must match

`people-words.ts` cuts the text into terms and asks which are exactly a skill. The query then collects, per
term, the people whose name, username or skills fit, keeps each person's best hit per term, drops everyone
who misses a term, and adds up the rest. The trigram operators stand in branches of their own; in one `OR`
with a length check, Postgres couldn't use the indexes.

### Measured (dev machine, 2026-12-25)

`pnpm bench:search` on `pnpm db:seed:large --realistic` (10,000 people, 99 skills; PostgreSQL 18.7, Docker
Desktop on Windows 11, code of `7cd96fe` and migration 0010). Median of 5 on the client, after a warm-up. The
rule, set before measuring: under 150 ms at 100,000 posts, except for twelve words. It held in three runs;
this is the third. The seed's texts are cut from this repository's docs, so other docs give other counts.

| Posts, 100,000 (ms)       | Matches | Best match | Newest | Newest without `MATERIALIZED` |
| ------------------------- | ------- | ---------- | ------ | ----------------------------- |
| one common word           | 32,780  | 53.6       | 35.5   | 3.1                           |
| three common words, `or`  | 62,226  | 94.6       | 59.8   | 3.7                           |
| one word without another  | 23,730  | 37.8       | 30.7   | 3.3                           |
| two words                 | 7,204   | 21.1       | 13.5   | 3.3                           |
| a phrase                  | 4,701   | 24.3       | 17.9   | 3.6                           |
| a dotted word             | 2,153   | 9.3        | 7.7    | 8.1                           |
| a rare word               | 926     | 4.9        | 4.2    | 5.4                           |
| two rare words            | 119     | 5.4        | 3.6    | 3.8                           |
| a word nobody uses        | 0       | 2.9        | 2.6    | 2.3                           |
| twelve common words, `or` | 79,235  | 348.3      | 185.6  | 3.2                           |

| Posts, 1,000,000 (ms), one run | Matches | Best match | Newest  | Newest without `MATERIALIZED` |
| ------------------------------ | ------- | ---------- | ------- | ----------------------------- |
| one common word                | 329,835 | 867.4      | 766.4   | 3.4                           |
| three common words, `or`       | 624,151 | 1,414.3    | 1,027.6 | 3.8                           |
| one word without another       | 239,418 | 929.4      | 858.2   | 3.3                           |
| two words                      | 70,200  | 618.1      | 510.0   | 3.0                           |
| a phrase                       | 45,755  | 630.4      | 556.4   | 3.2                           |
| a dotted word                  | 21,267  | 329.7      | 319.0   | 3.4                           |
| a rare word                    | 9,386   | 18.9       | 19.3    | 4.6                           |
| two rare words                 | 1,092   | 8.8        | 6.2     | 6.2                           |
| a word nobody uses             | 0       | 2.5        | 2.4     | 4,407.3                       |
| twelve common words, `or`      | 794,236 | 3,489.4    | 1,639.9 | 3.0                           |

**Where it stops being fast:** between these two sizes. At 1,000,000 posts, words with about 20,000 matches
or more take 0.3 to 1.4 s (twelve words 3.5 s); rare words stay under 20 ms. ADR 0028 names the next step.

| People, 10,000 (ms)                  | Default page cost, one run | With 1.1 |
| ------------------------------------ | -------------------------- | -------- |
| a first name (`priya`)               | 15.2                       | 12.6     |
| first and last name                  | 13.6                       | 12.5     |
| a typo that needs `<<%` (`sharthak`) | 11.1                       | 10.9     |
| a typo that `<%` finds (`venkatsh`)  | 14.0                       | 11.1     |
| the most popular skill               | 22.9                       | 20.7     |
| three popular skills                 | 20.2                       | 18.6     |
| `nodejs`                             | 11.0                       | 12.6     |
| a name and a skill                   | 14.6                       | 14.3     |
| nobody                               | 8.2                        | 6.3      |
| six single letters                   | 234.1                      | 7.1      |

| Other                                                                                                 | Value                                |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Migration 0009's `SET EXPRESSION` on 100,000 posts, one run                                           | 21,963 ms, then 378 ms for `ANALYZE` |
| Size of `posts_search_vector_idx`                                                                     | 43 MB; 125 MB at 1,000,000 posts     |
| `GET /search/posts`, common word, built API, 100,000 posts (`curl`, six requests without the slowest) | 53.8 ms best match, 46.2 ms newest   |
| `GET /search/posts`, rare word, the same way                                                          | 11.9 ms                              |
| `GET /search/people`, most popular skill and a first name, the same way                               | 25.5 ms and 17.0 ms                  |
| A page of 20 posts, uncompressed, three searches                                                      | 13,257 to 24,927 bytes               |
| A page of 20 people, uncompressed, two searches                                                       | 3,021 and 3,260 bytes                |
| `db:seed:large --realistic --posts 1000000` without likes and comments, one run                       | 271.8 s in total; posts step 208.6 s |

The index on 100,000 posts is bigger than its content needs. Every like and comment changes a counter in the
post's row, so Postgres writes a new copy of the row. After the bulk insert the old page has no room for it:
the copy goes to another page, and all its words are entered in the index again. Built fresh, the index has
12 MB (the reviewer's run of the same seed, PostgreSQL 16). The 1,000,000 posts had no likes or comments.

## Triggers

Migration `0002_counters_and_rules.sql`:

- **Counters** (`posts.like_count`, `posts.comment_count`, `users.post_count`,
  `users.follower_count`, `users.following_count`): statement-level triggers with transition
  tables. Why: ADR 0010.
- **One level of replies:** a `BEFORE INSERT` trigger on `comments` raising error 23514 with the
  constraint name `comments_one_reply_level`.

Migration `0008`: row triggers that list the image a post or profile lets go of ([Images](#images-phase-10)).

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

| Command                              | What you get                                                                                                                                                                                                                                                                                             |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm db:seed`                       | 8 fictional developers with profiles, skills, posts, likes, comments and follows; `aarav-mehta` has a linked GitHub account with 8 repositories. Password for every account: `seed-password-for-local-dev`                                                                                               |
| `pnpm db:seed:large`                 | 10,000 users, 100,000 posts, ~480,000 follows, ~300,000 likes, 100,000 comments plus one busy post (5,000 top-level comments, 2,000 replies to one of them; `--busy-comments`, `--busy-replies`); every 10th user has a linked GitHub account with 30 repositories (1,000 accounts, 30,000 repositories) |
| `pnpm db:seed:large --posts 1000000` | ten times the posts. The feed benchmark adds `--likes-per-post 0 --comments-per-post 0 --busy-comments 0 --busy-replies 0` ([Feed](#feed-phase-9))                                                                                                                                                       |
| `pnpm db:seed:large --realistic`     | the same amounts, with real-looking names, 99 skills (1–10 per person, popular ones more often) and posts of 10–100 consecutive words from this repository's docs, for `pnpm bench:search`. The 1,000,000-post measurement adds the same four zeros. `pnpm bench:feed` needs the default data            |

All of them replace all data and refuse to run against anything but a database on this machine. The seeded
GitHub logins contain two hyphens in a row (`devconnect--seed-aarav`, `devconnect--load-<n>`),
which GitHub doesn't allow, so no seeded link can lead to a real person's account.
`db:seed:large` prints each step's duration and the final table sizes.

The dev seed's 17 posts include code blocks (` ```ts `, ` ```sql `), inline code, one
edited post (`aarav-mehta`) and one long post of 2,939 code points (`diego`); `dev.ts` checks every
seeded post with `postContentSchema`, so a seed can't store what the API would refuse.
Phase 7 adds comment threads: one with a code block (`aarav-mehta`'s first post) and one with 4
replies (`priya-nair`'s first post); `dev-data.test.ts` checks every seeded post and comment against
the shared schemas and that every reference points at a seeded row.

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

**Both warm (2026-12-24).** The same page of 1,000,000 posts without likes and comments, PostgreSQL
18.7: one run to warm the cache, then the median of 5 with `EXPLAIN (ANALYZE, BUFFERS)`. Both queries
select `id, created_at`, use an Index Only Scan on `posts_created_idx` and return the same 21 rows; the
cursor is the row just before the page.

| Query                                           | Pages read (all from cache) | Execution time, median of 5 |
| ----------------------------------------------- | --------------------------- | --------------------------- |
| `LIMIT 21 OFFSET 40000`                         | 271                         | 2.944 ms                    |
| Keyset: `WHERE (created_at, id) < (…) LIMIT 21` | 4                           | 0.029 ms                    |

OFFSET is still quick here, but it reads 40,021 index entries to return 21, and that number grows with
every page further down. The keyset reads 21 at any depth. The table was vacuumed just before. Without
that, after `pnpm bench:feed` had deleted its own posts, the medians were 3.628 ms (2,877 pages) and
0.033 ms (6 pages): the index-only scan had to visit the table for 2,606 rows.

### Other

| Metric                                                                                           | Value                                                                                                                                    |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Integration test suite (49 tests, Phase 2)                                                       | 10.9 s, 11.1 s (two runs)                                                                                                                |
| Integration test suite (83 tests, Phase 3)                                                       | 23.6 s with the dev server stopped; 36.8 s with the dev server and a browser running                                                     |
| CI pipeline, Phase 2 (PR #1, GitHub Actions)                                                     | 54 s                                                                                                                                     |
| CI pipeline, Phase 3 (PR #2, GitHub Actions)                                                     | about 1 min (as GitHub displays it, rounded)                                                                                             |
| Revoked-session check (lesson 4), one run                                                        | 2 pages, 0.14 ms with the partial index; 4,513 pages, 20.9 ms without it (Seq Scan)                                                      |
| Integration test suite (137 tests, Phase 4)                                                      | 36.6 s (one run, 2026-12-18, no servers running)                                                                                         |
| `db:seed:large` GitHub step (1,000 accounts, 30,000 repositories), one run                       | 1.2 s (2026-12-18); whole seed 111.4 s that run                                                                                          |
| `db:seed:large --posts 1000000` without likes and comments, one run (2026-12-24)                 | 105.0 s in total; posts step 60.5 s                                                                                                      |
| Size of `posts` at 1,000,000 posts, without likes and comments (2026-12-24)                      | 247 MB data, 203 MB indexes                                                                                                              |
| `db:seed:large`, one run (2026-12-21)                                                            | 105.8 s in total; posts step 6.9 s                                                                                                       |
| API time per request, dev seed, `pnpm dev:api` (2026-12-21)                                      | median of runs 2–6 (first run): `POST /posts` 10 ms (20), `GET /posts` 3 ms (5), `GET /posts/:id` 2 ms (3), `DELETE /posts/:id` 5 ms (8) |
| `GET /posts?limit=20` response size, dev seed (17 posts, uncompressed)                           | 8,964 bytes                                                                                                                              |
| `pnpm bench:feed` run time (2026-12-24)                                                          | 6.3 s and 5.6 s at 100,000 posts (with and without likes and comments); 127.2 s at 1,000,000                                             |
| `GET /posts` worst case, computed (3,000 four-byte code points per post)                         | 249,132 bytes for 20 posts; 622,632 bytes for 50 (uncompressed)                                                                          |
| `db:seed:large` with the busy post, one run (2026-12-23)                                         | 1 min 51.1 s for the whole command (`time`, including pnpm and tsx startup)                                                              |
| `GET /posts/:id/comments` response size, dev seed (2 comments, uncompressed)                     | 742 bytes                                                                                                                                |
| `GET /posts/:id/comments` worst case, computed (1,000 four-byte code points, 50-character names) | 89,832 bytes for 20 comments; 224,382 bytes for 50 (uncompressed)                                                                        |
