# Security

What DevConnect protects itself against, where, and what to do when a secret has to be replaced. Sessions,
tokens and passwords are explained in [auth.md](auth.md); this page links there instead of repeating it.
Found a weakness? See [SECURITY.md](../SECURITY.md).

## A request's way in

1. **Vercel** ends the visitor's HTTPS connection and applies its firewall. For `/api` it adds the header that
   proves the way ([ADR 0032](adr/0032-prove-requests-come-through-vercel.md)).
2. **The gate** (`apps/api/src/middleware/gate.ts`) is the API's first code: no secret, no answer; and no address
   gets more than its share. What it refuses costs no log line, no Redis and no database.
3. **Each endpoint** checks, in this order: the `Origin` where cookies are involved, the access token, the input
   (Zod), the rate limit. Whose data it is, the SQL decides itself (`WHERE … AND author_id = $user`).
4. **The database** holds the rules that must never break, as constraints ([database.md](database.md)).

## What we protect against

| Threat                                           | Defence                                                                   | More                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Guessing passwords                               | limits per account and address, Argon2id, no leaked or guessable password | [auth.md](auth.md#passwords), [ADR 0031](adr/0031-token-buckets.md)                             |
| A stolen session                                 | rotation with reuse detection, HttpOnly cookie, 15-minute access tokens   | [auth.md](auth.md#threats-and-defences)                                                         |
| A stolen access token used to lock the owner out | changing the password and deleting the account ask for the password       | [ADR 0034](adr/0034-password-change-and-account-deletion.md)                                    |
| Going around the limits                          | requests must come through the website                                    | [ADR 0032](adr/0032-prove-requests-come-through-vercel.md)                                      |
| Too many requests                                | Vercel's firewall, the address rule, a waiting line for password hashes   | [ADR 0031](adr/0031-token-buckets.md), [0034](adr/0034-password-change-and-account-deletion.md) |
| Requests from another site (CSRF)                | `SameSite=Strict` and the `Origin` check                                  | [auth.md](auth.md#threats-and-defences)                                                         |
| Injected scripts (XSS)                           | React's escaping, no raw HTML (lint rule), the Content-Security-Policy    | [ADR 0033](adr/0033-security-headers-for-pages.md)                                              |
| Our pages in someone else's frame                | `frame-ancestors 'none'`                                                  | [ADR 0033](adr/0033-security-headers-for-pages.md)                                              |
| SQL injection                                    | parameters only, never text pasted into SQL                               | `*.repository.ts`                                                                               |
| Dangerous files                                  | pictures are decoded and written anew, with limits                        | [ADR 0025](adr/0025-image-upload-through-the-api.md)                                            |
| Personal data in logs                            | ids only; paths without their query; redaction as a backstop              | [auth.md](auth.md#security-events-in-the-logs)                                                  |
| Vulnerable or manipulated packages               | audit in CI and every Monday, a 24-hour wait, actions pinned to commits   | [ADR 0008](adr/0008-dependency-security-updates.md)                                             |

## Limits

A bucket holds so many requests, and fills up again evenly over the time given
([ADR 0031](adr/0031-token-buckets.md)). Over it: `429` with `Retry-After`. The rules are in
`apps/api/src/lib/rate-limit.ts`.

| What                                                                            | Limit          | Per     | Kept in |
| ------------------------------------------------------------------------------- | -------------- | ------- | ------- |
| Any request to the API                                                          | 300 per 15 s   | address | memory  |
| Sign-ins                                                                        | 10 per 15 min  | account | Redis   |
| Sign-ins                                                                        | 50 per 15 min  | address | Redis   |
| Sign-ups                                                                        | 30 per hour    | address | Redis   |
| Changing the password, deleting the account (together)                          | 10 per 15 min  | user    | Redis   |
| Profile, skills, featured repositories, removing the photo or GitHub (together) | 60 per 15 min  | user    | Redis   |
| New posts                                                                       | 10 per 15 min  | user    | Redis   |
| Edited posts                                                                    | 30 per 15 min  | user    | Redis   |
| Comments and replies                                                            | 30 per 15 min  | user    | Redis   |
| Deleted posts and comments (together)                                           | 60 per 15 min  | user    | Redis   |
| Likes and unlikes                                                               | 100 per 15 min | user    | Redis   |
| Follows and unfollows                                                           | 50 per 15 min  | user    | Redis   |
| Pictures                                                                        | 20 per hour    | user    | Redis   |
| Starting to link GitHub                                                         | 10 per 15 min  | user    | Redis   |
| Refreshing from GitHub                                                          | 10 per hour    | user    | Redis   |
| Coming back from GitHub                                                         | 60 per 15 min  | address | memory  |
| Searches                                                                        | 100 per 5 min  | address | Redis   |
| `GET /auth/me`                                                                  | 200 per 15 min | user    | memory  |

Refreshing a session and signing out have only the first rule: refusing them would harm the person, and
each costs a few small queries. Without Redis, its limits are counted in memory. Three more limits are about
capacity: 1 password hash at a time with 50 waiting, 5 uploads, 1 picture processed (each `503`). In front of
all this, Vercel's firewall allows an address 3,000 requests per minute.

## Measured

The reviewer's test of this phase's code against the released API of Phase 11, 2026-12-25. Both built, with 512 MB
of memory and a tenth of a CPU (Render's free plan, imitated on Linux), Node 24, PostgreSQL 16 and Redis on the
same machine. Several values: one per run.

| Test                                                                                              | Phase 11                       | Phase 12                                       |
| ------------------------------------------------------------------------------------------------- | ------------------------------ | ---------------------------------------------- |
| Nobody else there: a visitor's `GET /posts`, median                                               | 4 and 4 ms                     | 4 and 4 ms                                     |
| **One address floods** `GET /posts` for 25 s on 50 connections: the visitor, median               | 346 and 354 ms                 | 150 and 149 ms                                 |
| … answers to the flood                                                                            | 3,403 and 3,132 × `200`        | 800 and 795 × `200`, 14,929 and 16,318 × `429` |
| … written to the log                                                                              | 883 and 813 KiB                | 216 and 216 KiB                                |
| **The same flood past the website,** a new made-up address for every request: the visitor, median | 348, 444 and 454 ms            | 144, 143 and 146 ms                            |
| … answers to the flood                                                                            | 3,012, 2,221 and 2,277 × `200` | 33,587, 27,134 and 24,892 × `403`              |
| **40 sign-ins at once:** failed with `500`                                                        | 3, 9 and 2                     | 0, 0 and 0                                     |
| … all answered after                                                                              | 12.7, 11.7 and 13.2 s          | 13.9, 14.3 and 13.7 s                          |
| … the visitor meanwhile, median                                                                   | 253, 154 and 450 ms            | 50, 49 and 49 ms                               |
| … the visitor meanwhile, slowest                                                                  | 7.7, 10.3 and 9.8 s            | 2.4, 2.4 and 2.3 s                             |
| … memory at most                                                                                  | 193, 194 and 190 MiB           | 160, 160 and 163 MiB                           |
| 60 sign-ins at once, from 60 addresses                                                            | not measured                   | 52 × `401`, 8 × `503`                          |
| 200 wrong sign-ins for one account: Redis commands                                                | 800                            | 64                                             |
| 60 wrong sign-ins while Redis refuses every command: passwords checked                            | 60                             | 10                                             |
| CPU time of one `GET /posts` on a full core, median of 6                                          | 0.33 ms                        | 0.39 ms                                        |

The flood past the website needs `REQUIRE_PROXY_SECRET=true`: with `false` the visitor still waited 452 to 555 ms.
The last row is the price of the gate and the address rule. The browser and the network aren't in these numbers.

## Headers of a page

Set in `apps/web/src/lib/security-headers.ts` for everything but `/api`: Content-Security-Policy, `nosniff`,
Referrer-Policy, Permissions-Policy and Cross-Origin-Opener-Policy. Vercel adds
`Strict-Transport-Security`. **A page that loads something from a new address needs it in that file.** Check in the
browser: DevTools → Network → the page → Headers, and no red line in the Console.

## Deleting an account

Gone at once, in one transaction: the profile, posts, comments, likes, follows, the GitHub snapshot, all
sessions. With them go other people's comments on the person's posts and their replies to the person's
comments. The pictures are deleted at Cloudinary right after, and the cached public pages are expired.

What stays for a while:

- **Neon's restore history:** the database can be set back in time within the plan's window, so the rows exist
  there until it has passed.
- **Render's logs:** they contain the account's id, never the name or the email.
- **Copies in caches:** a picture's address can work for some minutes, browsers keep what they have
  loaded, and search engines forget in their own time.
- **A picture that was being uploaded at that very moment:** up to a day.
- **An access token already issued:** up to 15 minutes, but there is nobody behind it.

## Replacing a secret

Make a new one straight into the clipboard, so that it never shows on the screen (PowerShell):

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_') | Set-Clipboard
```

Paste it, then copy something else. If a secret has leaked, replace it first and look for the cause afterwards.
**Nobody has rehearsed any of these yet.**

| Secret                                            | How                                                                                                                                                                                                                   | What people notice                                        |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `PROXY_SECRET` (Vercel), `PROXY_SECRETS` (Render) | Render: set `PROXY_SECRETS` to `new,old`, Save and deploy. Vercel: change `PROXY_SECRET`, Redeploy. `/api/v1/health` through Vercel still says `edge`. Render: `PROXY_SECRETS` to the new one alone, Save and deploy. | Nothing                                                   |
| `JWT_ACCESS_SECRET` (Render)                      | Paste a new one, Save and deploy.                                                                                                                                                                                     | Open pages say "Please sign in again"; a reload is enough |
| `DATABASE_URL` (Neon)                             | Neon → the role → Reset password. Put the new connection string into Render at once, Save and deploy. Between the two the API can't open new connections.                                                             | Errors for a minute or two                                |
| `REDIS_URL` (Upstash)                             | Upstash → Reset password, then the same as for Neon.                                                                                                                                                                  | Hardly anything: limits are counted in memory meanwhile   |
| `GITHUB_CLIENT_SECRET`                            | GitHub → the OAuth App → Generate a new client secret. Render, Save and deploy. Then delete the old one at GitHub.                                                                                                    | Nothing                                                   |
| `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`     | Cloudinary → API Keys → Generate a new pair. Render, Save and deploy. Then disable the old pair.                                                                                                                      | Nothing                                                   |

To sign everyone out (stolen refresh tokens, say), a new `JWT_ACCESS_SECRET` isn't enough: the sessions are in the
database. In Neon's SQL editor:

```sql
UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL;
```
