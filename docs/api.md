# API reference

Base URL: `/api/v1`. Locally the API listens on <http://localhost:4000>; the web app forwards
`http://localhost:3000/api/*` to it, so browsers use the web app's address.

## Conventions

**Response envelope.** Every response body has one of two shapes (schemas in
`packages/shared/src/api.ts`):

```jsonc
// success
{ "success": true, "data": { ... } }

// failure
{
  "success": false,
  "message": "Human-readable explanation",
  "error": { "code": "MACHINE_READABLE_CODE", "details": [ ... ], "requestId": "…" }
}
```

`requestId` matches the `X-Request-Id` response header and the server log line of that request.

**Error codes** (`packages/shared/src/errors.ts`):

| Code                            | Status | Meaning                                                                                                                         |
| ------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `VALIDATION_ERROR`              | 400    | The body failed validation; `details` is `[{ path, message }]` per field                                                        |
| `UNAUTHENTICATED`               | 401    | No valid credentials (missing token, invalid token, ended session)                                                              |
| `TOKEN_EXPIRED`                 | 401    | The access token expired: refresh it and retry                                                                                  |
| `INVALID_CREDENTIALS`           | 401    | Wrong email or password (deliberately not saying which), or a wrong current password                                            |
| `FORBIDDEN`                     | 403    | Not allowed, e.g. a cookie request from another origin                                                                          |
| `NOT_FOUND`                     | 404    | No such route or resource                                                                                                       |
| `EMAIL_TAKEN`, `USERNAME_TAKEN` | 409    | Already registered; `details` names the field                                                                                   |
| `SYNC_IN_PROGRESS`              | 409    | A GitHub refresh for this user is already running                                                                               |
| `EDIT_CONFLICT`                 | 409    | The post changed since the version being edited: reload it, then save                                                           |
| `PAYLOAD_TOO_LARGE`             | 413    | Body over 100 kB, or an image over 4 MB                                                                                         |
| `UNSUPPORTED_MEDIA_TYPE`        | 415    | A body encoding (`Content-Encoding`) or charset the API doesn't accept (`lib/errors.ts`), or an upload that isn't an image      |
| `RATE_LIMITED`                  | 429    | Too many attempts; see the `Retry-After` header (seconds)                                                                       |
| `INTERNAL_ERROR`                | 500    | A bug; the response never includes internals                                                                                    |
| `UPSTREAM_ERROR`                | 502    | GitHub failed or couldn't be reached (never GitHub's own error text)                                                            |
| `SERVICE_UNAVAILABLE`           | 503    | The database or Redis is unreachable, GitHub or Cloudinary is unavailable to us, or too many uploads or password checks at once |

**Authentication.** Protected endpoints need `Authorization: Bearer <accessToken>`. A 401 carries a
`WWW-Authenticate: Bearer …` header (RFC 6750). The refresh token travels only in the `dc_rt`
cookie. How it all fits together: [auth.md](auth.md).

**CSRF rule.** Endpoints that set or read the `dc_rt` cookie (register, login, refresh, logout)
require an `Origin` header equal to the web app's origin (`WEB_ORIGIN`). Browsers send it
automatically; with curl, add `-H "Origin: http://localhost:3000"`.

**What any endpoint can answer** (Phase 12). Before a request reaches its endpoint, the API can refuse it with

- `403 FORBIDDEN` "The DevConnect API only answers through the DevConnect website.": in production, for calls
  that go to Render directly ([ADR 0032](adr/0032-prove-requests-come-through-vercel.md));
- `429 RATE_LIMITED` with `Retry-After`: more than 300 requests at once, then 20 a second, from one address
  ([ADR 0031](adr/0031-token-buckets.md)).

