# Authentication

How DevConnect knows who is calling, how sessions start, stay alive and end, and what each piece
defends against. The decisions behind it: [ADR 0006](adr/0006-auth-tokens-and-api-proxy.md) (tokens
and the API proxy), [ADR 0011](adr/0011-refresh-token-rotation.md) (refresh-token rotation),
[ADR 0031](adr/0031-token-buckets.md) (rate limiting) and
[ADR 0034](adr/0034-password-change-and-account-deletion.md) (passwords, deleting an account). Everything else
about security: [security.md](security.md). Endpoint details:
[api.md](api.md).

## Two credentials

|                            | Access token                                            | Refresh token                                                            |
| -------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------ |
| What it is                 | a JWT, HMAC-SHA256 signed (`alg: HS256`, `typ: at+jwt`) | 32 random bytes (43 characters, base64url)                               |
| Lifetime                   | 15 minutes (`JWT_ACCESS_TTL_SECONDS`)                   | 7 days without use, 30 days per login at most                            |
| Where the browser keeps it | a JavaScript variable (lost on reload)                  | the `dc_rt` cookie: HttpOnly, Secure, SameSite=Strict, Path=/api/v1/auth |
| Sent as                    | `Authorization: Bearer <token>`                         | automatically, by the browser, to /api/v1/auth only                      |
| Checked by                 | the signature and `exp` (no database query)             | a row in `refresh_tokens` (only its SHA-256 is stored)                   |
| Can it be revoked?         | no: it expires                                          | yes: logout, logout everywhere, reuse detection                          |

The access token is fast to check, so it guards every request. The refresh token is revocable, so it
carries the long-lived session. Neither is ever stored in `localStorage`.

## The flows

### Sign up, sign in

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Next.js (same origin)
  participant A as Express API
  participant P as PostgreSQL
  participant R as Redis
  B->>N: POST /api/v1/auth/login {email, password}, Origin header
  N->>A: forwards the request (rewrite)
  A->>A: Origin = WEB_ORIGIN? Zod: valid input?
  A->>R: one from each bucket: login-ip and login-account
  A->>P: SELECT user by email
  A->>A: Argon2id verify (unknown email: verify a dummy hash, same time)
  A->>P: INSERT refresh_tokens (new family), if that hash is still the stored one
  A-->>B: 200 {user, accessToken, expiresIn} + Set-Cookie dc_rt, dc_has_session
```

Registration is the same, except that it checks the password against known data breaches, hashes it, and inserts the user, their profile and
the first refresh token in one transaction. The `UNIQUE` indexes decide whether an email or a
username is taken (no "check first, then insert" race), and the API translates their error into
`409 EMAIL_TAKEN` or `409 USERNAME_TAKEN`.

### Calling the API, refreshing on expiry

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as Express API
  B->>A: GET /api/v1/... Authorization: Bearer <JWT>
  A-->>B: 401 TOKEN_EXPIRED
  B->>A: POST /auth/refresh (dc_rt cookie attached by the browser)
  A-->>B: 200 {accessToken} + Set-Cookie dc_rt=<new token>
  B->>A: the original request again, with the new JWT
  A-->>B: 200
```

The web app also refreshes a minute before the token expires, so a 401 is the exception. On a page
load the in-memory token is gone, and the app calls `/auth/refresh` to get a new one, but only if
the readable `dc_has_session` cookie says there is a refresh cookie to use: visitors who aren't
signed in cost no request at all.

### Rotation and reuse detection

Every refresh token works once. Its lifecycle:

```mermaid
stateDiagram-v2
  [*] --> Active: login / register / rotation
  Active --> Rotated: refresh (successor issued)
  Active --> Expired: 7 days unused, or the 30-day cap
  Active --> Revoked: logout / logout everywhere / reuse detected
  Rotated --> Rotated: presented again within 10 s (sibling issued)
  Rotated --> Rotated: presented again later, nothing issued since was used (lost answer)
  Active --> Retired: its answer was lost, the browser came back without it
  Rotated --> Revoked: presented again later, a successor was used → REUSE
  Retired --> Revoked: presented after all → REUSE
```

