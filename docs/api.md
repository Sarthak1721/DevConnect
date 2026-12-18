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

| Code                            | Status | Meaning                                                                  |
| ------------------------------- | ------ | ------------------------------------------------------------------------ |
| `VALIDATION_ERROR`              | 400    | The body failed validation; `details` is `[{ path, message }]` per field |
| `UNAUTHENTICATED`               | 401    | No valid credentials (missing token, invalid token, ended session)       |
| `TOKEN_EXPIRED`                 | 401    | The access token expired: refresh it and retry                           |
| `INVALID_CREDENTIALS`           | 401    | Wrong email or password (deliberately not saying which)                  |
| `FORBIDDEN`                     | 403    | Not allowed, e.g. a cookie request from another origin                   |
| `NOT_FOUND`                     | 404    | No such route or resource                                                |
| `EMAIL_TAKEN`, `USERNAME_TAKEN` | 409    | Already registered; `details` names the field                            |
| `PAYLOAD_TOO_LARGE`             | 413    | Body over 100 kB                                                         |
| `RATE_LIMITED`                  | 429    | Too many attempts; see the `Retry-After` header (seconds)                |
| `INTERNAL_ERROR`                | 500    | A bug; the response never includes internals                             |
| `SERVICE_UNAVAILABLE`           | 503    | The database is unreachable                                              |

**Authentication.** Protected endpoints need `Authorization: Bearer <accessToken>`. A 401 carries a
`WWW-Authenticate: Bearer …` header (RFC 6750). The refresh token travels only in the `dc_rt`
cookie. How it all fits together: [auth.md](auth.md).

**CSRF rule.** Endpoints that set or read the `dc_rt` cookie (register, login, refresh, logout)
require an `Origin` header equal to the web app's origin (`WEB_ORIGIN`). Browsers send it
automatically; with curl, add `-H "Origin: http://localhost:3000"`.

**Caching.** Every response is `Cache-Control: no-store` unless an endpoint says otherwise.

## Health

### `GET /health` (liveness)

`200 { status: "ok", uptimeSeconds, timestamp }`. Touches no database: "the process is up".

### `GET /health/ready` (readiness)

| Situation             | Status | Body                                                                                                         |
| --------------------- | ------ | ------------------------------------------------------------------------------------------------------------ |
| Database and Redis up | 200    | `{ status: "ready", checks: { database: { status: "up", latencyMs }, redis: { status: "up", latencyMs } } }` |
| Redis down            | 200    | `status: "degraded"`, `checks.redis: { status: "down" }` (the API works; rate limiting is off)               |
| Database down         | 503    | `SERVICE_UNAVAILABLE`, `details: { database: "down", redis: "up" \| "down" }`                                |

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

Credential: none (Origin required). Rate limit: 10 per hour per IP.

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
| `password` | 15–128 characters (code points); not too easy to guess, nor built from the other fields                                              |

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
| `401 UNAUTHENTICATED` + cookies deleted | no cookie, unknown or expired token, ended session, or **reuse** of an old token (which also ends the session it belonged to) |
| `403 FORBIDDEN`                         | missing or foreign `Origin`                                                                                                   |

### `POST /auth/logout`

Credential: the `dc_rt` cookie (Origin required). Ends this session (every token of its family) and
deletes the cookies. Always `204`, also without a cookie (logging out twice is fine).

### `POST /auth/logout-all`

Credential: access token. Ends every session of the user on every device; deletes this browser's
cookies. `204`, or `401` without a valid access token. Access tokens already issued stay valid until
they expire (at most 15 minutes).

### `GET /auth/me`

Credential: access token. `200 { user }` (same user shape as above), or `401`.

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
  "skills": [{ "name": "PostgreSQL", "slug": "postgresql" }]
}
```

- No user id, no email: the username is the public key. `joinedAt` is the sign-up date in UTC.
- Empty fields are `null` (text) or `{}` / `[]` (links, lists); a missing `profiles` row reads as an
  empty profile, not an error.
- `experience` comes back current roles first, then newest start, then newest end; `education`
  ongoing first, then newest start. `skills` in the owner's order.
- Adding a field later is backward compatible; removing or renaming one is not.

The `/users/me/…` and `/skills` routes take Bearer tokens, never cookies, so they need no `Origin`
check: a cross-site page can't make a browser attach a Bearer token.

### `GET /users/:username`

Credential: none. The name is lower-cased first (`/users/ADA` = `/users/ada`). `200` the profile;
`404 NOT_FOUND` ("No developer with this username.") for an unknown name and, without a database
query, for anything that can't be a username (wrong length or characters). Stays `no-store`: the web
app caches it itself, with on-demand invalidation ([ADR 0014](adr/0014-public-profile-rendering-and-caching.md)).

### `GET /users/me/profile`

Credential: access token. `200` the caller's profile, in the same shape. `401 UNAUTHENTICATED` if the
token is valid but the account no longer exists.

### `PATCH /users/me/profile`

Credential: access token. Only the fields sent change; the response is the whole updated profile.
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
```