These two carry no `requestId`: they are refused before one is made. Everything that checks or stores a password
can answer `503 SERVICE_UNAVAILABLE` with `Retry-After: 5` when 50 others are waiting. All limits in one table:
[security.md](security.md#limits).

**Caching.** Every response is `Cache-Control: no-store` unless an endpoint says otherwise.

## Health

### `GET /health` (liveness)

`200 { status: "ok", uptimeSeconds, timestamp, via? }`. Touches no database: "the process is up". Always answered,
without an `X-Request-Id`. `via` is there when a proxy secret is configured: `edge` (through the website), `web`
(from our own server code) or `direct`.

### `GET /health/ready` (readiness)

| Situation             | Status | Body                                                                                                                                         |
| --------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Database and Redis up | 200    | `{ status: "ready", checks: { database: { status: "up", latencyMs }, redis: { status: "up", latencyMs } } }`                                 |
| Redis down            | 200    | `status: "degraded"`, `checks.redis: { status: "down" }` (the API works; it counts rate limits in its own memory, and GitHub linking is off) |
| Database down         | 503    | `SERVICE_UNAVAILABLE`, `details: { database: "down", redis: "up" \| "down" }`                                                                |

## Auth

All under `/api/v1/auth`. The session responses share one shape (`authSessionSchema`):

```json
{
  "success": true,
  "data": {
    "user": {
      "id": "01a20c33-66e7-74d7-a3ee-78d0d4d25f6a",
      "username": "ada",
      "name": "Ada Lovelace",
      "email": "ada@example.com",
      "avatarUrl": null
    },
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6ImF0K2p3dCJ9…",
    "expiresIn": 900
  }
}
```

…plus two cookies: `dc_rt` (the refresh token; HttpOnly, Secure, SameSite=Strict,
Path=/api/v1/auth) and `dc_has_session=1` (readable by JavaScript, no secret, Path=/).

### `POST /auth/register`

Credential: none (Origin required). Rate limit: 30 per hour per IP.

```json
{
  "name": "Ada Lovelace",
  "username": "ada",
  "email": "ada@example.com",
  "password": "analytical engine notes 1843"
}
```

| Field      | Rules (shared Zod schema)                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `name`     | trimmed; 1–50 characters; no line breaks or control characters                                                                       |
| `username` | trimmed and lower-cased; 3–30 characters of `a-z`, `0-9` and single hyphens, not at either end; not reserved (`admin`, `support`, …) |
| `email`    | trimmed and lower-cased; valid address; at most 254 characters                                                                       |
| `password` | 15–128 characters (code points); not too easy to guess, nor built from the other fields, nor known from a data breach                |

| Response                             | When                                                  |
| ------------------------------------ | ----------------------------------------------------- |
| `201` session + cookies              | account, profile and first session created            |
| `400 VALIDATION_ERROR`               | `details`: one `{ path, message }` per invalid field  |
| `403 FORBIDDEN`                      | missing or foreign `Origin`                           |
| `409 EMAIL_TAKEN` / `USERNAME_TAKEN` | `details: [{ path: "email" \| "username", message }]` |
| `429 RATE_LIMITED`                   | too many sign-ups from this IP                        |

### `POST /auth/login`

Credential: none (Origin required). Rate limits: 10 per 15 minutes per account, 50 per IP.

```json
{ "email": "ada@example.com", "password": "analytical engine notes 1843" }
```

| Response                  | When                                                           |
| ------------------------- | -------------------------------------------------------------- |
| `200` session + cookies   | correct email and password                                     |
| `400 VALIDATION_ERROR`    | missing or malformed fields                                    |
| `401 INVALID_CREDENTIALS` | wrong password **or** unknown email: same message, same timing |
| `403 FORBIDDEN`           | missing or foreign `Origin`                                    |
| `429 RATE_LIMITED`        | over a limit; `Retry-After` says when to retry                 |

### `POST /auth/refresh`

Credential: the `dc_rt` cookie (Origin required). Body: none.

| Response                                | When                                                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `200` session + new cookies             | the token was valid: it is now used up and replaced (rotation)                                                                |
| `200` session + new cookies             | the token was rotated less than 10 s ago (two tabs, a retry): a sibling token is issued                                       |
| `200` session + new cookies             | the token was rotated earlier, but nothing issued since was ever used: that answer was lost, and the session goes on          |
| `401 UNAUTHENTICATED` + cookies deleted | no cookie, unknown or expired token, ended session, or **reuse** of an old token (which also ends the session it belonged to) |
| `403 FORBIDDEN`                         | missing or foreign `Origin`                                                                                                   |

### `POST /auth/logout`

Credential: the `dc_rt` cookie (Origin required). Ends this session (every token of its family) and
deletes the cookies. Always `204`, also without a cookie (logging out twice is fine).

### `POST /auth/logout-all`

Credential: access token. Ends every session of the user on every device; deletes this browser's
cookies. `204`, or `401` without a valid access token. Access tokens already issued stay valid until
they expire (at most 15 minutes).

### `PUT /auth/password`

Credential: access token **and** the current password (Origin required). Rate limit: 10 per user per 15 minutes,
together with `POST /auth/delete-account`.

```json
{
  "currentPassword": "analytical engine notes 1843",
  "newPassword": "difference engine drawings 1822"
}
```

| Response                                | When                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `200` session + new cookies             | changed; every other session has ended                                                                             |
| `400 VALIDATION_ERROR`                  | `details` names the field; for `newPassword` also: too easy to guess, the current one, or known from a data breach |
| `401 INVALID_CREDENTIALS`               | `details: [{ path: "currentPassword", message }]`                                                                  |
| `401 UNAUTHENTICATED` / `TOKEN_EXPIRED` | no valid access token                                                                                              |
| `403 FORBIDDEN`                         | missing or foreign `Origin`                                                                                        |
| `429 RATE_LIMITED`                      | over the limit                                                                                                     |

### `POST /auth/delete-account`

Credential: access token **and** the password (Origin required). Body `{ "password": "…" }`. Shares the limit
above. Deletes the account and everything that belongs to it, at once and for good
([security.md](security.md#deleting-an-account)).

| Response                  | When                                       |
| ------------------------- | ------------------------------------------ |
| `204` + cookies deleted   | the account is gone                        |
| `400 VALIDATION_ERROR`    | no password                                |
| `401 INVALID_CREDENTIALS` | `details: [{ path: "password", message }]` |
| `401`, `403`, `429`       | as for `PUT /auth/password`                |

### `GET /auth/me`

Credential: access token. `200 { user }` (same user shape as above), or `401`. Rate limit: 200 per user per 15
minutes (only the web app's Server Actions call it).

## Users

The public profile shape (`publicProfileSchema` in `packages/shared/src/profile.ts`), returned by
all three endpoints:

```json
{
  "username": "ada",
  "name": "Ada Lovelace",
  "avatarUrl": null,
  "joinedAt": "2026-12-18",
  "headline": "Backend engineer · Postgres and Node.js",
  "bio": "Plain text.\nLine breaks are kept.",
  "location": "London",
  "portfolioUrl": "https://ada.dev/",
  "socialLinks": { "github": "https://github.com/ada" },
  "experience": [
    {
      "title": "Engineer",
      "company": "Analytical Engines",
      "startDate": "2024-03",
      "endDate": null
    }
  ],
  "education": [
    {
      "school": "University of London",
      "degree": "BSc Mathematics",
      "startYear": 2019,
      "endYear": 2022
    }
  ],
  "skills": [{ "name": "PostgreSQL", "slug": "postgresql" }],
  "github": {
    "login": "ada-gh",
    "profileUrl": "https://github.com/ada-gh",
    "lastSyncedAt": "2026-12-18T09:30:00.123Z",
    "repositories": [
      {
        "name": "engine",
        "description": "An analytical engine in Rust.",
        "htmlUrl": "https://github.com/ada-gh/engine",
        "language": "Rust",
        "stars": 41,
        "forks": 6,
        "pushedOn": "2026-12-15"
      }
    ]
  },
  "followerCount": 3,
  "followingCount": 2,
  "postCount": 5
}
```

- `followerCount`, `followingCount`, `postCount` (Phase 8): kept exact by triggers, always sent.
  The shared schema has them optional, so a web app released before the API hides them.
- No user id, no email: the username is the public key. `joinedAt` is the sign-up date in UTC.
- `avatarUrl` (Phase 10, here and wherever a person appears): their own photo, else their linked GitHub
  account's, else `null` ([ADR 0027](adr/0027-which-photo-is-shown.md)). Sizes: see [Images](#images).
- Empty fields are `null` (text) or `{}` / `[]` (links, lists); a missing `profiles` row reads as an
  empty profile, not an error.
- `experience` comes back current roles first, then newest start, then newest end; `education`
  ongoing first, then newest start. `skills` in the owner's order.
- `github` (Phase 5) is the account the owner proved with GitHub OAuth, or `null`. It is different
  from `socialLinks.github`, which is a link the owner typed and nobody checked. At most 6
  `repositories`, chosen and ordered by the API: featured first, then repositories that are neither
  forks nor archived, by stars, then by last push, then by GitHub's id. Forks and archived ones
  appear only when featured. `pushedOn` is a UTC day (or `null`); `lastSyncedAt` is when the
  snapshot was last confirmed (or `null`). No ids and no fork or featured flags are public.
- Adding a field later is backward compatible; removing or renaming one is not. (The shared schema
  defaults `github` to `null`, so a web app released before the API still reads the old shape.)

The `/users/me/…` and `/skills` routes take Bearer tokens, never cookies, so they need no `Origin`
check: a cross-site page can't make a browser attach a Bearer token.

### `GET /users/:username`

Credential: none. The name is lower-cased first (`/users/ADA` = `/users/ada`). `200` the profile;
`404 NOT_FOUND` ("No developer with this username.") for an unknown name and, without a database
query, for anything that can't be a username (wrong length or characters). Stays `no-store`: the web
app caches it itself, with on-demand invalidation ([ADR 0014](adr/0014-public-profile-rendering-and-caching.md)).

### `GET /users/me/profile`

Credential: access token. `200` the caller's profile, in the same shape plus `hasOwnAvatar`: whether
`avatarUrl` is a photo they uploaded and can remove. `401 UNAUTHENTICATED` if the
token is valid but the account no longer exists.

### `PATCH /users/me/profile`

Credential: access token. Only the fields sent change; the response is the whole updated profile, as
`GET /users/me/profile` answers it.
Concurrent saves by the same user are serialised (a row lock); the last one wins.

```json
{
  "headline": "Backend engineer",
  "bio": null,
  "socialLinks": { "github": "https://github.com/ada" }
}
```

| Field          | Rules (shared Zod schema)                                                                                                                                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | as at registration (1–50); can't be null                                                                                                                                                                                                        |
| `headline`     | ≤ 120 characters, one line; `null` or `""` clears it                                                                                                                                                                                            |
| `location`     | ≤ 100 characters, one line; `null` or `""` clears it                                                                                                                                                                                            |
| `bio`          | ≤ 2000 characters; line breaks kept (`\r\n` becomes `\n`); `null` or `""` clears it                                                                                                                                                             |
| `portfolioUrl` | http or https, with a host, no `user:pass@`, ≤ 2048; stored normalised (`HTTPS://X.com` → `https://x.com/`); `null` or `""` clears it                                                                                                           |
| `socialLinks`  | replaces all links. Keys `github` (github.com or www.github.com), `linkedin` (linkedin.com and subdomains), `x` (x.com, twitter.com and subdomains), `website` (any host); https only; an empty value drops the key                             |
| `experience`   | replaces the list; ≤ 20 entries of `title` and `company` (1–100), optional `description` (≤ 500, multi-line), `startDate` and `endDate` as `YYYY-MM` (≥ 1950, not after the current month; `endDate` null = current role, not before the start) |
| `education`    | replaces the list; ≤ 20 entries of `school` and `degree` (1–100), `startYear` (1950 to this year), `endYear` (null, or from `startYear` to this year + 10)                                                                                      |

Every text field is trimmed, counted in characters (code points, so an emoji is one), and refused if
it contains control characters or isn't well-formed Unicode (a lone surrogate). "The current month"
is the month in UTC+14, the earliest time zone, so nobody's current month is refused near a month
boundary.

| Response                | When                                                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `200` profile           | saved                                                                                                                                  |
| `400 VALIDATION_ERROR`  | a rule above; `details` paths are dotted (`experience.2.endDate`, `socialLinks.github`); also an unknown key, or a body with no fields |
| `401 UNAUTHENTICATED`   | no valid token, or the account no longer exists                                                                                        |
| `413 PAYLOAD_TOO_LARGE` | body over 100 kB (the largest valid profile is 94,337 bytes of JSON, so it can't happen to a valid one)                                |

## Skills

### `PUT /users/me/skills`

Credential: access token. The complete, ordered list replaces the stored one; `[]` clears it.

```json
{ "skills": ["TypeScript", "PostgreSQL", "C#"] }
```

- At most 20 names; each 1–40 characters after trimming and collapsing spaces.
- Each name gets a slug ([ADR 0016](adr/0016-skills-vocabulary-and-slugs.md)): `Node.js` → `node-js`,
  `C++` → `c-plus-plus`, `C#` → `c-sharp`, `.NET` → `dot-net`. Two names with the same slug are
  duplicates (`400` at `skills.<i>`, saying which entry it repeats). A name with no Latin letter or
  digit (`日本語`) is refused; so is one whose slug would pass 40 characters.
- A name whose slug already exists reuses the stored skill and its display name: send `node.JS`, get
  back `Node.js`. New names are added to the shared vocabulary.

`200 { "skills": [{ "name", "slug" }] }` in the saved order, with stored display names. `400`, `401`
as above. One transaction: on any failure nothing changes, the vocabulary included.

### `GET /skills?query=…`

Credential: none. Autocomplete over the vocabulary: `query` is trimmed, 1–40 characters (`400`
otherwise). Matches names containing the query, case-insensitively (`%` and `_` match themselves);
exact match first, then names starting with it, then by similarity, then alphabetically; at most 10.
`200 { "skills": [{ "name", "slug" }] }`.

## GitHub

How linking works, and why no GitHub token is ever stored: [auth.md](auth.md#github-account-linking),
[ADR 0017](adr/0017-github-account-linking.md). How the snapshot is refreshed:
[ADR 0018](adr/0018-github-repo-snapshot-refresh.md).

The editor's status shape (`githubStatusSchema` in `packages/shared/src/github.ts`), returned by
`GET`, `PUT …/featured` and `POST …/sync`:

```json
{
  "linkingAvailable": true,
  "account": {
    "login": "ada-gh",
    "profileUrl": "https://github.com/ada-gh",
    "syncStatus": "ok",
    "lastSyncedAt": "2026-12-18T09:30:00.123Z",
    "lastSyncError": null,
    "repositories": [
      {
        "id": 1296269,
        "name": "engine",
        "description": null,
        "htmlUrl": "https://github.com/ada-gh/engine",
        "language": "Rust",
        "stars": 41,
        "forks": 6,
        "isFork": false,
        "isArchived": false,
        "isFeatured": true,
        "pushedOn": "2026-12-15"
      }
    ]
  }
}
```

- `linkingAvailable` is `false` when the server has no OAuth App configured (locally, when
  `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are empty). The endpoints that only read or write
  the database still work then; the two that call GitHub answer `503`.
- `account` is `null` when nothing is linked. `repositories` is the whole snapshot (at most 100,
  the most recently pushed), ordered by last push, newest first. `id` is GitHub's repository id.
- `syncStatus` is `pending`, `ok` or `error`; `lastSyncError` is one of our own sentences, never
  GitHub's text.

### `POST /github/link`

Credential: access token, and the `Origin` check (it sets a cookie). Rate limit: 10 per user per 15
minutes. `200 { "authorizeUrl": "https://github.com/login/oauth/authorize?…" }`: the address of
GitHub's approval page, with `client_id`, `redirect_uri`, `state` and a PKCE `code_challenge`
(S256), and no `scope`. It also sets the `dc_gh_link` cookie (HttpOnly, Secure, SameSite=Lax, Path
`/api/v1/github/callback`, 10 minutes), which ties the attempt to this browser. The web app then
sends the browser to `authorizeUrl`.

| Response                  | When                                                      |
| ------------------------- | --------------------------------------------------------- |
| `401`, `403`              | no valid token; `Origin` missing or not the web app's     |
| `429 RATE_LIMITED`        | over the limit; `Retry-After`                             |
| `503 SERVICE_UNAVAILABLE` | no OAuth App configured, or Redis can't store the attempt |

### `GET /github/callback`

Credential: the `dc_gh_link` cookie (no token: GitHub's redirect brings the browser here). Not
called by code: it is the OAuth App's Redirect URI. It always answers `303` to
`<WEB_ORIGIN>/settings/profile?github=<outcome>` and clears the cookie:

| `outcome`   | Meaning                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------ |
| `linked`    | linked (or the same account re-linked); the first snapshot sync ran, successful or not     |
| `cancelled` | the person declined on GitHub                                                              |
| `expired`   | unknown, used or expired `state`, or the cookie is missing or belongs to another attempt   |
| `taken`     | that GitHub account is already linked to another DevConnect user                           |
| `error`     | GitHub failed (token exchange, `GET /user`), Redis was down, or no OAuth App is configured |

Linking another GitHub account replaces the previous one and its snapshot. The request is logged
without its query string, so the code and state never reach a log.

### `GET /users/me/github`

Credential: access token. `200` the status above.

### `POST /users/me/github/sync`

Credential: access token. Rate limit: 10 per user per hour. Refreshes the snapshot from GitHub now
(with the stored ETag, so an unchanged list costs GitHub a `304`), then answers `200` with the
status.

| Response                  | When                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------ |
| `200` status              | refreshed, or unchanged; also when the GitHub account no longer exists (`syncStatus: "error"` says so) |
| `404 NOT_FOUND`           | no GitHub account linked                                                                               |
| `409 SYNC_IN_PROGRESS`    | another refresh for this user is running                                                               |
| `429 RATE_LIMITED`        | over the limit; `Retry-After`                                                                          |
| `502 UPSTREAM_ERROR`      | GitHub failed or timed out; the snapshot is unchanged and `lastSyncError` records it                   |
| `503 SERVICE_UNAVAILABLE` | GitHub rate-limited us (`Retry-After`), Redis is down, or no OAuth App is configured                   |

### `PUT /users/me/github/featured`

Credential: access token. The complete set of featured repositories replaces the stored one; `[]`
clears it.

```json
{ "repoIds": [1296269, 1300192] }
```

At most 6 ids (`MAX_FEATURED_REPOS`), no duplicates, each a positive integer, each one of the
caller's own snapshot (`id` in the status). `200` the status. `400 VALIDATION_ERROR` for a broken
rule; for an id that isn't in the caller's snapshot, `details` is `[{ "path": "repoIds", "message":
"One or more repositories aren't in your GitHub list. Refresh and try again." }]` and nothing
changes. `404 NOT_FOUND` when no account is linked. A refresh keeps the featured choice.

### `DELETE /users/me/github`

Credential: access token. Unlinks: the account and its snapshot are deleted, and the public profile
loses its GitHub section. `204`, also when nothing was linked. Nothing needs revoking at GitHub: the
grant was already deleted when the account was linked.

## Posts

Posts are plain text with code: a line ` ```ts ` (a language tag is optional) opens a code
block, a line ` ``` ` closes it, and a pair of backticks on one line makes inline code. The
API stores the text as written; the web app renders it ([ADR 0019](adr/0019-post-content-format-and-rendering.md)).

The post shape (`postSchema` in `packages/shared/src/posts.ts`), returned by every endpoint below:

````json
{
  "id": "01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10",
  "author": { "username": "aarav-mehta", "name": "Aarav Mehta", "avatarUrl": null },
  "content": "Fixed it:\n```ts\nconst x = 1;\n```",
  "image": {
    "url": "https://res.cloudinary.com/<cloud>/image/upload/v1/prod/posts/<id>.jpg",
    "width": 1600,
    "height": 900,
    "alt": "A terminal with green tests"
  },
  "createdAt": "2026-12-19T09:30:00.123Z",
  "editedAt": null,
  "likeCount": 0,
  "commentCount": 0
}
````

- `id` is a lower-case UUID. Any other spelling (upper case, braces, no hyphens) answers `404`
  without a query.
- Times are UTC with milliseconds. `editedAt` is `null` until the first edit that changes the text
  or the image; it is also the post's version for editing (below).
- **Content rules** (`postContentSchema`): 1–3,000 code points after trimming (an emoji counts as
  one); `\r\n` and `\r` are stored as `\n`; control characters other than tab and newline are
  refused, and so are the invisible text-direction controls U+202A–U+202E and U+2066–U+2069
  ("Remove invisible text-direction characters."). The database refuses the same characters
  (migration 0006).
- `image` is `null` for a post without one; `width` and `height` are the stored picture's, `alt` is the
  author's description or `null`. The delivered sizes are under [Images](#images).
- **Description rules** (`imageAltSchema`): one line of at most 500 code points after trimming, the same
  refused characters as the text; `""` becomes `null`.
- Deleting a post deletes its likes and comments, and its image.

### `GET /posts`

Credential: none. The latest posts from everyone, newest first, one page (see Pagination below).

```json
{ "success": true, "data": [/* up to `limit` posts */], "meta": { "nextCursor": "MjAyNi0xMi0x…" } }
```

### `GET /users/:username/posts`

Credential: none. One developer's posts, newest first, paged the same way. The username is
matched case-insensitively. An unknown username answers `404`; a developer with no posts gets
`data: []`.

**Pagination** (these lists and `GET /feed`). Pages are cut with a keyset, not an offset, so a deep page costs the
same as the first and a new post never shifts a page you are reading.

| Query parameter | Rules                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `limit`         | 1–50, default 20; digits only (`limit=abc`, `0`, `51` or a repeated `limit` answer `400 VALIDATION_ERROR`)                 |
| `cursor`        | Opaque: pass back `meta.nextCursor` from the previous page unchanged. A cursor that wasn't issued by the API answers `400` |

`meta.nextCursor` is `null` on the last page. Ties between posts created in the same millisecond
are broken by id, so no post is skipped or repeated.

### `GET /feed`

Credential: access token. The posts of the people you follow, newest first, paged like the lists
above (Phase 9, [ADR 0024](adr/0024-feed.md)). Your own posts are not in it.

```json
{
  "success": true,
  "data": [
    {
      "id": "01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10",
      "author": { "username": "priya-nair", "name": "Priya Nair", "avatarUrl": null },
      "content": "Switched our feed to keyset pagination.",
      "image": null,
      "createdAt": "2026-12-24T09:30:00.123Z",
      "editedAt": null,
      "likeCount": 3,
      "commentCount": 1
    }
  ],
  "meta": { "nextCursor": "MjAyNi0xMi0yNFQw…" }
}
```

- `[]` with `nextCursor: null` when you follow nobody, or only people who haven't posted.
- `400 VALIDATION_ERROR` for a bad `limit` or `cursor`; `401 UNAUTHENTICATED` without a token,
  `401 TOKEN_EXPIRED` with an expired one.
- A follow or an unfollow changes the next answer. A page already loaded isn't updated.
- If your account was deleted, a token that is still valid (up to 15 minutes) gets `[]`: the follows
  went with the account.

### `GET /posts/:id`

Credential: none. `200 { data: Post }`, or `404`.

### `POST /posts`

Credential: access token. Rate limit: 10 per user per 15 minutes. Body
`{ "content": "…", "image": { "uploadId": "…", "alt": "…" } }`; leave out `image` for a post without one,
and `alt` for no description. `uploadId` is the `id` that `POST /images` answered. No other field. `201` with `Location: /api/v1/posts/<id>` and the post.

| Answer                 | When                                                                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `400 VALIDATION_ERROR` | the content or description breaks a rule above; `details` is `[{ path: "content", message }]`                                                |
| `400 VALIDATION_ERROR` | `image.uploadId`: the upload is unknown, someone else's, already used or expired ("This image is no longer available. Please add it again.") |
| `401 UNAUTHENTICATED`  | no token, or the account was deleted while the token was still valid                                                                         |
| `429 RATE_LIMITED`     | the 11th post within the window (`Retry-After`)                                                                                              |

### `PATCH /posts/:id`

Credential: access token, author only. Rate limit: 30 per user per 15 minutes. Body
`{ "content": "…", "expectedEditedAt": "2026-12-19T09:31:00.123Z" | null }`: the `editedAt` of the
version being edited. The save happens only if the post is still at that version
([ADR 0020](adr/0020-post-editing-with-a-version-precondition.md)).

`image` says what happens to the image:

| `image`                  | Effect                                                |
| ------------------------ | ----------------------------------------------------- |
| absent                   | it stays as it is                                     |
| `null`                   | it is removed                                         |
| `{ "uploadId", "alt"? }` | a new image; the old one and its description are gone |
| `{ "alt" }`              | a new description of the same image; `null` clears it |

The text and the image are one version: `expectedEditedAt` protects both.

```jsonc
// someone saved a newer edit in another tab
// → 409
{
  "success": false,
  "message": "This post was changed somewhere else. Reload it before saving.",
  "error": { "code": "EDIT_CONFLICT", "requestId": "…" },
}
```

| Answer               | When                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `200 { data: Post }` | saved. `editedAt` is set to the save time (and always grows); a save that changes nothing keeps it                                           |
| `400`                | the body breaks a rule (`expectedEditedAt` must be an ISO time with milliseconds, or null), or `image.alt` describes a post without an image |
| `404 NOT_FOUND`      | no such post, or it is someone else's (the answer doesn't say which)                                                                         |
| `409 EDIT_CONFLICT`  | the post changed since that version: fetch it again (`GET /posts/:id`) before saving                                                         |
| `400`                | `image.uploadId` can't be used, as above. Checked last, so a repeated save hears `409` and not that its own image is gone                    |
| `429 RATE_LIMITED`   | the 31st edit within the window                                                                                                              |

### `DELETE /posts/:id`

Credential: access token, author only. `204`; `404` for no such post or someone else's (a second
delete of the same post is also `404`).

## Search

Two endpoints, credential: none. They share one rate limit, 100 searches per 5 minutes per IP address. An
invalid request is refused before it is counted. Nothing is cached, and what was searched for is never
logged. How it works: [database.md](database.md#search-phase-11), ADRs
[0028](adr/0028-post-search-with-postgres.md) and [0029](adr/0029-people-search.md).

| Query parameter | Rules                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------- |
| `q`             | 1–100 characters after trimming and collapsing spaces; no control characters                    |
| `sort`          | posts only: `best` (default) or `newest`                                                        |
| `limit`         | 1–50, default 20                                                                                |
| `cursor`        | `meta.nextCursor` of the previous page, with the same `q` and `sort`; made-up ones answer `400` |

There is no total count: counting all matches would cost more than the page.

### `GET /search/posts`

Finds posts by their words, in any form of an English word ("running" finds "run"). `"exact phrase"`, `or`
and `-word` work. `data` is a list of posts, as in the other lists.

| Search                 | Finds                                           | Doesn't find        |
| ---------------------- | ----------------------------------------------- | ------------------- |
| `nodejs`, `node.js`    | Node.js, nodejs, #nodejs                        | "a list node in JS" |
| `c++`                  | C++, #cpp                                       | C, C#               |
| `react -node.js`       | posts with React and without Node.js            |                     |
| `"row level security"` | the three words in this order                   |                     |
| `typesc`               | only that very word: parts of words don't count | TypeScript          |

`400` on `q` for a search with only very common words ("the") or only words to leave out ("-react").

### `GET /search/people`

Finds people by name, username or skill; every word must match. A small typo in a name is fine. Skills are
recognised as a whole, also when several words long: `react native python` means React Native and Python.

```json
{
  "success": true,
  "data": [
    {
      "username": "priya-nair",
      "name": "Priya Nair",
      "headline": "Frontend developer",
      "avatarUrl": null,
      "skills": ["React", "TypeScript"]
    }
  ],
  "meta": { "nextCursor": null }
}
```

`skills` holds at most 5 names, the ones searched for first. An exact username (with or without `@`) comes
first, then the best matches, then more followers. Headline, bio, location and email are not searched.

`400` on `q`: no letter or digit; more than 6 words (unless they are the name of a skill); an email address.

## Images

A profile photo, and one image per post ([ADR 0025](adr/0025-image-upload-through-the-api.md)). The
request body **is the file**, with `Content-Type: image/jpeg`, `image/png` or `image/webp`: no form, no
file name. The API turns the picture upright, removes its metadata, makes it fit and stores a new JPEG.

**Delivered sizes.** Every `url` and `avatarUrl` of an uploaded picture is the stored JPEG. For a smaller
WebP, put a transformation after `/image/upload/` and change `.jpg` to `.webp` (`deliveredImageUrl()` in
`packages/shared/src/images.ts`). Only these exist; Cloudinary refuses any other with `401`:

| Picture    | Stored                  | Transformations                                           |
| ---------- | ----------------------- | --------------------------------------------------------- |
| post image | fits inside 1600 × 1600 | `c_limit,f_webp,q_80,w_640`, `c_limit,f_webp,q_80,w_1280` |
| avatar     | a square of at most 512 | `c_limit,f_webp,q_80,w_96`, `c_limit,f_webp,q_80,w_192`   |

A GitHub photo (`avatars.githubusercontent.com`) takes its size as `s=96` instead.

### `POST /images`

Credential: access token. Stores a picture for a post that is being written:

```json
{
  "id": "01953f2a-7c1e-7b40-9a11-3c5d2e8f4a12",
  "url": "https://res.cloudinary.com/<cloud>/image/upload/v1/prod/posts/<id>.jpg",
  "width": 1600,
  "height": 900,
  "expiresAt": "2026-12-25T10:00:00.000Z"
}
```

`201`. Use the `id` as `image.uploadId`, once. Unused, the picture is deleted after `expiresAt` (24 hours).

### `PUT /users/me/avatar`

Credential: access token. Replaces the caller's photo: `200 { "avatarUrl": "…" }`. The picture is cut to a
square around its centre.

### `DELETE /users/me/avatar`

Credential: access token. Removes the uploaded photo, also when there is none. `200 { "avatarUrl": … }` is
what is shown from now on: the linked GitHub account's photo, or `null`.

**Errors of both uploads**, in the order they are checked. Up to the `429` nothing of the file is read:

| Answer                       | When                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| `401`                        | no valid token. For a photo also, at the very end, when the account no longer exists                   |
| `503 SERVICE_UNAVAILABLE`    | this server has no Cloudinary account ("Image upload isn't configured.")                               |
| `415 UNSUPPORTED_MEDIA_TYPE` | another `Content-Type`; a compressed body too, noticed after the `429` check                           |
| `413 PAYLOAD_TOO_LARGE`      | over 4 MB ("Choose an image of at most 4 MB.")                                                         |
| `503 SERVICE_UNAVAILABLE`    | 5 uploads are in progress; `Retry-After: 5`. Costs no attempt                                          |
| `429 RATE_LIMITED`           | the 21st upload within an hour, photos and post images together                                        |
| `400 VALIDATION_ERROR`       | not a JPEG, PNG or WebP by its first bytes; animated; damaged; over 12,582,912 pixels (4096 × 3072)    |
| `503 SERVICE_UNAVAILABLE`    | Cloudinary refused or didn't answer ("Images can't be saved right now. Please try again in a moment.") |

A body that isn't complete after 60 seconds is cut off without an answer.

## Likes and viewer state

A like is a row in `post_likes` (one per user and post); `likeCount` on the post is kept exact by
a trigger ([ADR 0010](adr/0010-counters-with-statement-level-triggers.md)). Public pages are
cached for about a minute, so their counts can lag; a signed-in viewer's own likes and the live
counts come from `GET /users/me/post-states` ([ADR 0021](adr/0021-likes-and-counts-on-cached-pages.md)).
Liking your own post is allowed.

### `PUT /posts/:id/like` and `DELETE /posts/:id/like`

Credential: access token. Rate limit: 100 likes and unlikes together per user per 15 minutes. No
body. Both are idempotent: the answer is the state after the request.

```json
{ "success": true, "data": { "liked": true, "likeCount": 4 } }
```

| Answer                | When                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------- |
| `201`                 | PUT that created the like                                                                    |
| `200`                 | PUT on a post you already liked; any DELETE (also when there was no like)                    |
| `401 UNAUTHENTICATED` | no token, or the account was deleted while the token was still valid                         |
| `404 NOT_FOUND`       | no such post (also a malformed id, answered without a query, and a post deleted mid-request) |
| `429 RATE_LIMITED`    | the 101st change within the window                                                           |

`likeCount` is read right after the change, so it includes likes by others that landed at the
same moment.

### `GET /users/me/post-states?ids=…`

Credential: access token. For up to 50 posts: whether you liked each one, and its live counts.

```http
GET /api/v1/users/me/post-states?ids=01953f2a-…,01953f2b-…
```

```json
{
  "success": true,
  "data": [{ "postId": "01953f2a-…", "liked": true, "likeCount": 4, "commentCount": 2 }]
}
```

- `ids`: 1–50 different lower-case post ids, separated by commas. Anything else (none, 51, a
  duplicate, a malformed id, or `ids` given twice) answers `400 VALIDATION_ERROR`.
- The answer keeps the order of `ids`. Unknown or deleted posts are left out, not an error.

## Follows

A follow is one-way and needs no approval; the lists are public
([ADR 0023](adr/0023-follows.md)). Users are named by username only: no user id is in any answer or
cursor. Usernames in the path are lower-cased first.

### `PUT /users/:username/follow` and `DELETE /users/:username/follow`

Credential: access token. Rate limit: 50 follows and unfollows together per user per 15 minutes. No
body. Both are idempotent: the answer is the state after the request, with the followed user's
count.

```json
{ "success": true, "data": { "following": true, "followerCount": 4 } }
```

| Answer                 | When                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `201`                  | PUT that created the follow                                                               |
| `200`                  | PUT on someone you already follow; any DELETE, also without a follow or on yourself       |
| `400 VALIDATION_ERROR` | PUT on yourself (DELETE on yourself is a `200`: there is nothing to remove)               |
| `401 UNAUTHENTICATED`  | no token; or a PUT when the account was deleted while the token was still valid           |
| `404 NOT_FOUND`        | no such user (also a malformed username, answered without a query and without an attempt) |
| `429 RATE_LIMITED`     | the 51st change within the window                                                         |

### `GET /users/me/follow-states?usernames=…`

Credential: access token. For up to 50 users: whether you follow them, whether they follow you, and
their live counts.

```http
GET /api/v1/users/me/follow-states?usernames=priya-nair,mei-lin
```

```json
{
  "success": true,
  "data": [
    {
      "username": "priya-nair",
      "following": true,
      "followsMe": false,
      "followerCount": 4,
      "followingCount": 2,
      "postCount": 3
    }
  ]
}
```

- `usernames`: 1–50 different lower-case usernames, separated by commas. Anything else (none, 51, a
  duplicate, upper case, a malformed name, or `usernames` given twice) answers
  `400 VALIDATION_ERROR`. `401 UNAUTHENTICATED` without a token.
- The answer keeps the order asked. Unknown names are left out. Your own name is allowed: both flags
  are false.

### `GET /users/:username/followers` and `GET /users/:username/following`

Credential: none. Query: `cursor`, `limit` (1–50, default 20). Newest follow first.

```json
{
  "success": true,
  "data": [
    { "username": "mei-lin", "name": "Mei Lin", "headline": "ML engineer", "avatarUrl": null }
  ],
  "meta": { "nextCursor": "MjAyNi0xMi0yM1Qx…" }
}
```

- `404 NOT_FOUND` for an unknown or malformed username; `[]` when there is nobody;
  `400 VALIDATION_ERROR` for a bad `limit` or `cursor` (a cursor of another kind of list included).
- **What the cursor reveals.** It is base64url of `<time>|<username>`, so anyone can decode when the
  follow in a page's last row was made. The rows don't carry the time, and the cursor holds no id.
  Still treat it as opaque: the format may change.

## Comments

A comment belongs to a post; a reply belongs to a top-level comment (one level, no deeper). Anyone
can read them ([ADR 0022](adr/0022-comments.md)). The comment shape (`commentSchema` in
`packages/shared/src/comments.ts`):

```json
{
  "id": "01953f2a-7c1e-7b40-9a11-3c5d2e8f4a11",
  "postId": "01953f2a-7c1e-7b40-9a11-3c5d2e8f4a10",
  "parentId": null,
  "author": { "username": "sofia-rossi", "name": "Sofia Rossi", "avatarUrl": null },
  "content": "Is a div with role=\"button\" enough?",
  "createdAt": "2026-12-23T12:28:00.123Z",
  "replyCount": 4
}
```

- **Content rules** (`commentContentSchema`): the post rules with a limit of 1–1,000 code points.
  The database refuses the same characters (migration 0007).
- `parentId` is `null` for a top-level comment. A reply's `replyCount` is always 0.
- Comments can't be edited. Deleting a comment deletes its replies; deleting the post deletes all
  of them. The post's `commentCount` counts comments and replies.
- A malformed comment id (any spelling but a lower-case UUID) answers `404` without a query.

### `GET /posts/:id/comments`

Credential: none. The post's top-level comments, newest first, paged like the post lists
(`limit` 1–50, default 20; `cursor`). `404` for no such post.

### `GET /comments/:id/replies`

Credential: none. One top-level comment's replies, oldest first (a conversation reads top to
bottom), paged the same way. `404` for no such comment, and for a reply's id (replies have none).

### `GET /comments/:id`

Credential: none. `200 { data: Comment }` (with `replyCount`), or `404`. The `Location` of a new
comment points here.

### `POST /posts/:id/comments`

Credential: access token. Rate limit: 30 comments and replies together per user per 15 minutes
(checked after the body, so a typo doesn't use one up). Body
`{ "content": "…", "parentId": "<top-level comment id>" }`; leave out `parentId` for a top-level
comment. No other field. `201` with `Location: /api/v1/comments/<id>` and the comment.

| Answer                 | When                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `400 VALIDATION_ERROR` | the content breaks a rule, `parentId` isn't a lower-case id, or `parentId` is a reply (`details` names `parentId`)* |
| `401 UNAUTHENTICATED`  | no token, or the account was deleted while the token was still valid                                                |
| `404 NOT_FOUND`        | no such post, or no such comment on this post (also when both are missing)                                          |
| `429 RATE_LIMITED`     | the 31st comment within the window                                                                                  |

\* A reply aimed at a reply answers `400` even when that reply is on another post: the database
checks the depth before it checks the post. Comments are public, so the answer reveals nothing.

### `DELETE /comments/:id`

Credential: access token: the comment's author, or the author of the post it is on (a post's
author can clear their thread). `204`; its replies go too. `404` for no such comment or one you
may not delete (the answer doesn't say which); a second delete is also `404`.

## Trying it from a terminal

The browser handles cookies and headers for you; from a terminal you set them yourself. PowerShell
(Windows) example, against the API directly:

```powershell
$api = 'http://localhost:4000/api/v1/auth'
$origin = @{ Origin = 'http://localhost:3000' }

# Sign in as a seeded account (pnpm db:seed) and keep the response
$login = Invoke-WebRequest -Method Post -Uri "$api/login" -Headers $origin -ContentType 'application/json' `
  -Body '{"email":"aarav-mehta@example.com","password":"seed-password-for-local-dev"}'
$token = ($login.Content | ConvertFrom-Json).data.accessToken

# Use the access token
Invoke-RestMethod -Uri "$api/me" -Headers @{ Authorization = "Bearer $token" }

# Change your headline (PowerShell 5.1: build the JSON with ConvertTo-Json)
Invoke-RestMethod -Method Patch -Uri 'http://localhost:4000/api/v1/users/me/profile' `
  -Headers @{ Authorization = "Bearer $token" } -ContentType 'application/json' `
  -Body (@{ headline = 'Backend engineer' } | ConvertTo-Json)

# Write a post, then read the latest two
Invoke-RestMethod -Method Post -Uri 'http://localhost:4000/api/v1/posts' `
  -Headers @{ Authorization = "Bearer $token" } -ContentType 'application/json' `
  -Body (@{ content = 'Hello from PowerShell' } | ConvertTo-Json)
Invoke-RestMethod -Uri 'http://localhost:4000/api/v1/posts?limit=2'

# Upload an image, then post it (needs the Cloudinary values in apps/api/.env)
$image = (Invoke-RestMethod -Method Post -Uri 'http://localhost:4000/api/v1/images' -Headers $auth `
  -ContentType 'image/png' -InFile .\screenshot.png).data
$body = @{ content = 'Look'; image = @{ uploadId = $image.id; alt = 'What it shows' } } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'http://localhost:4000/api/v1/posts' -Headers $auth `
  -ContentType 'application/json' -Body $body

# Like a post, read your state for it, then unlike it
$post = (Invoke-RestMethod -Uri 'http://localhost:4000/api/v1/posts?limit=1').data[0].id
$auth = @{ Authorization = "Bearer $token" }
Invoke-RestMethod -Method Put -Uri "http://localhost:4000/api/v1/posts/$post/like" -Headers $auth
Invoke-RestMethod -Uri "http://localhost:4000/api/v1/users/me/post-states?ids=$post" -Headers $auth
Invoke-RestMethod -Method Delete -Uri "http://localhost:4000/api/v1/posts/$post/like" -Headers $auth

# Follow someone, read your state for them, list their followers, unfollow
$users = 'http://localhost:4000/api/v1/users'
Invoke-RestMethod -Method Put -Uri "$users/sofia-rossi/follow" -Headers $auth
Invoke-RestMethod -Uri "$users/me/follow-states?usernames=sofia-rossi,mei-lin" -Headers $auth
$page = Invoke-RestMethod -Uri "$users/sofia-rossi/followers?limit=1"
Invoke-RestMethod -Uri "$users/sofia-rossi/followers?limit=1&cursor=$($page.meta.nextCursor)"
Invoke-RestMethod -Method Delete -Uri "$users/sofia-rossi/follow" -Headers $auth

# Search: posts by words, people by name or skill (%2B is a plus sign)
Invoke-RestMethod -Uri 'http://localhost:4000/api/v1/search/posts?q=c%2B%2B&sort=newest'
Invoke-RestMethod -Uri 'http://localhost:4000/api/v1/search/people?q=priya%20react'

# Your feed: the posts of the people you follow, two at a time
Invoke-RestMethod -Uri 'http://localhost:4000/api/v1/feed?limit=2' -Headers $auth

# Comment, reply to it, list the replies, delete the comment (its reply goes too)
$comment = (Invoke-RestMethod -Method Post -Uri "http://localhost:4000/api/v1/posts/$post/comments" `
  -Headers $auth -ContentType 'application/json' -Body (@{ content = 'First!' } | ConvertTo-Json)).data
Invoke-RestMethod -Method Post -Uri "http://localhost:4000/api/v1/posts/$post/comments" `
  -Headers $auth -ContentType 'application/json' `
  -Body (@{ content = 'A reply'; parentId = $comment.id } | ConvertTo-Json)
Invoke-RestMethod -Uri "http://localhost:4000/api/v1/comments/$($comment.id)/replies"
Invoke-RestMethod -Method Delete -Uri "http://localhost:4000/api/v1/comments/$($comment.id)" -Headers $auth
```
