# Deployment

DevConnect runs on four managed services, all on free plans: **Vercel** (web app), **Render** (API),
**Neon** (PostgreSQL) and **Upstash** (Redis). This document is the runbook: how each one is set up,
how a change is deployed, and what the deployment smoke test checks and measures.

> **Scope today: the deployment smoke test** (Phase 0, adjustment #4). Only authentication exists,
> and that is the point: it is the part of the app that localhost can't fully test. Phase 16 turns
> this setup into the real pipeline (Docker image, migrations in CI, automatic deploys).

## What runs where

```mermaid
flowchart LR
    B["Browser"] -->|"HTTPS, one origin (vercel.app)"| V["Vercel CDN<br/>static Next.js pages"]
    V -->|"/api/* rewrite (proxy)"| L["Render load balancer"]
    L --> A["Express API<br/>Render free instance, Singapore"]
    A -->|"TLS, sslmode=verify-full"| N[("Neon PostgreSQL 18<br/>AWS Singapore")]
    A -->|"TLS, rediss://"| U[("Upstash Redis<br/>AWS Singapore")]
```

- The browser only ever talks to Vercel. Requests to `/api/*` are forwarded to Render by the rewrite
  in `apps/web/next.config.ts`, so cookies stay first-party and the browser needs no CORS
  ([ADR 0006](adr/0006-auth-tokens-and-api-proxy.md)).
- Every page of the web app is prerendered (`○ Static` in the build output): Vercel serves them from
  its CDN and no serverless function runs yet. The only dynamic traffic is the API, through the
  rewrite.
- API, database and Redis sit in the same region, so the API's queries don't cross an ocean. Neon and
  Render can't change a region after creation.

### The free plans, and the limits that matter here

Checked on 2026-11-30. Free plans change: re-check before relying on a number.

| Service      | What matters for DevConnect                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel Hobby | Waits up to 120 s for a rewrite's destination to start answering, then fails with `ROUTER_EXTERNAL_TARGET_ERROR` ([changelog](https://vercel.com/changelog/cdn-origin-timeout-increased-to-two-minutes), [limits](https://vercel.com/docs/limits)). Sends the visitor's IP in `X-Forwarded-For`, overwriting any value the visitor sent ([request headers](https://vercel.com/docs/headers/request-headers)).           |
| Render Free  | 0.1 CPU, 512 MB ([Blueprint spec](https://render.com/docs/blueprint-spec)). Spins down after 15 minutes without inbound traffic; spinning up takes about a minute, and browsers get a loading page meanwhile. 750 instance-hours per workspace per month. No shell, no one-off jobs, no pre-deploy command; may restart at any time ([free](https://render.com/docs/free), [deploys](https://render.com/docs/deploys)). |
| Neon Free    | Postgres 18, generally available since May 2026 ([changelog](https://neon.com/docs/changelog/2026-05-01)); our migrations need it (`uuidv7()`). 100 CU-hours per project per month, 1 GB of storage per project; scales to zero after 5 idle minutes (can't be turned off) ([free plan](https://neon.com/faqs/free-plan-limits-and-quotas)).                                                                            |
| Upstash Free | 1 database, 500K commands a month, 10 GB bandwidth; `PING` is free ([pricing](https://upstash.com/docs/redis/overall/pricing)). Supports `EXPIRE … NX`, which the rate limiter relies on ([EXPIRE](https://upstash.com/docs/redis/commands/generic/expire)).                                                                                                                                                            |

## Why deploy before the app is finished

Some things can't be tested on localhost, and each is cheaper to discover with one feature than
with fifteen:

- **HTTPS end to end.** `dc_rt` is `Secure` and `SameSite=Strict`; it has to survive Vercel's proxy.
- **The `Origin` header.** The CSRF check needs it to arrive at the API unchanged.
- **The proxy chain.** Rate limits per IP only work if the API finds the visitor's real IP among
  the proxies (`TRUST_PROXY_HOPS`).
- **Production configuration.** A forgotten variable must stop the API, not change its behaviour.
- **The real network.** Latency between browser, Vercel, Render, Neon and Upstash, and free-tier
  cold starts.

## Configuration

### API: `render.yaml`

The Render service is defined in [`render.yaml`](../render.yaml), a Render Blueprint: the settings
are reviewed in pull requests like code, instead of living only in a dashboard. The lines that need
a reason:

| Setting                                    | Why                                                                                                                                                      |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime: node`                            | Render's native Node.js runtime, so no Dockerfile yet (that's Phase 15). The Node version comes from `.nvmrc`.                                           |
| `buildCommand`                             | `corepack pnpm` runs exactly the pnpm in `packageManager` (12.11.2). `--filter @devconnect/api...` installs the API and what it depends on, not Next.js. |
| `startCommand: node … dist/server.js`      | No `pnpm start` wrapper: one process fewer on a 512 MB machine, and Render's `SIGTERM` reaches the API, which then shuts down gracefully.                |
| `healthCheckPath: /api/v1/health`          | Liveness, not readiness: Render restarts instances that fail it, and restarting the API doesn't fix a database outage.                                   |
| `autoDeployTrigger: 'off'`                 | Migrations are applied by hand until Phase 16, so deploys are too: code must never go live before the schema it expects.                                 |
| `JWT_ACCESS_SECRET: generateValue: true`   | Render generates a random 256-bit value: the secret is created where it is used, and nobody needs to see it.                                             |
| `DATABASE_URL`, `REDIS_URL`: `sync: false` | Secrets: typed into the Render Dashboard once, when the Blueprint is first applied. Never in Git.                                                        |
| `SKIP_INSTALL_DEPS: 'true'`                | Our build command is the only installer; Render must not run `npm install` first (npm doesn't understand pnpm's `workspace:` dependencies).              |

### Web app: Vercel project settings

Vercel's settings live in its dashboard for now:

| Setting                        | Value                                                 | Why                                                                                                  |
| ------------------------------ | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Root Directory                 | `apps/web`                                            | The Next.js app inside the monorepo. Vercel installs the whole pnpm workspace, builds only this app. |
| Production branch              | `main`                                                | Vercel's default (the repository's default branch).                                                  |
| Node.js version                | 24.x                                                  | Same major version as `.nvmrc`, CI and the API.                                                      |
| `API_ORIGIN`                   | `https://<api>.onrender.com` (Production and Preview) | Where the rewrite sends `/api/*`. Read at build time; the build fails without an https:// value.     |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1`                                                   | Without it Vercel picks pnpm 9 or 10 from the lockfile version; with it, pnpm 12.11.2.               |

### Environment variables

| Variable                       | Service | Value                                                           | Secret |
| ------------------------------ | ------- | --------------------------------------------------------------- | ------ |
| `NODE_ENV`                     | API     | `production` (render.yaml)                                      | no     |
| `LOG_LEVEL`                    | API     | `info` (render.yaml)                                            | no     |
| `TRUST_PROXY_HOPS`             | API     | measured (check E), then written into render.yaml               | no     |
| `DATABASE_POOL_MAX`            | API     | `10` (render.yaml)                                              | no     |
| `WEB_ORIGIN`                   | API     | the Vercel production URL, e.g. `https://devconnect.vercel.app` | no     |
| `JWT_ACCESS_SECRET`            | API     | generated by Render                                             | yes    |
| `DATABASE_URL`                 | API     | Neon, direct connection, `?sslmode=verify-full`                 | yes    |
| `REDIS_URL`                    | API     | Upstash, `rediss://…`                                           | yes    |
| `PORT`                         | API     | set by Render                                                   | no     |
| `API_ORIGIN`                   | web     | the Render URL, e.g. `https://devconnect-api.onrender.com`      | no     |
| `ENABLE_EXPERIMENTAL_COREPACK` | web     | `1`                                                             | no     |

In production the API refuses to start without `NODE_ENV`, `WEB_ORIGIN` (https:// only) and
`TRUST_PROXY_HOPS`: their local defaults would be wrong there (`apps/api/src/config/env.ts`).

**Secrets** go from the provider's dashboard straight into Render's (the database URL also once
into the migration prompt, step 3), and nowhere else: not in Git, not in chat, not in a file. Each
environment has its own; the local `.env` values never leave your machine.

### Why `sslmode=verify-full` and not Neon's default

Neon's connection strings end in `?sslmode=require&channel_binding=require`. With node-postgres
8.23:

- `sslmode=require` already verifies the certificate (pg treats it as `verify-full`) but prints a
  `SECURITY WARNING`: pg 9 will switch to libpq's meaning, _encrypt but don't check who answers_,
  which allows a man-in-the-middle. Writing `verify-full` keeps today's protection after upgrades.
- `channel_binding=require` is silently ignored: pg only binds the login to the TLS channel when the
  code passes `enableChannelBinding: true`. Leaving it in the URL would suggest a protection we
  don't have (enabling it is a Phase 16 item).

Use the **direct** connection string (host without `-pooler`): the API keeps its own pool, and pg
sends `statement_timeout` at connect time, which a transaction-mode pooler may not accept.

## First-time setup

Do these in order: each step needs a value from the one before. Sign in to every service with
GitHub.

**1. Neon.** Create a project: Postgres **18**, region **AWS Asia Pacific (Singapore)**. In
**Connect**, turn connection pooling off and copy the connection string. Replace everything after
`?` with `sslmode=verify-full`:

```
postgresql://<role>:<password>@<endpoint>.ap-southeast-1.aws.neon.tech/<database>?sslmode=verify-full
```

**2. Upstash.** Create a Redis database: primary region **AWS ap-southeast-1 (Singapore)**, no read
regions, free plan. Copy its `rediss://default:<password>@<name>.upstash.io:6379` URL.

**3. Apply the migrations to Neon**, from your machine (PowerShell, repository root, on an
up-to-date `main` or `develop`: right after a release both hold the same migrations). `Read-Host`
keeps the connection string out of your command history, and `finally` removes it from the
terminal even if the migration fails, so a later `pnpm dev` in that window can't touch production:

```powershell
$env:DATABASE_URL = Read-Host 'Neon connection string'
try { pnpm db:migrate } finally { Remove-Item Env:DATABASE_URL }
```

Expected: `Applied 4 new migration(s); 4 in total.` Never seed production: the seed scripts refuse
any database that isn't on your machine, by design.

**4. Render.** **New → Blueprint**, pick the repository and branch `main`. Render reads
`render.yaml` and asks for `DATABASE_URL` and `REDIS_URL`: paste the values from steps 1 and 2. The
first deploy then **fails on purpose** (check A): `WEB_ORIGIN` doesn't exist yet. Note the
service's URL, `https://<api>.onrender.com`.

**5. Vercel.** **Add New → Project**, import the repository, set Root Directory to `apps/web` and
add `API_ORIGIN` and `ENABLE_EXPERIMENTAL_COREPACK` (table above). Deploy, then check the Node.js
version under **Settings → Build and Deployment**. Under **Domains**, note the production URL,
`https://<web>.vercel.app`, and always test on that one: the per-deployment URLs aren't the origin
the API trusts (and may ask for a Vercel login).

**6. Render again.** **Environment → Add** `WEB_ORIGIN` = the Vercel production URL (exactly
`https://…`, no trailing slash), then **Save and deploy**. The API starts.

## Deploying a change (until Phase 16)

1. Release: pull request `develop` → `main`, **Create a merge commit**.
2. If the release contains migrations, apply them first (step 3 above). They must work with the
   code that is still running ([database.md](database.md#changing-the-schema): expand, then
   contract).
3. Render: **Manual Deploy → Deploy latest commit**. Vercel deploys `main` by itself.

If a deploy misbehaves, Render can roll back to one of the two previous deploys (free plan).

## Smoke-test checks

Run them on the production URLs. In PowerShell, set these first:

```powershell
$web = 'https://<web>.vercel.app'
$api = 'https://<api>.onrender.com'
Set-Content "$env:TEMP\probe.json" '{"email":"probe@example.com","password":"wrong-password-123456"}' -NoNewline -Encoding ascii
```

| #   | What it proves                       | Expected                                                                                         |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| A   | Production config is validated       | Render's first deploy (step 4) fails, and its log names `WEB_ORIGIN` (no secret values printed)  |
| B   | HTTPS cookies survive the proxy      | `dc_rt`: HttpOnly, Secure, SameSite=Strict, Path=/api/v1/auth; `dc_has_session` next to it       |
| C   | `Origin` arrives unchanged           | Signing in on `$web` works; the same request without `Origin` gets `403`                         |
| D   | Vercel doesn't cache API answers     | `cache-control: no-store`; `x-vercel-cache` is not `HIT`                                         |
| E   | The API sees the visitor's IP        | The smallest `TRUST_PROXY_HOPS` whose rate-limit key shows your IP                               |
| F   | What a direct call to Render can do  | Recorded either way: tells whether per-IP limits can be bypassed                                 |
| G   | Rate limiting works on Upstash       | 10 × `401`, then `429`; the key's TTL counts down from 900                                       |
| H   | No internals in error responses      | `400 VALIDATION_ERROR` and `404 NOT_FOUND` as JSON, no stack trace                               |
| I   | Logs are JSON, free of personal data | One JSON object per line with `"env":"production"`; `auth.login_failed` has a `reason`, no email |
| J   | Graceful shutdown                    | On a redeploy, the old instance logs `Shutting down gracefully` with `"signal":"SIGTERM"`        |
| K   | Latency                              | Numbers recorded in the measurements table, not guessed                                          |
| L   | Cold starts                          | Numbers recorded, plus what the browser saw while Render woke up                                 |

How to run each:

- **B.** Sign up on `$web`, then open `$web/api/v1/auth/me` (its 401 doesn't matter) and look at
  DevTools → Application → Cookies: `dc_rt` only shows on pages under its path.
- **C.** Sign in on `$web`. Then, without `Origin`:
  `curl.exe -s -o NUL -w "%{http_code}" -X POST "$web/api/v1/auth/login" -H "Content-Type: application/json" --data-binary "@$env:TEMP\probe.json"`
- **D.** `curl.exe -s -D - -o NUL -X POST "$web/api/v1/auth/refresh" -H "Origin: $web"` prints the
  response headers.
- **E and F.** Procedures below.
- **G.** A second made-up email, so the attempts from E and F don't count: every attempt is a
  `401` until the limit. Afterwards, find the `rl:login-account:…` key in Upstash's **Data Browser**
  and look at its TTL:

  ```powershell
  Set-Content "$env:TEMP\limit.json" '{"email":"limit-test@example.com","password":"wrong-password-123456"}' -NoNewline -Encoding ascii
  foreach ($i in 1..11) { "$i -> " + (curl.exe -s -o NUL -w "%{http_code}" -X POST "$web/api/v1/auth/login" -H "Origin: $web" -H "Content-Type: application/json" --data-binary "@$env:TEMP\limit.json") }
  ```

- **H.** `curl.exe -s -X POST "$web/api/v1/auth/login" -H "Origin: $web" -H "Content-Type: application/json" --data '{'`
  (malformed JSON), then `curl.exe -s "$web/api/v1/nope"`.
- **I and J.** Render → **Logs**, after C, G and any redeploy.

**Check E: finding `TRUST_PROXY_HOPS`.** Express picks the client from `X-Forwarded-For`, counting
`TRUST_PROXY_HOPS` proxies back from the API. Too few, and every visitor shares a proxy's IP (one
person's failed logins rate-limit everyone). Too many, and the API trusts an entry a client wrote
itself (possible whenever Vercel isn't in the path: check F). Vercel overwrites `X-Forwarded-For`,
so through Vercel a too-high value still _looks_ right: the correct value is the **smallest** one
that shows your IP.

1. Your public IP: `curl.exe -s https://api64.ipify.org` (IPv6 if your connection has it).
2. One failed login through Vercel:
   `curl.exe -s -o NUL -w "%{http_code}" -X POST "$web/api/v1/auth/login" -H "Origin: $web" -H "Content-Type: application/json" --data-binary "@$env:TEMP\probe.json"`
3. Upstash → the database → **Data Browser**: the newest key `rl:login-ip:ip:<address>:<window>`
   holds the address the API used.
4. Not your IP? Render → **Environment** → `TRUST_PROXY_HOPS` + 1 → **Save and deploy**, then
   repeat from step 2. The first value that shows your IP is the answer; it then goes into
   `render.yaml`.

**Check F: calling Render directly.** The API is also public at `$api`, without Vercel in front.
Send a made-up address (203.0.113.50 is reserved for documentation) and see what the limiter keys
on:

```powershell
curl.exe -s -o NUL -w "%{http_code}" -X POST "$api/api/v1/auth/login" -H "Origin: $web" -H "X-Forwarded-For: 203.0.113.50" -H "Content-Type: application/json" --data-binary "@$env:TEMP\probe.json"
```

A key `rl:login-ip:ip:203.0.113.50:…` means anyone calling Render directly can pick the IP they're
counted under, so per-IP limits can be bypassed. The per-account limit still holds (it is keyed on
the email). Fixing it means proving that requests come through our proxy; the options are weighed
when rate limiting is reworked (Phase 12) or at deployment (Phase 16).

## Measurements

| Metric                                                                                            | Value          | How                                                                              |
| ------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------- |
| Render build, then deploy (first deploy)                                                          | To be measured | Render → Events                                                                  |
| `TRUST_PROXY_HOPS`                                                                                | To be measured | Check E                                                                          |
| Login, as the API sees it (`POST /api/v1/auth/login → 200 (… ms)`), median of 5                   | To be measured | Render logs. On the laptop, one Argon2 hash took 49.6 ms on a full core          |
| Refresh, as the browser sees it (Waiting for server response), median of 5 reloads                | To be measured | DevTools → Network → `refresh` → Timing. Locally: 25–48 ms                       |
| Refresh, as the API sees it, median of 5                                                          | To be measured | Render logs                                                                      |
| Render cold start: page reload after 16+ idle minutes until `refresh` answers                     | To be measured | DevTools, Preserve log on. Also note the status and whether you stayed signed in |
| Neon wake-up: `Database reachable (… ms)` right after a Render cold start                         | To be measured | Render logs (the API pings the database when it starts)                          |
| Neon warm: `checks.database.latencyMs` from `curl.exe -s "$web/api/v1/health/ready"`, second call | To be measured | curl                                                                             |

What check L watches for: Vercel gives up after 120 s and Render takes about a minute to wake, so a
refresh should succeed, just slowly. If it ever failed _after_ the API had rotated the token, the
browser would keep the old cookie; presenting it again more than 10 s later looks exactly like a
stolen token (`auth.refresh_token_reused`), and the session would be revoked. Look for that event in
the logs after every cold start.

## Known limitations

- **Cold starts.** The first request after 15 idle minutes waits about a minute. Free tier only;
  paid instances don't sleep.
- **Direct access to Render** may let a caller choose the IP its login attempts count against
  (check F).
- **Argon2 on 0.1 CPU.** The hashing parameters were sized for a full core
  ([auth.md](auth.md#what-the-hashing-cost-buys)); on a tenth of one, each login takes longer and
  fewer fit in a second. The parameters stay: they're the OWASP minimum, and the limits keep load in
  check.
- **Manual migrations and deploys,** run from one person's machine. Phase 16 moves both into CI.
- **Preview deployments** use the production API, and their sign-ins get `403`: `WEB_ORIGIN` trusts
  one origin. That's the CSRF check working, not a bug.
- **No channel binding** for the database connection yet (see above).

## Troubleshooting

- **Render build: an error from `corepack`.** Corepack couldn't fetch pnpm. Temporary fallback for
  `buildCommand`: `npm install -g pnpm@12.11.2 && pnpm install --frozen-lockfile --filter @devconnect/api... && pnpm --filter @devconnect/api build`.
- **Deploy fails with `Invalid environment configuration`.** The message names each variable at
  fault. Fix it under **Environment**; the previous deploy keeps serving meanwhile.
- **`SECURITY WARNING: The SSL modes 'prefer', 'require', and 'verify-ca'…` in the logs.**
  `DATABASE_URL` still ends in `sslmode=require`: change it to `sslmode=verify-full`.
- **`function uuidv7() does not exist` while migrating.** The Neon project runs Postgres 17 or
  older. Nothing was changed (migrations run in one transaction); create a Postgres 18 project.
- **`403 FORBIDDEN` when signing in.** `WEB_ORIGIN` must equal the address bar's origin exactly
  (`https://`, no trailing slash, the production domain, not a per-deployment URL).
- **`ROUTER_EXTERNAL_TARGET_ERROR`, or 502/504 from Vercel.** The API didn't answer within 120 s:
  Render → Logs and Events.
- **`/api/v1/health/ready` answers 503.** The API can't reach Neon. Neon suspends a free project
  that used up its monthly compute until the next month: check its dashboard.
- **`relation "users" does not exist`.** The migrations weren't applied to this database (step 3).

## What Phase 16 changes

- The API ships as the Phase 15 Docker image (`runtime: docker` in `render.yaml`).
- A GitHub Actions job applies migrations (expand → contract, guarded by an advisory lock), then
  triggers the deploy; `autoDeployTrigger` becomes `checksPass`.
- `WEB_ORIGIN` and the measured `TRUST_PROXY_HOPS` are written into `render.yaml`.
- Database channel binding, and a decision on direct access to Render (check F).