Why reuse means theft: once a token has been rotated, its legitimate holder moved on to the
successor. If the old token comes back although a successor has been used, someone else has a copy. The API can't tell the user from
the thief, so it ends the session for both (the user signs in again, the thief can't). The details,
including why revocation is checked for the whole family when a token is used, are in ADR 0011.

If **no** token issued since was ever used, the browser never received the answer (closed tab, sleeping
laptop). Since Phase 12 that no longer signs anyone out: the unused tokens are retired and the browser gets
a new one. A retired token that turns up later was stolen on the way, and ends the session.

### Changing the password, deleting the account (Phase 12)

`PUT /auth/password` and `POST /auth/delete-account` need the access token **and** the current password: a
stolen token alone must not lock the owner out. The details and the numbers are in
[ADR 0034](adr/0034-password-change-and-account-deletion.md).

- **A change** ends every session, and this browser gets a new one in the same transaction. A sign-in with the
  old password at the same moment either comes first and is ended, or finds the hash changed and is refused.
- **A deletion** is one `DELETE` that takes everything along ([security.md](security.md#deleting-an-account)).
- **In the browser** both run under the refresh lock (`withSessionLock` in `apps/web/src/lib/session.ts`): first a
  refresh, which takes and frees the lock, then the request itself, which must never refresh.

### The access token in a Server Action (Phase 4)

After the owner saves their profile, the editor passes its access token to one Server Action,
`refreshPublicProfile` (`apps/web/src/lib/actions/refresh-public-profile.ts`), so the cached public
page can be refreshed at once ([ADR 0014](adr/0014-public-profile-rendering-and-caching.md)). A
Server Action is a public HTTP endpoint, so the action trusts nothing it is given:

- it checks only the token's shape (three base64url parts, ≤ 4096 characters), then asks the API
  whose token it is (`GET /auth/me`, 10 s timeout); the API does the real verification;
- it expires the cache entry of the user the API names, never one named by the caller, so nobody
  can flush someone else's profile;
- it answers only `true` or `false`: no error detail, and the token is never logged or stored;
- the token leaves the browser only over the same HTTPS connection as every other request, to the
  same origin, and lives at most 15 minutes.

Next.js also rejects a Server Action call whose `Origin` names another host; a call with no
`Origin` at all (curl, a script) is let through. Either way the action needs a valid access token
and can only flush its owner's own cache entry, so a forged call gains nothing.

**Phase 6** adds a second action, `refreshPostPages(token, postId)`
(`apps/web/src/lib/actions/refresh-post-pages.ts`), called after the author creates, edits or
deletes a post. Same rules (the shared check lives in `apps/web/src/lib/server/access-token.ts`),
plus two more:

- the post id must look like one (a lower-case UUID) before it goes into a tag or a URL;
- it asks the API whose post this is (`GET /posts/:id`, no cache). Someone else's post: refused.
  A post that no longer exists is accepted (it was just deleted, and expiring its page shows "not
  found"), which can't hurt anyone: a missing post has no page to flush. Then it expires
  `post:<id>`, the caller's own `user-posts:<username>` and `latest-posts`.

`refreshPublicProfile` now also expires `author:<username>`, so a renamed author's posts show the new name.
Since Phase 12 `/explore`'s first page and the comment sections carry that tag too. Both actions answer only `true` or `false`.

**Phase 7** adds `refreshComments(token, postId)` (`apps/web/src/lib/actions/refresh-comments.ts`),
called after the caller's own comment, reply or delete, so a reload shows it. Same token rules,
and the post id must look like one. It asks the API only whose token it is (`GET /auth/me`), not
whose comment it was: comments on a post come from many people, and the change already happened
through the API, which checked the right to make it. So any signed-in user can expire any post's
comments; that costs one uncached read of that post's comments and reveals nothing
([deployment.md](deployment.md#known-limitations)). Likes call no action at all: a like changes no
cached page ([ADR 0021](adr/0021-likes-and-counts-on-cached-pages.md)).

**Phase 12** adds `forgetDeletedAccount(username)`, the only one without a token: the account it was for is gone.
It asks the API for that profile and expires `profile:` and `author:<username>` only if the answer is `404`.

All of them reach the API through `serverFetch`, which adds our secret
([ADR 0032](adr/0032-prove-requests-come-through-vercel.md)).

## GitHub account linking

Phase 5 lets a developer prove a GitHub account is theirs: GitHub itself tells DevConnect which
account approved it. This isn't a way to sign in, and DevConnect keeps no GitHub credential of the
user's. Decisions: [ADR 0017](adr/0017-github-account-linking.md) (linking) and
[ADR 0018](adr/0018-github-repo-snapshot-refresh.md) (the repository snapshot). Endpoints:
[api.md](api.md#github).

### The OAuth App

One GitHub OAuth App per environment, created by Sarthak at github.com/settings/developers. GitHub's
form lists **Redirect URIs** (up to 10, each with its own wildcard-matching option). Each of our
apps has exactly **one** Redirect URI, with **wildcard matching off**, so GitHub accepts only our
callback, character for character:

| App         | Redirect URI                                            |
| ----------- | ------------------------------------------------------- |
| Development | `http://localhost:3000/api/v1/github/callback`          |
| Production  | `https://dev-connect.vercel.app/api/v1/github/callback` |

The callback goes through the web app's `/api` rewrite, like every API call, so the binding cookie
stays first-party. Device flow is off. The app asks for **no scope**: GitHub then grants read-only
access to public information only.

`GITHUB_CLIENT_ID` (public) and `GITHUB_CLIENT_SECRET` configure the API
(`apps/api/src/config/env.ts`): both or neither; required in production. Without them, the
endpoints that call GitHub answer `503` and the rest still work.

### The flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Next.js (same origin)
  participant A as Express API
  participant R as Redis
  participant G as GitHub
  participant P as PostgreSQL
  B->>N: POST /api/v1/github/link (Bearer, Origin)
  N->>A: forwards the request (rewrite)
  A->>A: state, PKCE verifier, binding-cookie value: random
  A->>R: SET gh:link:SHA-256(state) {userId, verifier, SHA-256(cookie)} EX 600
  A-->>B: {authorizeUrl}; Set-Cookie dc_gh_link (Path=/api/v1/github/callback)
  B->>G: authorize page (client_id, redirect_uri, state, code_challenge S256, no scope)
  G-->>B: 302 to the Redirect URI ?code&state
  B->>N: GET /api/v1/github/callback?code&state + dc_gh_link cookie
  N->>A: forwards the request (rewrite)
  A->>R: GETDEL gh:link:SHA-256(state) (one use)
  A->>A: SHA-256(cookie) = stored hash? (timingSafeEqual)
  A->>G: POST /login/oauth/access_token (code, code_verifier, client secret)
  A->>G: GET /user (Bearer user token): id, login
  A->>G: DELETE /applications/{client_id}/grant (best effort)
  A->>P: lock the user; replace any other linked account; upsert github_accounts
  A->>G: first snapshot sync (app credentials)
  A-->>B: 303 /settings/profile?github=linked; clear dc_gh_link
```

Every GitHub call is serial, with its own 5-second timeout. The callback always ends in a `303` to
the editor with one of five outcomes (`linked`, `cancelled`, `expired`, `taken`, `error`), whatever
went wrong; the editor shows our sentence for it and removes the parameter from the address.

### Why the browser-binding cookie

`state` stops a forged callback, but not this attack (account-linking CSRF; RFC 6749 §10.12,
RFC 9700 §4.7): the attacker starts a link for **their own** DevConnect account and sends the
resulting GitHub authorize address to a victim. The victim, signed in to GitHub, approves; GitHub
sends the **victim's** browser to our callback, and the state there is valid and points at the
attacker's user. With `state` alone, the victim's GitHub account would be linked to the attacker's
profile, and the attacker's profile would show it as verified. The `dc_gh_link` cookie exists only
in the browser that started the attempt, and Redis keeps its hash next to the state: the victim's
browser has no matching cookie, so the callback ends as `expired` before the code is even
exchanged.

The cookie is HttpOnly, Secure, SameSite=**Lax** (Strict would not be sent on GitHub's cross-site
redirect back to us), scoped to the callback path, and lives 10 minutes, as long as GitHub's code.
It is cleared on every callback.

### What is stored, and what isn't

- **No token.** The user's access token is used for exactly one call (`GET /user`), then the grant
  is deleted at GitHub (`DELETE /applications/{client_id}/grant`), which also ends the token. It is
  never written to the database, Redis or a log. A database leak exposes no GitHub access.
- After linking, DevConnect no longer appears under the user's **Authorized OAuth Apps**
  (github.com/settings/applications); checked during the Phase 5 live check. If the deletion fails,
  the link still succeeds and `github.grant_revoke_failed` is logged; the user can revoke it there.
- Stored: GitHub's numeric user id (stable across renames), the login, and the public repository
  snapshot. The snapshot is refreshed with the **app's** credentials (client ID and secret), which
  read public data only.
- Redis keeps the attempt for 10 minutes under the SHA-256 of `state`, so the raw state never sits
  in Redis.
- The callback's query string (code and state) is never logged: the request logger writes the path
  only.

### Unlinking

`DELETE /users/me/github` deletes the account row; the foreign key cascades to the snapshot, and the
public section disappears. There is nothing to revoke at GitHub: the grant is already gone.

## Passwords

- **Rules** (`packages/shared/src/password-policy.ts`, NIST SP 800-63B-4): 15 to 128 characters,
  counted in Unicode code points; no "must contain a symbol" rules; rejected if too easy to guess.
  "Too easy" means fewer than 8 characters remain after removing keyboard walks and runs (`qwerty`,
  `12345`, `1qaz2wsx`), repeated characters or chunks, words that mean "password" (even as
  `p@ssw0rd`) and the person's own name, username and email. The same code runs in the browser
  (instant feedback) and in the API (the actual rule).
- **Known leaks** (`apps/api/src/modules/auth/leaked-passwords.ts`, Phase 12): a new password is also checked against
  Pwned Passwords. Only the first 5 characters of its SHA-1 are sent. If the service is down or slow, the
  password is accepted.
- **One at a time** (Phase 12): every hash and check waits in one line, 50 at most, so that a burst of sign-ins
  can't take the threads that database connections need.
- **Storage** (`apps/api/src/modules/auth/password.ts`): Argon2id with 19 MiB of memory, 2 passes, 1
  lane, a random 16-byte salt per password. The memory cost is what hurts attackers: guessing in
  parallel on a GPU needs 19 MiB per guess. Passwords are normalised (NFKC) before hashing, so one
  password typed on two keyboards hashes the same.
- **Parameter upgrades:** each hash records its parameters. If they change, the next successful
  login re-hashes the password with the new ones.
- **Unknown emails** take as long as wrong passwords: the API verifies the password against a dummy
  hash and returns the same 401. Otherwise response times would reveal which emails have accounts.
  (Registration does reveal it with `EMAIL_TAKEN`; that's a deliberate usability trade-off, slowed
  down by the sign-up limit.)

### What the hashing cost buys

Someone who steals the database has to guess passwords one by one. Trying N candidates at r guesses
per second takes T = N / r. At the rate measured on the development machine (52 verifications per
second, see [Measurements](#measurements)):

| Password                                | Candidates (N)      | Time to try them all (T) |
| --------------------------------------- | ------------------- | ------------------------ |
| One of the 10,000 most common passwords | 10⁴                 | about 3 minutes          |
| 4 random words from a 7,776-word list   | 7,776⁴ ≈ 3.7 × 10¹⁵ | about 2 million years    |

Attackers have faster hardware than a laptop, but the gap between the two rows is a factor of more
than 10¹¹. Slow hashing only buys time; a password that isn't guessable is what makes that time
useless to an attacker. That's why the strength rules and Argon2id work together.

## Threats and defences

| Threat                                                        | Defence                                                                         | Where                                            | Tested in                                                |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------- |
| Stolen database backup used to sign in                        | passwords: Argon2id; refresh tokens: only SHA-256 stored                        | `password.ts`, `tokens.ts`                       | `password.test.ts`, `auth.test.ts`                       |
| XSS script steals the session                                 | refresh token in an HttpOnly cookie; access token in memory, 15 min             | `refresh-cookie.ts`, `web/src/lib/session.ts`    | browser walkthrough (`document.cookie` shows no `dc_rt`) |
| CSRF: another site triggers a request with your cookie        | SameSite=Strict + `Origin` check on the cookie endpoints; JSON-only bodies      | `require-trusted-origin.ts`                      | `auth.test.ts` (403 cases)                               |
| Forged or tampered JWT, `alg: none`, wrong algorithm          | `algorithms: ['HS256']`, issuer, audience and `typ` checked                     | `tokens.ts`                                      | `tokens.test.ts`                                         |
| Replayed (stolen) refresh token                               | rotation + reuse detection revokes the family                                   | `auth.service.ts`, `auth.repository.ts`          | `auth.test.ts` (reuse)                                   |
| Logout racing a refresh                                       | revocation checked per family, at use time                                      | `auth.repository.ts`                             | `auth.test.ts` (straggler token)                         |
| Password guessing, credential stuffing                        | 10 attempts / 15 min per account, 50 per address; no leaked passwords           | `lib/rate-limit.ts`                              | `auth.test.ts`, `rate-limit.test.ts`                     |
| Account enumeration through login                             | same message, same status, same Argon2 work                                     | `auth.service.ts`                                | `auth.service.test.ts`, `auth.test.ts`                   |
| Limits dodged by calling Render directly                      | a secret header only our website adds                                           | `middleware/gate.ts`                             | `gate.test.ts`, check F                                  |
| A session of the old password survives a change               | every write names the hash it verified                                          | `auth.repository.ts`                             | `change-password.test.ts`                                |
| Open redirect via `/login?next=`                              | URL resolved, then its origin compared                                          | `web/src/lib/auth.ts`                            | `web/src/lib/auth.test.ts`                               |
| Secrets in logs                                               | events carry ids only; pino redacts auth headers and cookies                    | `auth.controller.ts`, `lib/logger.ts`            | review                                                   |
| Flushing someone else's cached profile                        | the Server Action asks `GET /auth/me` whose token it is and tags only that user | `web/src/lib/actions/refresh-public-profile.ts`  | read-your-own-writes check (Phase 4 report)              |
| User data in error logs (a failed query's parameters)         | the error serializer keeps the SQL, drops parameters and Postgres `detail`      | `lib/logger.ts`                                  | `logger.test.ts`                                         |
| GitHub account-linking CSRF (a callback from another browser) | `state` (one use, 10 min) + the `dc_gh_link` binding cookie, hash compared      | `modules/github/link-state.ts`, `link-cookie.ts` | `github-link.test.ts` (CSRF scenario)                    |
| Stolen OAuth code used elsewhere                              | PKCE S256: the code is useless without our verifier                             | `modules/github/pkce.ts`                         | `pkce.test.ts`, fake GitHub checks the verifier          |
| GitHub token leaked from our storage                          | none stored: used once, then the grant is deleted                               | `modules/github/github.service.ts`               | `github-link.test.ts` (grant deleted)                    |
| OAuth code or state in logs                                   | the request logger writes paths without query strings; redaction as backstop    | `middleware/http-logger.ts`, `lib/logger.ts`     | `http-logger.test.ts`, `github-logs.test.ts`             |
| A GitHub redirect carrying our credentials elsewhere          | a response whose final URL isn't on the called origin is refused                | `modules/github/github.client.ts`                | `github-client.test.ts`                                  |
| Someone else's repos under "Verified" (reclaimed login)       | repos whose `owner.id` isn't the linked id trigger a lookup by numeric id       | `modules/github/github.service.ts`               | `github-sync.test.ts`                                    |
| A live access token in development logs                       | `next dev` doesn't log Server Function arguments (`logging.serverFunctions`)    | `apps/web/next.config.ts`                        | Phase 5 live check (log read)                            |

## Security events in the logs

| Event                                           | Level               | Fields                                                                                                                                                                                   |
| ----------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.registered`                               | info                | `userId`                                                                                                                                                                                 |
| `auth.logged_in`                                | info                | `userId`                                                                                                                                                                                 |
| `auth.login_failed`                             | warn                | `reason` (`unknown_email` / `wrong_password`), `userId` when known                                                                                                                       |
| `auth.refresh_grace`                            | info                | `userId` (a token refreshed twice within 10 s)                                                                                                                                           |
| `auth.refresh_token_reused`                     | warn                | `userId`, `sessionId`: possible theft, the session was revoked                                                                                                                           |
| `auth.refresh_lost_answer`                      | info                | `userId`, `sessionId`: the session went on from the token before the lost one                                                                                                            |
| `auth.logged_out_everywhere`                    | info                | `userId`, number of sessions ended                                                                                                                                                       |
| `auth.password_changed`, `auth.account_deleted` | info                | `userId`                                                                                                                                                                                 |
| `auth.password_confirm_failed`                  | warn                | `userId`, `action` (`change_password` / `delete_account`): a wrong current password                                                                                                      |
| `auth.leak_check_unavailable`                   | warn                | `reason` (`timeout`, `network`, `status`): a new password was accepted unchecked                                                                                                         |
| `api.refused`                                   | warn                | at most once a minute: `refused` per reason (`rate_limited`, `not_via_website`), `addresses`: how many, never which                                                                      |
| `github.link_started`                           | info                | `userId`                                                                                                                                                                                 |
| `github.linked`                                 | info                | `userId`, `githubUserId`, `replaced`, `durationMs`                                                                                                                                       |
| `github.link_rejected`                          | warn                | `reason` (`denied`, `unknown_state`, `cookie_mismatch`, `token_exchange_failed`, `user_fetch_failed`, `already_linked`, `user_gone`, `rate_limited`, `unavailable`), `userId` when known |
| `github.link_failed`                            | error               | the error (an unexpected failure; the browser still gets `?github=error`)                                                                                                                |
| `github.grant_revoke_failed`                    | warn                | `userId`                                                                                                                                                                                 |
| `github.sync`                                   | info / warn / error | `userId`, `trigger` (`link`, `manual`), `result`, `durationMs`, `reason`, `repos`, `deleted`, `rateLimitRemaining`                                                                       |
| `github.featured_updated`                       | info                | `userId`, `count`                                                                                                                                                                        |
| `github.unlinked`                               | info                | `userId`                                                                                                                                                                                 |

Never logged: emails, passwords, tokens, cookies, IP addresses, and for GitHub the authorization
code, `state`, PKCE verifier, binding cookie, user token and client secret
(`tests/integration/github-logs.test.ts` runs whole link flows at `trace` level and searches every
line for each of them). That includes the errors behind a 500:
Drizzle writes a failed query's parameters (an email, a password hash) into its error message, so
`lib/logger.ts` cuts them out before the error is written (found during the deployment smoke test,
see [docs/deployment.md](deployment.md)).

## Known limitations and next steps

- Access tokens can't be revoked before they expire (up to 15 minutes after logout). A Redis
  deny-list of ended sessions (`sid`) would close that gap, at the cost of a lookup per request.
- No email verification, password reset or notice about a changed password yet (all need an email service).

## Measurements

On the development machine: a Windows 11 laptop with 8 CPU threads, Docker Desktop, 2026-11-24.
Nothing is claimed until it's measured.

| Metric                                              | Value                        |
| --------------------------------------------------- | ---------------------------- |
| Argon2id hash, median of 20 (`pnpm bench:password`) | 49.6 ms (min 41.5, max 82.8) |
| Argon2id verify, median of 20                       | 48.7 ms (min 38.6, max 67.7) |
| Verifications per second, 32 at once                | 52 (620.4 ms for all 32)     |

A login costs about 49 ms of hashing, too little for a person to notice. Throughput is the number to
watch: Node runs Argon2 on a pool of 4 threads, so the ideal would be 4 / 0.0487 s ≈ 82
verifications per second. 52 is 63% of that, because four hashes running at once each need their own
19 MiB and compete for memory bandwidth. Login is by far the API's most expensive request, so this
caps the logins one instance can handle per second: one more reason for the login rate limits.
Since Phase 12 the API runs one hash at a time ([ADR 0034](adr/0034-password-change-and-account-deletion.md)), so
the table's last row describes the hashing itself, not what the API lets through. How the API behaves under a
burst of sign-ins: [security.md](security.md#measured).

The three password endpoints, from the API's own log (built API, local Postgres and Redis, the real Pwned
Passwords service, three accounts one after the other, 2026-12-25):

| Request                     | Three runs          | What it does                                            |
| --------------------------- | ------------------- | ------------------------------------------------------- |
| `POST /auth/register`       | 547, 648 and 585 ms | leak check, one hash, the account                       |
| `PUT /auth/password`        | 667, 710 and 586 ms | one verification, leak check, one hash, the new session |
| `POST /auth/delete-account` | 71, 57 and 55 ms    | one verification, the deletion (accounts without posts) |

Most of the first two is the leak check's trip over the network: the deletion verifies a password too and is
much faster without it.

GitHub linking, measured once in the Phase 5 live check (2026-12-18, development OAuth App, local API,
real GitHub), from the `github.linked` log line: the whole callback took **4,189 ms** (token
exchange, `GET /user`, grant deletion, the database transaction, and the first sync's 668 ms). One
run, not a median: it depends mostly on round trips to GitHub.

In the dev server's log, `POST /auth/refresh` took 25–48 ms when the API had just been used and
267–507 ms after more than 30 seconds without requests. The likely cause: the connection pool closes
connections that stay idle for 30 s, so the next request has to open a new one first. Load tests in
Phase 13 will measure this properly.
