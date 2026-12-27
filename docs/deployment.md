# Deployment

DevConnect runs on five managed services, all on free plans: **Vercel** (web app), **Render** (API),
**Neon** (PostgreSQL), **Upstash** (Redis) and, since Phase 10, **Cloudinary** (images). This document is the runbook: how each one is set up,
how a change is deployed, and what the deployment smoke test checks and measures.

> **Scope today: the deployment smoke test** (Phase 0, adjustment #4). Only authentication exists,
> and that is the point: it is the part of the app that localhost can't fully test. Phase 16 turns
> this setup into the real pipeline (Docker image, migrations in CI, automatic deploys).

## What runs where

```mermaid
flowchart LR
    B["Browser"] -->|"HTTPS, one origin (vercel.app)"| V["Vercel CDN<br/>static Next.js pages"]
    V -->|"/api/* rewrite (proxy)"| L["Render load balancer"]
    V -->|"/u/* pages, Server Actions"| F["Vercel Functions, sin1<br/>+ Runtime Cache"]
    F -->|"API_ORIGIN, direct"| L
    L --> A["Express API<br/>Render free instance, Singapore"]
    A -->|"TLS, sslmode=verify-full"| N[("Neon PostgreSQL 18<br/>AWS Singapore")]
    A -->|"TLS, rediss://"| U[("Upstash Redis<br/>AWS Singapore")]
    A -->|"HTTPS, uploads and deletions"| C["Cloudinary"]
    B -->|"HTTPS, images"| C
```

- The browser talks to Vercel, and loads pictures from Cloudinary and GitHub. Requests to `/api/*` are forwarded to Render by the rewrite
  in `apps/web/next.config.ts`, so cookies stay first-party and the browser needs no CORS
  ([ADR 0006](adr/0006-auth-tokens-and-api-proxy.md)).
- Most pages are prerendered (`○ Static` in the build output) and served from Vercel's CDN. Since
  Phase 4, public profiles (`/u/<username>`) and the editor's Server Action run as Vercel
  Functions in `sin1` (Singapore), with the profile data in Vercel's Runtime Cache
  ([Phase 4 release](#phase-4-release)). Browser calls to the API still go through the rewrite.
- API, database and Redis sit in the same region, so the API's queries don't cross an ocean. Neon and
  Render can't change a region after creation.

### The free plans, and the limits that matter here

Checked on 2026-11-30. Free plans change: re-check before relying on a number.

| Service                                      | What matters for DevConnect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel Hobby                                 | Waits up to 120 s for a rewrite's destination to start answering, then fails with `ROUTER_EXTERNAL_TARGET_ERROR` ([changelog](https://vercel.com/changelog/cdn-origin-timeout-increased-to-two-minutes), [limits](https://vercel.com/docs/limits)). Sends the visitor's IP in `X-Forwarded-For`, overwriting any value the visitor sent ([request headers](https://vercel.com/docs/headers/request-headers)).                                                                                                                                                                                                                                                                                                    |
| Render Free                                  | 0.1 CPU, 512 MB ([Blueprint spec](https://render.com/docs/blueprint-spec)). Spins down after 15 minutes without inbound traffic; spinning up takes about a minute (documented; we measured 23.81 s on 2026-12-18), and browsers get a loading page meanwhile. 750 instance-hours per workspace per month. No shell, no one-off jobs, no pre-deploy command; may restart at any time ([free](https://render.com/docs/free), [deploys](https://render.com/docs/deploys)).                                                                                                                                                                                                                                          |
| Neon Free                                    | Postgres 18, generally available since May 2026 ([changelog](https://neon.com/docs/changelog/2026-05-01)); our migrations need it (`uuidv7()`). 100 CU-hours per project per month, 1 GB of storage per project; scales to zero after 5 idle minutes (can't be turned off) ([free plan](https://neon.com/faqs/free-plan-limits-and-quotas)).                                                                                                                                                                                                                                                                                                                                                                     |
| Vercel Hobby, functions (checked 2026-12-18) | Functions run in one region (`regions` in vercel.json); with Fluid compute the default and maximum duration are both 300 s ([region](https://vercel.com/docs/functions/configuring-functions/region), [duration](https://vercel.com/docs/functions/configuring-functions/duration)). Runtime Cache ([docs](https://vercel.com/docs/runtime-cache)): regional; 1M reads and 200K writes a month in 8 KB units, shared by every project of the team; past that, no charge, but the cache "is paused" for the rest of the period. What the app then sees isn't documented: **assumed to behave as cache misses (every visit renders and calls the API); to be confirmed.** Items ≤ 2 MB, ≤ 128 tags of ≤ 256 bytes. |
| Upstash Free                                 | 1 database, 500K commands a month, 10 GB bandwidth; `PING` is free ([pricing](https://upstash.com/docs/redis/overall/pricing)). Supports `EXPIRE … NX`, which the rate limiter relies on ([EXPIRE](https://upstash.com/docs/redis/commands/generic/expire)).                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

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

| Setting                                                                               | Why                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `runtime: node`                                                                       | Render's native Node.js runtime, so no Dockerfile yet (that's Phase 15). The Node version comes from `.nvmrc`.                                                                                                                                                                                                                                                                                               |
| `buildCommand`                                                                        | `corepack pnpm` runs exactly the pnpm in `packageManager` (12.11.2). `--filter @devconnect/api...` installs the API and what it depends on, not Next.js.                                                                                                                                                                                                                                                     |
| `startCommand: node … dist/server.js`                                                 | No `pnpm start` wrapper: one process fewer on a 512 MB machine, and Render's `SIGTERM` reaches the API, which then shuts down gracefully. No `--enable-source-maps`: `server.js` turns them on itself, which starts faster ([ADR 0036](adr/0036-the-api-in-one-file.md)).                                                                                                                                    |
| `healthCheckPath: /api/v1/health`                                                     | Liveness, not readiness: Render restarts instances that fail it, and restarting the API doesn't fix a database outage.                                                                                                                                                                                                                                                                                       |
| `autoDeployTrigger: 'off'`                                                            | Migrations are applied by hand until Phase 16, so deploys are too: code must never go live before the schema it expects. Exception: a push to `main` that changes this service's settings in `render.yaml` deploys at once through the Blueprint sync, whatever `autoDeployTrigger` says; one that leaves the settings as they are, a comment-only change included, doesn't (finding 4, observed both ways). |
| `TRUST_PROXY_HOPS: '4'`                                                               | Measured in check E: Render's internal proxy, Cloudflare, Vercel's proxy, then the visitor ([ADR 0013](adr/0013-client-ip-behind-proxy-chain.md)).                                                                                                                                                                                                                                                           |
| `WEB_ORIGIN`                                                                          | The Vercel production URL. Not a secret, so it is reviewed here like any other setting instead of living only in the Dashboard.                                                                                                                                                                                                                                                                              |
| `JWT_ACCESS_SECRET: generateValue: true`                                              | Render generates a random 256-bit value: the secret is created where it is used, and nobody needs to see it.                                                                                                                                                                                                                                                                                                 |
| `DATABASE_URL`, `REDIS_URL`: `sync: false`                                            | Secrets: typed into the Render Dashboard once, when the Blueprint is first applied. Never in Git.                                                                                                                                                                                                                                                                                                            |
| `GITHUB_CLIENT_ID`                                                                    | The production GitHub OAuth App's client ID (Phase 5). Public: it appears in every authorize URL, so it is reviewed here. A Dashboard copy would be overwritten by the next Blueprint sync.                                                                                                                                                                                                                  |
| `GITHUB_CLIENT_SECRET`: `sync: false`                                                 | The OAuth App's client secret. `sync: false` values are only prompted for when a Blueprint first creates a service, so on this existing service it is added by hand ([Phase 5 release](#phase-5-release), step 3).                                                                                                                                                                                           |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: `sync: false` | The Cloudinary account (Phase 10). Added by hand before the merge, like the GitHub secret ([Phase 10 release](#phase-10-release), step 3).                                                                                                                                                                                                                                                                   |
| `MALLOC_ARENA_MAX: '2'`                                                               | Keeps memory from growing with every uploaded picture; see below.                                                                                                                                                                                                                                                                                                                                            |
| `SKIP_INSTALL_DEPS: 'true'`                                                           | Our build command is the only installer; Render must not run `npm install` first (npm doesn't understand pnpm's `workspace:` dependencies).                                                                                                                                                                                                                                                                  |

**`MALLOC_ARENA_MAX`** is read by Linux's C library, not by our code, so it is in neither `env.ts` nor
`.env.example`. The library keeps freed memory in pools ("arenas") to hand it out again, by default up to 8
per CPU core, and each pool keeps its own. Decoding a picture takes and frees a lot of memory on several
threads, so the pools add up. In the reviewer's tests (Linux, 512 MB, no swap, peak of the whole process)
the API peaked at 292 MB after 60 usual pictures with two pools. Without the setting it was at 480 MB, and
then killed during the next, larger ones ([Measurements](#memory-while-uploading-phase-10)). Render's free
plan has 512 MB.

### Web app: Vercel project settings

Vercel's settings live in its dashboard for now:

| Setting                        | Value                                                   | Why                                                                                                  |
| ------------------------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Root Directory                 | `apps/web`                                              | The Next.js app inside the monorepo. Vercel installs the whole pnpm workspace, builds only this app. |
| Production branch              | `main`                                                  | Vercel's default (the repository's default branch).                                                  |
| Node.js version                | 24.x                                                    | Same major version as `.nvmrc`, CI and the API.                                                      |
| `API_ORIGIN`                   | `https://<api>.onrender.com` (Production and Preview)   | Where the rewrite sends `/api/*`. Read at build time; the build fails without an https:// value.     |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1`                                                     | Without it Vercel picks pnpm 9 or 10 from the lockfile version; with it, pnpm 12.11.2.               |
| Function region                | `sin1`, from `apps/web/vercel.json` (not the dashboard) | Next to Render and Neon. Hobby allows one region; the default would be `iad1` (Washington, D.C.).    |

### Cloudinary: account settings

They live in Cloudinary's dashboard, under Settings → Security:

| Setting                              | Value   | Why                                                                                               |
| ------------------------------------ | ------- | ------------------------------------------------------------------------------------------------- |
| Strict transformations               | Enabled | Only the sizes made at upload are delivered. Otherwise anyone can order others at our cost.       |
| Allowed strict referral domains      | empty   | Pages on a domain listed here could order any size.                                               |
| Restricted image types → Fetched URL | ticked  | Our cloud name is public. Otherwise anyone can use it to fetch other sites' pictures at our cost. |

### Environment variables

| Variable                                      | Service | Value                                                                                                    | Secret |
| --------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------- | ------ |
| `NODE_ENV`                                    | API     | `production` (render.yaml)                                                                               | no     |
| `LOG_LEVEL`                                   | API     | `info` (render.yaml)                                                                                     | no     |
| `TRUST_PROXY_HOPS`                            | API     | `4` (render.yaml; measured in check E)                                                                   | no     |
| `DATABASE_POOL_MAX`                           | API     | `10` (render.yaml)                                                                                       | no     |
| `WEB_ORIGIN`                                  | API     | `https://dev-connect.vercel.app` (render.yaml)                                                           | no     |
| `JWT_ACCESS_SECRET`                           | API     | generated by Render                                                                                      | yes    |
| `DATABASE_URL`                                | API     | Neon, direct connection, `?sslmode=verify-full`                                                          | yes    |
| `REDIS_URL`                                   | API     | Upstash, `rediss://…`                                                                                    | yes    |
| `GITHUB_CLIENT_ID`                            | API     | the production OAuth App's client ID (render.yaml)                                                       | no     |
| `GITHUB_CLIENT_SECRET`                        | API     | the production OAuth App's client secret (Dashboard)                                                     | yes    |
| `CLOUDINARY_CLOUD_NAME`                       | API     | the Cloudinary account's cloud name (Dashboard); public, it is in every image address                    | no     |
| `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | API     | the account's API key pair (Dashboard)                                                                   | yes    |
| `CLOUDINARY_API_URL`                          | API     | not set: default `https://api.cloudinary.com` (tests only point it at a fake)                            | no     |
| `PWNED_PASSWORDS_URL`                         | API     | not set: default `https://api.pwnedpasswords.com` (tests only point it at a fake)                        | no     |
| `PROXY_SECRETS`                               | API     | the same secret as `PROXY_SECRET` (Dashboard); two, separated by a comma, while replacing it             | yes    |
| `REQUIRE_PROXY_SECRET`                        | API     | `true` (Dashboard), set only after the web app sends the secret ([Phase 12 release](#phase-12-release))  | no     |
| `MALLOC_ARENA_MAX`                            | API     | `2` (render.yaml)                                                                                        | no     |
| `GITHUB_OAUTH_URL`, `GITHUB_API_URL`          | API     | not set: default `https://github.com`, `https://api.github.com` (tests only point them at a fake GitHub) | no     |
| `PORT`                                        | API     | set by Render                                                                                            | no     |
| `API_ORIGIN`                                  | web     | the Render URL, e.g. `https://devconnect-api.onrender.com`                                               | no     |
| `PROXY_SECRET`                                | web     | 32 random bytes, Production and Preview ([ADR 0032](adr/0032-prove-requests-come-through-vercel.md))     | yes    |
| `ENABLE_EXPERIMENTAL_COREPACK`                | web     | `1`                                                                                                      | no     |

In production the API refuses to start without `NODE_ENV`, `WEB_ORIGIN` (https:// only) and
`TRUST_PROXY_HOPS`: their local defaults would be wrong there. It also refuses a `DATABASE_URL`
that doesn't use `sslmode=verify-full` and a `REDIS_URL` that isn't `rediss://`, so a connection
string without verified TLS stops the deploy instead of failing at the first query. The error names
the variable, never its value (`apps/api/src/config/env.ts`). Since Phase 5 it also refuses to
start without `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` ("Set GITHUB_CLIENT_SECRET in
production: GitHub linking needs the production OAuth App"), and with `GITHUB_OAUTH_URL` or
`GITHUB_API_URL` set to anything but their defaults. Outside production the two client variables
are both-or-neither. Since Phase 10 the three `CLOUDINARY_…` values follow the same rules: required in
production, all or none elsewhere, and `CLOUDINARY_API_URL` can't be changed in production. Since Phase 12
the same goes for `PWNED_PASSWORDS_URL`; a secret in `PROXY_SECRETS` needs 32 characters or more, and
`REQUIRE_PROXY_SECRET=true` without one refuses to start. How to replace a secret:
[security.md](security.md#replacing-a-secret).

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

**1. Neon.** Create a project: Postgres **18**, region **AWS Asia Pacific (Singapore)**. Neon offers
add-ons and an "agent prompt": choose **Just Postgres**, and never paste that prompt into Claude
Code (it writes the connection string into `.env`). In **Connect**, turn connection pooling off and
copy the connection string. Replace everything after `?` with `sslmode=verify-full` (the API
refuses to start in production without it):

```
postgresql://<role>:<password>@<endpoint>.ap-southeast-1.aws.neon.tech/<database>?sslmode=verify-full
```

**2. Upstash.** Create a Redis database: primary region **AWS ap-southeast-1 (Singapore)**, no read
regions, free plan. Copy its `rediss://default:<password>@<name>.upstash.io:6379` URL. Upstash
also shows `redis-cli --tls -u redis://…`: the API needs the URL alone, as `rediss://` (it refuses
`redis://` in production).

**3. Apply the migrations to Neon**, from your machine (PowerShell, repository root, on an
up-to-date `main` or `develop`: right after a release both hold the same migrations). Paste Neon's
connection string as it is: the input is hidden and stays out of your command history, the script
replaces everything after `?` with `sslmode=verify-full` (no hand editing), and `Remove-Variable`
plus `finally` remove it from the terminal even if the migration fails, so a later `pnpm dev` in
that window can't touch production. If the website is running already, first open
`https://<web>.vercel.app/api/v1/health/ready` and wait for its answer: it wakes Neon up.

```powershell
$neon = [Net.NetworkCredential]::new('', (Read-Host 'Neon connection string' -AsSecureString)).Password
$env:DATABASE_URL = ($neon -replace '\?.*$', '') + '?sslmode=verify-full'
Remove-Variable neon
try { pnpm db:migrate } finally { Remove-Item Env:DATABASE_URL }
```

Expected: `Applied 4 new migration(s); 4 in total.` Never seed production: the seed scripts refuse
any database that isn't on your machine, by design.

**4. Render.** **New → Blueprint** (not the individual service cards), pick the repository and
branch `main`. Render reads `render.yaml` and asks for `DATABASE_URL` and `REDIS_URL`: paste the
values from steps 1 and 2. `render.yaml` already carries `WEB_ORIGIN` and `TRUST_PROXY_HOPS`, so
the first deploy starts the API. Note the service's URL, `https://<api>.onrender.com`.

> **Check A, the first time.** On 2026-12-17 `render.yaml` didn't hold `WEB_ORIGIN` yet, so the
> first deploy failed on purpose and its log named the variable: that was check A. A fresh setup
> no longer repeats it. The startup validation behind it stays covered by
> `apps/api/src/config/env.test.ts`, which runs on every CI run, so check A's evidence doesn't
> depend on a first deploy failing.

**5. Vercel.** **Add New → Project**, import the repository, set Root Directory to `apps/web` and
add `API_ORIGIN` and `ENABLE_EXPERIMENTAL_COREPACK` (table above). The project's name becomes the
production domain (`<name>.vercel.app`), so choose it with that in mind. Deploy, then check the
Node.js version under **Settings → Build and Deployment**. Under **Domains**, note the production
URL, `https://<web>.vercel.app`, and always test on that one: the per-deployment URLs aren't the
origin the API trusts (and may ask for a Vercel login).

**6. Only if the Vercel domain differs from `render.yaml`.** Change `WEB_ORIGIN` in `render.yaml`
(exactly `https://…`, no trailing slash) in a pull request; Render re-applies the file once it is
on `main`. Changing it only in the Dashboard would be undone the next time `render.yaml` changes.

Notes on Render's Dashboard (also used by check E):

- The **Environment** page is in the service's menu; a promo card can hide it.
- **Save and deploy** is behind the arrow next to **Save only**. Environment Groups aren't needed.
- In masked value fields Ctrl+A may not select the old value: reveal the value and check its
  ending before saving.

## Deploying a change (until Phase 16)

Feature and fix pull requests target `develop`; only a release targets `main`. Check the base
branch before creating a pull request: anything merged into `main`, a revert included, is a
release.

1. If the release contains migrations, open `/api/v1/health/ready` on the website first and wait for its
   answer (it wakes Render and Neon up), then apply them **before merging** (step 3 above). They must
   work with the code that is still running anyway
   ([database.md](database.md#changing-the-schema): expand, then contract), and a release that
   changes this service's settings in `render.yaml` deploys the moment it lands on `main` (Blueprint
   sync, finding 4), so there may be no later moment to apply them.
2. Release: pull request `develop` → `main`, **Create a merge commit**. **Never squash-merge a
   release**: squashing copies `develop`'s changes into one new commit, so `main`'s history no
   longer contains `develop`'s commits and the next release hits conflicts. If it happens, merge
   `main` back into `develop` through a pull request with **Create a merge commit**; it changes no
   files (2026-12-18: release #20 was squashed, #21 fixed it).
3. Render: if the release changed `render.yaml` settings, check **Events** for the deploy Render
   has already started. Otherwise, **only after GitHub shows the pull request merged**, start
   **Manual Deploy → Deploy latest commit**, then check that the deploy log's
   `Checking out commit …` line names the release's merge commit. A deploy started before the merge
   builds the previous `main` (this happened in the Phase 4 release). Vercel deploys `main` by
   itself.

If a deploy misbehaves, Render can roll back to one of the two previous deploys (free plan).

## Phase 4 release

Phase 4 adds the first Vercel Functions (the profile page and its Server Action), the `sin1` region
and migration 0004. In this order:

**1. Pre-check on Neon (read-only).** Migration 0004 adds two `CHECK`s on `profiles.social_links`; if
any existing row broke them, the migration would fail. In the Neon console's **SQL Editor**
(production branch), run:

```sql
SELECT count(*) AS breaking_rows
  FROM profiles
 WHERE NOT (
         CASE WHEN jsonb_typeof(social_links) = 'object'
              THEN (social_links - array['github','linkedin','x','website']) = '{}'::jsonb
                   AND NOT jsonb_path_exists(social_links,
                         '$.* ? (@.type() != "string" || !(@ starts with "https://"))')
              ELSE false END);
```

Expected: `0` (nothing has written social links in production yet). Anything else: stop; don't
migrate.

**2. Migrate Neon** from an up-to-date `develop` checkout, exactly as in
[First-time setup, step 3](#first-time-setup). Expected: `Applied 1 new migration(s); 5 in total.`
The running API (Phase 3 code) never writes `social_links`, so it keeps working.

**3. Release:** pull request `develop` → `main`, **Create a merge commit**. Vercel deploys `main` by
itself; `render.yaml` hasn't changed, so on Render start **Manual Deploy → Deploy latest commit**
as soon as GitHub shows the pull request merged, not before. Then check that the deploy log's
`Checking out commit …` line names the release's merge commit.

What happened on 2026-12-18: a Manual Deploy started 30 s before the merge (PR #17, merged 15:46:34
IST, `main` 5d3e6d1) checked out the previous `main` (a5efe9d) and went live at 15:46:41 with the
old API. The correct deploy (5d3e6d1) started at 15:50:36 and was live at 15:51:17; in between, the
new web app met the old API, the situation the next paragraph warns about.

**Don't open any `/u/…` page until Render shows the new deploy as live.** Until then the new web app
asks the old API, which has no `/users` route: it answers `404`, and the page caches that as "not
found" for a few minutes (`cacheLife('minutes')`). If a profile was opened too early anyway, saving
that profile in the editor refreshes it at once; otherwise wait a few minutes.

**4. Check the region** with a request that certainly runs a function: the editor's Server Action.
In Chrome DevTools → **Network**, save a section at `/settings/profile` and open the `POST` request
to `/settings/profile`. Its response headers should show `X-Vercel-Id: <edge>::sin1::…` (the part
after the first `::` is the function's region) and `X-Action-Revalidated: 1` (the action ran
`updateTag`). If the region is `iad1`, stop and report before changing anything in the dashboard.

Don't use curl on `/u/…` for this: a page the CDN already holds is served without running a
function, and its `X-Vercel-Id` then shows only the edge (`bom1::<id>`), with no function region.
Observed on 2026-12-18: the Server Action answered with `X-Vercel-Id: bom1::sin1::…`,
`X-Action-Revalidated: 1` and `X-Vercel-Cache: BYPASS`, which confirms that
`apps/web/vercel.json` is read from the Root Directory.

**5. Check the page.** Sign in, fill in part of your profile at `/settings/profile`, open
`/u/<your username>`: the change shows on the first load. Then time the page from outside:

```powershell
$web = 'https://<web>.vercel.app'
# six requests to an existing profile
1..6 | ForEach-Object { curl.exe -s -o NUL -w "%{http_code} ttfb=%{time_starttransfer} total=%{time_total}`n" "$web/u/<username>" }
# an unknown name: 200 with noindex (see below), not 404
curl.exe -s "$web/u/no-such-developer-xyz" | Select-String 'noindex' -Quiet
```

What these numbers are: **CDN delivery of this page**, not a data-cache miss or hit. The CDN
serves the stored page (its response's `X-Vercel-Id` shows only the edge, e.g. `bom1::<id>`), so
no function runs and the Runtime Cache isn't consulted. The first request after a deploy isn't a
miss either for the same reason. The function-side miss and hit times come from Vercel's logs
(Phase 13). `Select-String -Quiet` prints `True` when the page contains `noindex` and **nothing**
otherwise (not `False`).

Record the numbers in [Measurements](#measurements).

### How the profile page is served

- `/u/<username>` is a partial prerender (`◐` in the build output): a static shell from the CDN, and
  the profile streamed into it by a Vercel Function in `sin1`, next to Render and Neon. In `iad1`
  (Vercel's default) every uncached render and every Server Action would cross the Pacific to the
  API and back.
- The profile data is cached with `'use cache: remote'`, which on Vercel is the **Runtime Cache**
  ([ADR 0014](adr/0014-public-profile-rendering-and-caching.md)): regional, shared by all
  instances, separate for preview and production, emptied for a new deployment (the build id is in
  the key). A saved profile expires its entry at once (`updateTag`); otherwise, since
  Phase 8, it has the `'frequent'` lifetime of the post pages: refreshed in the background once it is
  60 s old, dropped after a week unused. It was `'days'` until the page showed counts that other
  people's follows change. A missing profile stays `'minutes'`.
- **Counts, Follow and "Follows you" (Phase 8).** The cached HTML holds the counts only, the same for
  everyone. A signed-in viewer's browser asks `GET /users/me/follow-states` once per profile (or per
  loaded page of a list) and lays the live answer over it
  ([ADR 0023](adr/0023-follows.md)). A follow expires no tag.
- `/u/<username>/followers` and `/following` take their heading from the same cached profile; the
  browser fetches the rows from the API, uncached.
- Status codes: once the shell has been sent, the status is already `200`. An unknown name gets
  `200` with `<meta name="robots" content="noindex">`; a name with capitals gets a `200` page that
  redirects with `<meta http-equiv="refresh">`. Measured locally on `next start` (2026-12-18) for
  a browser, `Googlebot/2.1` and `facebookexternalhit/1.1` alike.
- The function calls the API directly at `API_ORIGIN`, not through the `/api` rewrite. Those calls
  carry no `X-Forwarded-For` from a visitor, so the API's `req.ip` for them is a Vercel egress
  address. They carry our secret instead (`x-devconnect-via: web:…`), and the address rule doesn't count
  them ([ADR 0032](adr/0032-prove-requests-come-through-vercel.md)).

### How the post pages are served

`/p/<id>` and `/explore` work like the profile page: a static shell from the CDN, with the
posts streamed in by the `sin1` function from the remote cache (Runtime Cache on Vercel). Only
first pages are cached; "Load more" asks the API from the browser. `/u/<username>` streams its
Posts section separately, so a new post never expires the profile.

| Cached read (`apps/web/src/lib/server/`)          | Tags                                                        | Lifetime                                  |
| ------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------- |
| One post (`/p/<id>`)                              | `post:<id>`, then `author:<username>` once it is fetched    | `'frequent'`; a missing post `'minutes'`  |
| Its first page of comments (`/p/<id>`, Phase 7)   | `comments:<id>`, then `author:<username>` of each commenter | `'frequent'`; a missing post `'minutes'`  |
| An author's first page (`/u/<username>`)          | `user-posts:<username>`, `author:<username>`                | `'frequent'`; an unknown name `'minutes'` |
| Latest posts (`/explore`, below an empty `/feed`) | `latest-posts`, then `author:<username>` of each author     | `'frequent'`                              |

**`/feed` is private (Phase 9, [ADR 0024](adr/0024-feed.md)).** The browser fetches it from
`GET /feed` with the access token, and the answer is `no-store`: it is never in the HTML or in the
remote cache. The only cached part of the page is the list of everyone's latest posts, shown when the
feed is empty. The server can't know whether it is, so every visit reads that entry.

`'frequent'` is a named profile in `apps/web/next.config.ts` (Phase 7): refreshed in the background
once it is 60 s old, served stale for up to 5 minutes, kept a week. Every cached post page now shows
counts that other people change (likes, comments), so none can be kept for days any more; the week
means that after a quiet night a cached copy is still served at once while the API wakes up.

**Counts and your own likes on cached pages (Phase 7).** A like changes no cached page and expires
no tag: the cached counts are up to about a minute old for everyone. A signed-in viewer's browser
asks `GET /users/me/post-states` for the posts on screen (one request per loaded page of up to 20)
and lays the live counts and their own likes over the cached ones
([ADR 0021](adr/0021-likes-and-counts-on-cached-pages.md)). Signed-out visitors see the cached
counts. The comments section streams separately from the post, with its own error boundary, so a
failing comments read leaves the post on screen with a Retry button.

Two Server Actions expire tags right after the author's own change, after checking with the API
whose token it is ([auth.md](auth.md#the-access-token-in-a-server-action-phase-4)):

- `refreshPostPages(token, postId)`, after a create, edit or delete: refuses someone else's post
  (it asks `GET /posts/:id`), then expires `post:<id>`, `user-posts:<me>` and `latest-posts`.
- `refreshComments(token, postId)`, after the caller's own comment, reply or delete (Phase 7):
  checks the token is a live account's, then expires `comments:<id>`, so a reload shows the change.
  It doesn't ask whose comment it was: any signed-in user may expire any post's comments (known
  limitation below). `refreshPostPages` also expires `comments:<id>` when the post is gone.
- `refreshPublicProfile(token)`, after a profile save: also expires `author:<me>` (every cached
  post page and list that shows the author's name) and `latest-posts`, so a new name shows
  everywhere at once.

`/explore` and `/feed` have no URL parameter, so without care Next would render them at build
time, calling the API from the build. `await io()` before the cached read keeps the posts out of
the build: the shell holds the loading text, and the read runs per request.

## Phase 5 release

Phase 5 adds GitHub account linking ([auth.md](auth.md#github-account-linking),
[ADR 0017](adr/0017-github-account-linking.md), [ADR 0018](adr/0018-github-repo-snapshot-refresh.md)),
migration 0005, and two variables: `GITHUB_CLIENT_ID` in `render.yaml` and `GITHUB_CLIENT_SECRET`
in the Dashboard. Because `render.yaml` changes, **the merge itself deploys the API** (Blueprint
sync, finding 4): the migration and the secret must be in place before it. In this order:

**1. The production OAuth App** (done on 2026-12-18; for a new environment, repeat). On GitHub →
Settings → Developer settings → OAuth Apps → **New OAuth App**:

| Field              | Value                                                                    |
| ------------------ | ------------------------------------------------------------------------ |
| Homepage URL       | `https://dev-connect.vercel.app`                                         |
| Redirect URIs      | exactly one: `https://dev-connect.vercel.app/api/v1/github/callback`     |
| Wildcard matching  | **off** for that Redirect URI, so GitHub accepts only this exact address |
| Enable Device Flow | unchecked                                                                |

GitHub's form lists up to 10 Redirect URIs, each with its own wildcard option; we use one. The
client ID goes into `render.yaml` (`GITHUB_CLIENT_ID`, through a reviewed pull request). Don't
generate the client secret yet: step 3.

**2. Pre-check, then migrate Neon.** Migration 0005 adds four length `CHECK`s on the GitHub tables;
any existing row that broke them would fail it. In the Neon console's **SQL Editor** (production
branch), read-only:

```sql
SELECT (SELECT count(*) FROM github_repositories
         WHERE NOT (char_length(name) BETWEEN 1 AND 100)
            OR char_length(description) > 300
            OR char_length(language) > 50) AS bad_repos,
       (SELECT count(*) FROM github_accounts
         WHERE char_length(repos_etag) > 200) AS bad_accounts;
```

Expected: `0 | 0` (nothing has written these tables in production yet). Anything else: stop; don't
migrate. Then migrate from an up-to-date `develop` checkout as in
[First-time setup, step 3](#first-time-setup). Expected:
`Applied 1 new migration(s); 6 in total.` The running Phase 4 API never touches these tables.

**3. The client secret, straight into Render.** On the OAuth App's page, **Generate a new client
secret**, copy it, and in Render → `devconnect-api` → **Environment** add `GITHUB_CLIENT_SECRET`
with that value, then **Save only** (not Save and deploy: the running Phase 4 API would ignore it,
and the deploy belongs to step 4). The secret goes from GitHub's page to Render's and nowhere else:
not into Git, chat or a file. Don't add `GITHUB_CLIENT_ID` in the Dashboard: it comes from
`render.yaml`.

**4. Release:** pull request `develop` → `main`, **Create a merge commit**, never a squash merge
([Deploying a change](#deploying-a-change-until-phase-16), step 2). `render.yaml`'s settings
changed, so Render's Blueprint sync deploys at once, with the client ID from the file and the
secret from step 3. **Don't** start a Manual Deploy; in Render → **Events**, check that the deploy
names the release's merge commit.

If step 3 was missed, the new deploy refuses to start, its log says
`Set GITHUB_CLIENT_SECRET in production: GitHub linking needs the production OAuth App`, and the
previous deploy keeps serving. Add the secret, then **Save and deploy**.

**5. Vercel** deploys `main` by itself. Until Render shows the new deploy as live, the new editor's
GitHub section can't load (the old API has no `/users/me/github`: it shows "couldn't be loaded");
public profiles keep working (the shared schema reads a missing `github` as `null`). Wait for
Render before checking anything.

**6. Check, on production:**

1. `/settings/profile` → GitHub → **Link GitHub account**, approve with your own account: you come
   back to the editor with "GitHub account linked", and the address has no `?github=`.
2. Render logs: `GET /api/v1/github/callback → 303 (… ms)` with **no query string**, then
   `github.sync` (`trigger: "link"`) and `github.linked`. No `github.grant_revoke_failed`.
3. github.com/settings/applications → **Authorized OAuth Apps**: DevConnect is **not** listed (the
   grant was deleted right after linking). Developer settings → OAuth Apps lists the app because
   you own it; that's a different page.
4. **Refresh repositories** twice, a few seconds apart: two `github.sync` lines, `result: "ok"` or
   `"not_modified"`, then `"not_modified"`. Record `durationMs` and `rateLimitRemaining` in
   [Measurements](#measurements).
5. Feature a few repositories, open `/u/<your username>`: the "Verified via GitHub" section shows
   them first.
6. **Unlink**, then open `/u/<your username>` again: the section is gone.

**Results (2026-12-19).**

- Linking worked, which also proves the production Redirect URI and the `dc_gh_link` cookie
  through Vercel's rewrite.
- The callback's access log line had no query string.
- DevConnect wasn't under **Authorized OAuth Apps** afterwards.
- An unsaved featured tick survived **Refresh repositories**.
- Featured repositories showed first on `/u/riya06`.
- **Unlink** removed the section.
- Durations and rate-limit numbers: [Measurements](#measurements).

### Behaviour when something is down

| Down              | Effect                                                                                                                                                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Redis             | Starting a link answers `503` (the attempt can't be stored); a callback ends in `?github=error`; Refresh answers `503` (the lock can't be taken: fail closed, no duplicate GitHub calls). Rate limits fail open as before. |
| Cloudinary        | Uploads answer `503` and the text of a post is kept; pictures don't load. Deleting posts and photos works, and the files are deleted later.                                                                                |
| GitHub            | Linking ends in `?github=error`; Refresh answers `502` and records the failure on the account; profiles keep showing the last snapshot.                                                                                    |
| GitHub rate limit | Refresh answers `503` with `Retry-After`. The app has 5,000 requests an hour; a `304` doesn't use one (measured locally, below).                                                                                           |

## Phase 6 release

Phase 6 adds posts ([api.md](api.md#posts), [ADR 0019](adr/0019-post-content-format-and-rendering.md),
[ADR 0020](adr/0020-post-editing-with-a-version-precondition.md)) and migration 0006. No new
variable, and `render.yaml` doesn't change, so **the merge doesn't deploy the API by itself**:
Render needs a Manual Deploy. In this order:

**1. Pre-check Neon** (SQL Editor, production branch, read-only). Migration 0006 adds a `CHECK` on
`posts.content`; an existing row that broke it would fail the migration:

```sql
SELECT count(*) AS posts,
       count(*) FILTER (WHERE content ~ '[\u0001-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]') AS breaking_rows
  FROM posts;
```

Expected: `0 | 0` (no API wrote posts before Phase 6). Anything else: stop; don't migrate.

**2. Migrate Neon** from an up-to-date `develop` checkout, as in
[First-time setup, step 3](#first-time-setup). Expected: `Applied 1 new migration(s); 7 in total.`
The running Phase 5 API never writes posts.

**3. Release:** pull request `develop` → `main`, **Create a merge commit**.

**4. Render: Manual Deploy**, only after GitHub shows the merge. Check that the deploy log's
`Checking out commit …` names the merge commit.

**5. Vercel** deploys `main` by itself. **Open no `/explore`, `/p/…` or `/u/…` page until Render's
new deploy is live:** the old API answers `404` to the new routes, and the web app would cache that
as "not found" or an empty Posts section for minutes (a new Vercel deployment starts with an
empty cache, so only visits after it count).

**6. Check, on production:**

1. `/feed` → write a post with a code block: "Posted.", and it is at the top at once; open
   `/explore`, `/u/<you>` and the post's `/p/<id>`: it is there on each, without waiting.
2. Edit it: the "edited" marker appears. Open the same post in a second tab, edit and save in the
   first, then save in the second: "This post was changed in another tab" with **Reload post**.
3. Delete it (two steps) on its `/p/<id>` page: you land on your profile with "Post deleted.", the
   post isn't listed, and the address has no `?deleted=`. Opening the old `/p/<id>` shows "This post
   doesn't exist".
4. Render logs: `post.created`, `post.edited`, `post.edit_conflict`, `post.deleted` with ids and
   lengths, and no post text.
5. In the browser's network panel, the Server Action's response carries `X-Action-Revalidated: 1`.
6. Change your display name in `/settings/profile`, then reload one of your `/p/<id>` pages: the
   new name shows at once.

Record what you saw, and any timings, in [Measurements](#measurements).

**Results (2026-12-23).** Source: Render's logs and the browser, read by Sarthak and his reviewer
(measured, not invented).

- Release: the Neon pre-check gave `0 | 0`; migrated at 14:46:34 IST, "Applied 1 new
  migration(s); 7 in total."; release #24 merged with a merge commit at 14:55:34 IST; the Render
  Manual Deploy started after the merge, checked out `0b79394`, logged "Database reachable
  (602 ms)", and was live at 14:57:22 IST; `dist/server.js` 145.1 kB.
- Checks 1–3 passed (16:25–16:32 IST, account `riya06`): "Posted.", and the post on `/feed`,
  `/explore`, `/u/riya06` and `/p/<id>` at once; the "edited" marker; a save from a second, stale
  tab showed "This post was changed in another tab" with **Reload post**, which loaded the other
  tab's text; Delete on `/p/<id>` landed on the profile with "Post deleted.", without `?deleted=`
  in the address; the old `/p/<id>` showed "This post doesn't exist".
- Check 4, partly: `post.created` and `post.edited` lines carried ids and lengths (`changed: false`
  for a no-op save), deletes answered `204`, and no log line had post text (earlier test runs that
  day). The 409 run's log lines weren't read, so `post.edit_conflict` wasn't seen on production.
- Checks 5 and 6: not done.
- API durations: [Measurements](#measurements).

## Phase 7 release

Phase 7 adds likes and comments ([api.md](api.md#likes-and-viewer-state),
[ADR 0021](adr/0021-likes-and-counts-on-cached-pages.md), [ADR 0022](adr/0022-comments.md)) and
migration 0007. No new variable, and `render.yaml` doesn't change, so **the merge doesn't deploy
the API by itself**: Render needs a Manual Deploy. In this order:

**1. Pre-check Neon** (SQL Editor, production branch, read-only). Migration 0007 adds a `CHECK` on
`comments.content`; an existing row that broke it would fail the migration:

```sql
SELECT count(*) AS comments,
       count(*) FILTER (WHERE content ~ '[\u0001-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]') AS breaking_rows
  FROM comments;
```

Expected: `0 | 0` (no API wrote comments before Phase 7). Anything else: stop; don't migrate.

**2. Migrate Neon** from an up-to-date `develop` checkout, as in
[First-time setup, step 3](#first-time-setup). Expected: `Applied 1 new migration(s); 8 in total.`
The running Phase 6 API never writes comments.

**3. Release:** pull request `develop` → `main`, **Create a merge commit**.

**4. Render: Manual Deploy**, only after GitHub shows the merge. Check that the deploy log's
`Checking out commit …` names the merge commit.

**5. Vercel** deploys `main` by itself. **Open no `/p/…`, `/explore`, `/feed` or `/u/…` page until
Render's new deploy is live:** the old API answers `404` to the new routes, and a post page would cache its comments as "not found" for minutes.

**6. Check, on production** (account `riya06`, plus a second account for check 4):

1. `/explore`: like a post, then unlike it; double-click Like fast: the button ends where the last
   click left it. Reload: your like and the count are still right.
2. Open a post: "Sign in to comment" when signed out; signed in, write a comment with a code block:
   "Comment posted.", and it is at the top at once. Reload: it is still there.
3. Reply to it: the replies open and the reply is at the end. Delete the comment: "Its 1 reply goes
   too.", then "Comment deleted.", and the count drops by 2.
4. As the second account, comment on `riya06`'s post; as `riya06`, delete that comment (the post's
   author may).
5. Render logs: `post.liked`, `post.unliked`, `comment.created`, `comment.deleted` (with
   `byPostAuthor: true` for check 4), with ids and lengths, and no comment text.

Record what you saw, and any timings, in [Measurements](#measurements).

**Results (2026-12-23).** Source: Render's logs and the browser, read by Sarthak and his reviewer
(measured, not invented).

- Release: the Neon pre-check gave `0 | 0` (18:57 IST); "Applied 1 new migration(s); 8 in total.";
  release #26 merged with a merge commit at 19:01:42 IST (`main` `fc4ef57`); the Render Manual
  Deploy started at 19:11:29 IST, checked out `fc4ef57`, built `dist/server.js` 158.9 kB, logged
  "Database reachable (616 ms)" and was live at 19:12:20 IST. The deploy took 49.9 s, about 11 s of
  it between "Running 'node …'" and "listening".
- A page that lists posts (`/explore` or `/feed`) was opened at 19:09:58 IST, before the new API was
  live. Harmless this time (the list endpoint didn't change, and production had no posts), but it's
  exactly what step 5 warns about.
- The checks ran 19:18–19:21 IST, account `riya06`, on a test post deleted afterwards.
- Check 1 passed: like, unlike; a fast double click sent PUT then DELETE and ended unliked; a triple
  click sent PUT, DELETE, PUT one after another and ended liked; a reload kept the like.
- Check 2 passed: a comment with a code block showed "Comment posted.", on top, and was still there
  after a reload; signed out: "Sign in to comment" and "No comments yet."
- Check 3 passed: the reply at the end of the opened replies; "Its 1 reply goes too."; "Comment
  deleted."; the count went from 2 to 0.
- Check 4: not done, no second account was at hand. Covered by the integration tests and the local
  browser pass, whose log showed `byPostAuthor: true`.
- Check 5 passed: `post.liked`, `post.unliked`, `comment.created` and `comment.deleted` with ids and
  lengths, no comment text.
- API durations: [Measurements](#measurements).

To reproduce the local numbers: `pnpm db:seed:large`, then the queries in
[database.md](database.md#comments-and-likes-phase-7); `pnpm bench:likes` with `pnpm dev`
running (it refuses anything but the local API and database).

## Phase 8 release

Phase 8 adds follows ([api.md](api.md#follows), [ADR 0023](adr/0023-follows.md)). **No migration**, so
no Neon step; no new variable, and `render.yaml` doesn't change, so **the merge doesn't deploy the
API by itself**. In this order:

**1. Release:** pull request `develop` → `main`, **Create a merge commit**.

**2. Render: Manual Deploy**, only after GitHub shows the merge. Check that the deploy log's
`Checking out commit …` names the merge commit.

**3. Vercel** deploys `main` by itself. **Open no `/u/…` page until Render's new deploy is live:** the
old API sends no counts, so the page would be cached without them until its next refresh, and the
follow lists would answer `404`.

**4. A second account.** Register one with an `@example.com` address, and save its password in the
browser's password manager right away (the smoke test's account was lost that way).

**5. Check, on production** (`riya06` and the second account):

1. Signed out, `/u/riya06`: the three counts and "Sign in to follow", which returns here after
   signing in.
2. As the second account, follow `riya06`: the button becomes "Unfollow" and the count rises by 1 at
   once. Double-click it fast: it ends where it was. Reload: the follow and the count are kept.
3. As `riya06`, open the second account's profile: "Follows you". Your own profile has no button.
4. `/u/riya06/followers`: the second account is listed; follow and unfollow it from its row. On
   `riya06`'s own Following list an unfollowed row stays until the next visit.
5. Signed out, about a minute later, reload `/u/riya06` twice: the cached count has caught up.
6. Render logs: `user.followed` and `user.unfollowed` with `userId`, `followeeId` and `changed`, and
   nothing else about the people.

Record what you saw, and any timings, in [Measurements](#measurements).

**Results (2026-12-24).** Source: GitHub, Render's logs and the browser, read by Sarthak and his
reviewer (measured, not invented).

- Release: #27 merged into `develop` at 10:41:16 IST; release #28 merged with a merge commit at
  10:51:23 IST (`main` `853cb07`). No migration.
- A first Render Manual Deploy at 10:46:26 IST, before the release was merged, checked out the old
  `fc4ef57` (Phase 7) and only restarted the same code ("Database reachable (1842 ms)"). Harmless,
  and caught by checking the "Checking out commit" line.
- The second Manual Deploy started at 10:51:54 IST, checked out `853cb07`, built `dist/server.js`
  168.3 kB, logged "Database reachable (796 ms)" and was live at 10:52:44 IST (about 50 s).
- The second test account (username `adimin17`) was registered at 10:49:32 IST (`POST /auth/register`
  `201` in 557 ms).
- The checks ran 11:01–11:04 IST, plus Sarthak's Incognito window for the signed-out ones.
- Check 1 passed: signed out, the three counts and "Sign in to follow".
- Check 2 passed with the roles swapped: `riya06` followed the second account, with "Unfollow" and the
  count + 1 at once; a fast double click sent DELETE then PUT, in order, and ended following; a
  reload kept it.
- Check 3 passed: the second account saw "Follows you" on `riya06`'s profile; `riya06`'s own profile
  had no button.
- Check 4 passed: `riya06` was on the second account's followers list, with no button on their own row;
  on `riya06`'s Following list an unfollowed row kept its place, its "Follow" button and the focus,
  and was gone after a reload.
- Check 5 passed: signed out, the cached count caught up on the second reload, about a minute later.
- Check 6 passed: `user.followed` and `user.unfollowed` with `userId`, `followeeId` and `changed` only.
- API durations: [Measurements](#measurements).

## Phase 9 release

Phase 9 adds the personalized feed ([api.md](api.md#get-feed), [ADR 0024](adr/0024-feed.md)). **No
migration**, no new variable, and `render.yaml` doesn't change, so **the merge doesn't deploy the API by
itself**. In this order:

**1. Release:** pull request `develop` → `main`, **Create a merge commit**.

**2. Render: Manual Deploy**, only after GitHub shows the merge. Check that the deploy log's
`Checking out commit …` names that merge commit.

**3. Vercel** deploys `main` by itself. **Open no `/feed` page until Render's new deploy is live:** the
old API answers `404`, so the feed would show "Your feed couldn't be loaded". Nothing wrong is cached.

**4. Check, on production** (`riya06` and the second account):

1. As `riya06`, follow the second account, then open `/feed`: its posts are there, newest first, and
   your own aren't.
2. Unfollow it and go back to `/feed`: its posts are gone.
3. Following nobody: "Follow developers to fill your feed", then "Latest posts from everyone".
4. Write a post on `/feed`: "Posted. View your post" opens it. Go back: the message is gone. Delete the
   post.
5. Signed out, open `/feed`: the sign-in page, and after signing in, `/feed` again.
6. Render logs: `GET /api/v1/feed → 200` with its duration, and no post text.

Record what you saw, and any timings, in [Measurements](#measurements).

**Results (2026-12-24).** Source: GitHub, Render's logs and the browser, read by Sarthak and his
reviewer (measured, not invented).

- Release: #29 squash-merged into `develop` at 13:42:21 IST (`420138e`); release #30 merged with a
  merge commit at 13:46:46 IST (`main` `18b3ab3`). No migration.
- The Render Manual Deploy, started after the merge, logged "Checking out commit 18b3ab3…" at
  13:47:22 IST, built `dist/server.js` 169.6 kB, logged "Database reachable (1811 ms)" and was live
  at 13:48:02 IST.
- The checks ran 13:49–13:53 IST, and all six passed.
- Check 1: `riya06`'s feed showed the second account's post.
- Check 2: after an unfollow it was gone. The old posts show for a moment while the new answer loads.
- Check 3: the empty feed, seen by both accounts.
- Check 4: "Posted. View your post" opened the post, and the message was gone on the way back. The
  author's own post was not in the feed. The test post was deleted.
- Check 5: signed out, `/feed` led to `/login?next=/feed`, and back to the feed after signing in.
- Check 6: log lines with durations, ids and lengths only.
- API durations: [Measurements](#measurements).
- **Finding: the first `auth.refresh_token_reused` on production,** at 08:19:52 UTC for `riya06`, with
  no attack. The session's last good refresh was at 05:51:51 UTC and none followed 14 minutes later,
  so the browser most likely never kept that answer's cookie (tab or browser closed, laptop asleep or
  out of memory; not provable). The whole session was revoked and the user signed in again: the safe
  outcome, but a false alarm. See [Known limitations](#known-limitations).

## Phase 10 release

Phase 10 adds profile photos and one image per post ([api.md](api.md#images), ADRs
[0025](adr/0025-image-upload-through-the-api.md), [0026](adr/0026-unattached-images-and-their-cleaner.md)
and [0027](adr/0027-which-photo-is-shown.md)): **migration 0008, three new values in Render, and a changed
`render.yaml`, so the merge deploys the API by itself.** In this order:

**0. Cloudinary,** Settings → Security, all three ([why](#cloudinary-account-settings)): **Strict
transformations** is Enabled, **Allowed strict referral domains** is empty, and **Fetched URL** is ticked
under **Restricted image types**. Pictures are stored under
`prod/`, development's under `dev/`, so both can share one account.

**1. Pre-check,** in Neon's SQL editor. Nothing ever wrote these columns, so expect `0 | 0`; stop if not:

```sql
SELECT (SELECT count(*) FROM posts WHERE image_url IS NOT NULL OR image_public_id IS NOT NULL),
       (SELECT count(*) FROM users WHERE avatar_url IS NOT NULL OR avatar_public_id IS NOT NULL);
```

**2. Migrate** (step 3 of the first deploy, from an up-to-date `develop`): "Applied 1 new
migration(s); 9 in total." The running API doesn't use the new table or columns, so it carries on.

**3. Render → Environment:** add `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and
`CLOUDINARY_API_SECRET`, then **Save only**. Without them the new version refuses to start, and the old one
keeps serving.

**4. Release:** pull request `develop` → `main`, **Create a merge commit**. Render deploys by itself,
because `render.yaml` changed. Check under **Events** that the deploy names that merge commit. Open no page
until it is live.

**5. Check, on production** (`riya06` and the second account):

1. Upload a profile photo: it shows on the profile, on a post and in the account panel. Change it, then
   remove it: GitHub's photo is back, or the initials.
2. Upload a photo taken with a phone held upright: it is upright.
3. Write a post with a picture and a description. The other account sees it on `/feed`.
4. Edit the post: a new description, then another picture, then none. "Edited" shows.
5. A file just under 4 MB works, and so does a picture just under 12,582,912 pixels. Render stays up: no
   restart under **Events**. Note both durations.
6. Open a picture's address with `w_641` in place of `w_640`: `401`.
7. Delete the post. In Neon, `SELECT count(*) FROM unattached_images;` gives `0`, and Cloudinary's Media
   Library no longer has the pictures.
8. Render logs: `image.deleted`, with ids, sizes and durations, but no file name and no description.

Record what you saw, and any timings, in [Measurements](#measurements).

**If uploads fail with "Images can't be saved right now":** the log line `image.upload_failed` holds
Cloudinary's status. `401`: wrong values, or the account was suspended.

**Rollback:** Render → Rollback to the previous deploy. The old code ignores the new columns and table; the
triggers keep listing the images of deleted posts, and the next version deletes them.

**Results (2026-12-24).** Source: GitHub, Render's logs, Neon, Cloudinary and the browser, read by Sarthak
and his reviewer (measured, not invented).

- Release: #31 squash-merged into `develop` at 20:16:57 IST (`73cc6ad`). Sarthak ran migration 0008 after
  the pre-check. Release #32 merged with a merge commit at 20:29:14 IST (`main` `7a050d2`).
- Render deployed by itself ("Synced from Blueprint devconnect"): started 20:29, live 20:30 IST, 46.4 s,
  "Database reachable (2262 ms)". No restart during the checks. Render's free plan shows no memory metrics.
- The checks ran 20:31–20:46 IST, and all eight passed.
- Check 1: a photo uploaded, changed and removed (initials again).
- Check 2: a photo stored sideways came out upright, 1066 × 1600.
- Check 3: the second account saw the post with its picture and description on `/feed`.
- Check 4: a new description, another picture, then none; "edited" shows. The `PATCH` took 255 ms in the
  browser.
- Check 5: a 4,190,000-byte JPEG went through Vercel (`201`), and 10,000 bytes more got `413`. A
  4096 × 3072 PNG made to be as slow as possible: `201`. An upload used twice: `400`.
- Check 6: `w_640`, `w_1280` and the original answered `200`; `w_641`, and `w_640` as `.jpg`, `401`.
- Check 7: after the deletes, `unattached_images` was empty and Cloudinary held only the pictures in use. A
  removed picture's address answered `404`.
- Check 8: log lines with ids, sizes and durations only.

| Upload                             | Bytes received → stored | Processing + Cloudinary | Whole request (browser) |
| ---------------------------------- | ----------------------- | ----------------------- | ----------------------- |
| Photo                              | 20,230 → 17,394         | 34 + 2,005 ms           | not measured            |
| Photo                              | 21,263 → 19,398         | 189 + 1,554 ms          | not measured            |
| Phone photo, shrunk by the browser | 22,752 → 53,742         | 1,044 + 2,417 ms        | 3,706 ms                |
| Code screenshot                    | 542,703 → 205,999       | 546 + 2,702 ms          | 4,153 ms                |
| The 4.19 MB JPEG                   | 4,190,000 → 1,858,163   | 2,819 + 3,395 ms        | 8,042 ms                |
| The slowest PNG                    | 155,564 → 23,161        | 7,592 + 2,218 ms        | 10,085 ms               |

## Phase 11 release

Phase 11 adds search ([api.md](api.md#search), ADRs [0028](adr/0028-post-search-with-postgres.md),
[0029](adr/0029-people-search.md) and [0030](adr/0030-random-page-cost.md)): **two migrations, no new
variables, and no change to `render.yaml`, so Render needs a Manual Deploy.** In this order:

**1. Pre-check,** in Neon's SQL editor: how many posts migration 0009 will rewrite.

```sql
SELECT count(*) FROM posts;
```

It locks `posts` while it rewrites them. On the development machine 100,000 posts took 22.0 s; a few dozen
take no noticeable time.

**2. Migrate** (step 3 of the first deploy, from an up-to-date `develop`): "Applied 2 new migration(s); 11 in
total." The running API reads neither the column nor the new function, so it carries on. Then open a **new**
SQL editor session in Neon:

```sql
SHOW random_page_cost; -- 1.1
```

**3. Release:** pull request `develop` → `main`, **Create a merge commit**. Vercel deploys the web app by
itself.

**4. Render → Manual Deploy → Deploy latest commit.** Check that it names that merge commit. Until it is live,
don't open `/search`: the old API answers `404` there. The restart also gives the API's connections the new
`random_page_cost`.

**5. Check, on production** (`riya06` and the second account):

1. Write a test post: "Testing search with Node.js and C++". `nodejs` and `c++` find it; `c` doesn't.
2. Switch to Newest and back; Back and Forward show the same results at once.
3. People: search for a name, then for one with a typo, then for a skill.
4. Click a skill on a profile: the people who have it.
5. Signed out, press the heart on a result, sign in: the same search is back.
6. `the` shows the message about common words, and an email address its own.
7. Edit the test post: only its new words find it. Then delete it: it's gone from the results.
8. Render's logs: `GET /api/v1/search/posts` without the text searched for. Then look at Vercel's own request
   logs: they may show `/search?q=…`, which our logger can't prevent. Note what you see.

Record what you saw, and the durations, in [Measurements](#measurements).

**Rollback:** Render → Rollback to the previous deploy, and Vercel → the previous deployment. The migrations
stay: the old code doesn't read the column, and the setting works for it too.

**Results (2026-12-25).** Source: GitHub, Render's logs, Neon, Vercel's logs and the browser, read by Sarthak
and his reviewer (measured, not invented).

- Release: #33, CI 2 min 2 s, squash-merged into `develop` at 14:01:18 IST (`0965515`). The first try at the
  migrations, at 14:03:52, failed with `getaddrinfo ENOTFOUND` for Neon's host: the laptop's DNS, and nothing
  was changed ([Troubleshooting](#troubleshooting)). At 15:43:32: "Applied 2 new migration(s); 11 in total."
  Release #34, CI 2 min 36 s, merged with a merge commit at 15:51:35 IST (`main` `27713d7`).
- Render: Manual Deploy at 15:53:20 of commit `27713d7`, `dist/server.js` 214.9 kB, "Database reachable
  (705 ms)", live at 15:54:06 IST after 46.3 s.
- Neon: `random_page_cost` 1.1, 11 migrations, the one post recomputed, its index there.
- The checks ran 15:55–16:10 IST, and all eight passed.
- Check 1: `nodejs` and `c++` find the test post, `c` doesn't.
- Check 2: Newest costs one API request, Back and Forward none.
- Check 3: `adimn17` (a typo) finds `adimin17`, and `riya06 system design` finds `riya06`.
- Check 4: the skill on a profile leads to its people.
- Check 5: the heart's sign-in link carries the search.
- Check 6: `the` and an email address show their own messages.
- Check 7: after an edit only the new words find the post; deleted, it is gone.
- Check 8: Render's lines show paths only. Vercel's Request Logs show the search text in a request's details
  ("Search Params") and in its `Referer`; its lists don't.

| Request              | API log                                                                                         | Whole request (browser)                                          |
| -------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `GET /search/posts`  | 72 ms (first after the deploy), then 5, 7, 6, 8, 11, 5, 5, 7 and 6 ms; median of the ten 6.5 ms | 311, 424, 149, 150, 172, 161, 161, 304 and 153 ms; median 161 ms |
| `GET /search/people` | 35, 40 and 10 ms                                                                                | 163, 197 and 166 ms                                              |

## Phase 12 release

Phase 12 adds rate limits for everything, the proof that requests come through the website, changing the
password, deleting the account, and security headers ([security.md](security.md), ADRs
[0031](adr/0031-token-buckets.md) to [0034](adr/0034-password-change-and-account-deletion.md)). **One migration,
three new variables, and a firewall rule.** In this order:

**0. The secret,** before anything else. PowerShell puts it straight into the clipboard:

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_') | Set-Clipboard
```

Paste the same value in both places, then copy something else:

- Vercel → Settings → Environment Variables: `PROXY_SECRET`, for Production **and** Preview, marked sensitive.
- Render → Environment: `PROXY_SECRETS`, **Save only**. Don't add `REQUIRE_PROXY_SECRET` yet.

**1. Migrate** (step 3 of the first deploy, from an up-to-date `develop`): "Applied 1 new migration(s); 12 in
total." The running API uses neither the new column nor the new index.

**2. Release:** pull request `develop` → `main`, **Create a merge commit**. Vercel deploys the web app by itself.
Render may or may not: `render.yaml` changes, but its new variables have no values in it. Look at Render → Events;
if no deploy has started after two minutes, **Manual Deploy → Deploy latest commit**. Either way, check that it
names the merge commit. Until it is live, the new account page can't save anything.

**3. Does the secret arrive?** With `$web` and `$api` as in the [smoke test](#smoke-test-checks):

```powershell
curl.exe -s "$web/api/v1/health"   # "via":"edge"
curl.exe -s "$api/api/v1/health"   # "via":"direct"
```

Then open a post you haven't opened today and look at Render's log: the page's own request says `"via":"web"`.

If Vercel's answer says `direct`, add `PROXY_SECRET` again as a readable variable (not sensitive) and redeploy: a
changed variable reaches new deployments only. Still `direct`? **Stop here.** Nothing is broken, only step 4 has
to wait; the reviewer has a second way.

**4. Only now:** Render → Environment → `REQUIRE_PROXY_SECRET` = `true`, **Save and deploy**. Then
[check F](#smoke-test-checks) prints `403`, and the website still works.

**5. The firewall:** Vercel → Firewall → Configure → New Rule. If the request path does **not** start with
`/_next/`: Rate Limit, fixed window, 60 seconds, 3,000 requests, key IP address, then answer 429. Publish it. (The
Hobby plan has one such rule per project, and 1,000,000 allowed requests a month count towards it.)

**6. Check, on production:**

1. DevTools → Network → the home page: `content-security-policy`, `strict-transport-security` and the others.
2. No red line in the Console on the home page, `/explore`, a post with a picture, a profile with a GitHub photo,
   `/search`, `/feed`, both settings pages and an unknown address.
3. Sign up with a password that has leaked, for example `correcthorsebatterystaple`: refused at the password field.
4. Make a throwaway account and sign in with it in a second browser too. Change its password in the first: that one
   stays signed in, the second is signed out at its next refresh (reload the page).
5. Let it write a post and a comment on another post, then delete the account: the home page says "Your account is
   deleted.", and its profile, its post and its comment are gone, also from `/explore`.
6. Link and unlink GitHub.
7. Render's logs after a sign-in: no warning about the rate limiter. (Upstash accepts the script. A local test
   can't show that.)

Record what you saw in [Measurements](#measurements).

**Rollback:** first Render → `REQUIRE_PROXY_SECRET` = `false`, Save and deploy: the previous web app doesn't send
the secret with its own calls. Then Render → Rollback, and Vercel → the previous deployment. The migration stays.

**Results (2026-12-25).** Source: GitHub, Render's logs and the browser, read by Sarthak and his reviewer
(measured, not invented). Times are IST.

- Release: #35, CI 2 min 32 s, squash-merged into `develop` at 20:32:48 (`e75bec7`). The first try at the
  migration, at 20:37:50, failed before its first query with "Connection terminated due to connection timeout",
  and nothing was changed. Neon was probably asleep; the log can't prove it
  ([Troubleshooting](#troubleshooting)). After opening `/api/v1/health/ready` through the website, at 20:50:41:
  "Applied 1 new migration(s); 12 in total." Release #36, merged with a merge commit at 20:56:00 (`main`
  `86f7548`).
- Render started nothing by itself: Manual Deploy at 20:56:54, live at 20:57:35 after 41 s, "Database reachable
  (1890 ms)".
- Step 3: "edge" through Vercel, so a sensitive variable works; "direct" at Render; page views log "web".
- Step 4: with `REQUIRE_PROXY_SECRET=true` (new instance at 21:06:47), `/posts`, `/users/riya06`,
  `/health/ready` and two guessed headers answer `403` at Render, and `/health` answers `200`. The first
  summary line: `not_via_website` 3, addresses 3.
- Step 5: the firewall rule is published. It is the one rate-limit rule of the Hobby plan.
- Check 1: the headers are on five pages, a 404 among them. Three harmless attack attempts were blocked.
- Check 2: no violation on nine pages.
- Check 3: the leaked password was refused (`400`, 471 ms).
- Check 4: the password was changed. **Not seen:** the second device being signed out; its window probably wasn't
  reloaded. Since Phase 13 a browser test checks it.
- Check 5: the account was deleted, and its profile, its post and its comment were gone from every page, cached
  ones included, about four minutes later at the latest.
- Check 6: GitHub linked (callback 1,669 ms, first sync 388 ms) and unlinked.
- Check 7: no rate limiter warning, no error line.

| Request          | API log, one run each |
| ---------------- | --------------------- |
| Register         | 406 ms                |
| Sign in          | 227 ms                |
| Refused sign-in  | 311 ms                |
| Refresh          | 13–20 ms              |
| Password change  | 490 ms                |
| Account deletion | 106 ms                |
| `GET /feed`      | 4–11 ms               |
| Search           | 35 ms                 |
| New post         | 71 ms                 |
| Like             | 13 ms                 |
| Comment          | 18 ms                 |

## Phase 13 release

Phase 13 adds tests ([testing.md](testing.md)) and changes how the API starts: everything in one file, and quiet
connections kept for 120 seconds ([ADR 0036](adr/0036-the-api-in-one-file.md)). **No migration, no new variable.**

**1. Require both CI jobs.** GitHub → Settings → Rules → the ruleset of `develop` and `main` → "Require status
checks to pass": add "Browser tests" next to "Format, lint, typecheck, test, build". Done on 2026-12-26. Not "Load
test": it runs only when it has changed itself, so every other pull request would wait for it forever.

**2. Release:** pull request `develop` → `main`, **Create a merge commit**. `render.yaml` has a new start command,
so Render deploys by itself, as well as Vercel. If Render → Events shows nothing after two minutes, **Manual Deploy →
Deploy latest commit**. Either way, check that it names the merge commit.

**3. Check, on production:**

1. Render's log: "listening", then "Database reachable". How long after "Running 'node …'"?
2. `curl.exe -s "$web/api/v1/health"` says `"via":"edge"`, and `"$web/api/v1/health/ready"` answers `"status":"ready"`.
3. Sign in, and upload a picture with a post: `argon2` and `sharp` are the two packages outside the bundle.
4. Change the password of a throwaway account that is signed in in a second browser too, and **reload the
   second**: it is signed out. Phase 12's release left this one open.
5. In a form of the profile, make a mistake in a field and click its Save button straight away: the mistake is
   shown, and the click isn't lost.
6. The cold start: leave the website alone for 16 minutes, then reload it with DevTools open and "Preserve log" on.
   Before: 23.81 s until `refresh` answers (2026-12-18).
7. The orange buttons have white text in light mode and dark text in dark mode. Otherwise the stylesheet is an old
   one ([Troubleshooting](#troubleshooting)).

Record what you saw in [Measurements](#measurements).

**Rollback:** Render → Rollback, and Vercel → the previous deployment. Nothing in the database has changed.

**Results (2026-12-26).** Source: GitHub, Render's logs and the browser, read by Sarthak and his reviewer
(measured, not invented). Times are IST.

- Release: #37 squash-merged into `develop` at 18:05:02 (`97b7537`). Release #38 merged with a merge commit at
  18:19:28 (`main` `b48593a`). No migration, no new variable. Both jobs are required in the ruleset of `develop` and
  `main`.
- Render deployed by itself, because the start command in `render.yaml` had changed: started 18:19:32, live 18:20:20
  after 48 s, "Database reachable (3599 ms)" (Neon was asleep).
- Check 1: from "Running 'node …'" to "listening" 3.6 s and 3.4 s, up to 1 s too high, because the first line has whole
  seconds only. The 16 starts from 22 to 25 December took 10.9 to 15.3 s, median 12.1 s.
- Check 2: `"via":"edge"`; ready, with the database in 10 ms and Redis in 12 ms.
- Check 3: `sharp` works: a 1280 × 800 PNG of 20 kB was uploaded in 2,266 ms, its post written in 53 ms. Both were
  deleted again, with "Image deleted" in the log.
- Check 4: **still open.** The password change seen from a second device on production (`argon2` on Render). Sarthak
  does it.
- Check 5: with "not a link" as website, one click on "Save links" is enough: the message is shown, the focus is on
  the field, nothing is sent.
- Check 6: the cold start after 15 quiet minutes. `refresh` answered after 16.47 s (23.81 s on 2026-12-18), signed in
  18.5 s after opening `/feed`. About 9 s until Render starts the process, 3.4 s our start, 1.8 s Neon, the rest
  routing.
- Check 7: the live stylesheet is byte-identical to a clean build (18,574 bytes).
- Load test on GitHub, five runs: 500, 700, 500, 500 and 500 people at once (p95 171, 361, 265, 202 and 216 ms), no
  failed request.

| Request       | API log                                       |
| ------------- | --------------------------------------------- |
| Refresh       | 151 ms (first after the start), then 17–22 ms |
| `GET /feed`   | 11 and 12 ms                                  |
| List of posts | 49 ms, then 3 and 4 ms                        |
| Profile       | 22 ms                                         |

## Phase 14 release

Phase 14 is the new design ([design/README.md](design/README.md), ADRs [0037](adr/0037-design-system-of-our-own.md)
to [0040](adr/0040-colouring-code-ourselves.md)). Only the web app changes. **No migration, no new variable, nothing
to do on Render.**

**1. Release:** pull request `develop` → `main`, **Create a merge commit**. Vercel deploys by itself. Render does
nothing, and shouldn't: the API is the same.

**2. Check, on production:**

1. The start page, `/explore` and a profile on [PageSpeed Insights](https://pagespeed.web.dev), for a phone. Goal: not
   worse than the numbers below.
2. Send a link to a profile in a chat app: a picture with the name appears. An old message keeps what it had.
3. The switch in the header: choose Dark, reload (no white flash), then Automatic.
4. Print preview of a profile with a career: light, no header, no posts, the career graph on it.
5. Both posts with `'''` show their code as code.
6. Two tabs, signed in: sign out in one, and the other goes to the sign-in page.

**Rollback:** Vercel → the previous deployment. Nothing in the database or the API has changed.

**What a first visit loads,** in kB as sent (`encodedBodySize`). The built app on Sarthak's laptop, Chrome, 412 px,
empty cache, a visitor; before is `97b7537`. 2026-12-27.

| Page       | Page itself | Scripts       | Styles     | Fonts    |
| ---------- | ----------- | ------------- | ---------- | -------- |
| `/`        | 2.8 → 14.9  | 249.0 → 254.1 | 4.5 → 10.1 | 0 → 50.4 |
| `/explore` | 7.9 → 14.8  | 258.8 → 269.9 | 4.5 → 10.1 | 0 → 50.4 |
| a profile  | 8.7 → 14.9  | 263.0 → 262.1 | 4.5 → 10.1 | 0 → 33.3 |

The fonts weigh most. Over slow 4G (1.6 Mbit/s, 150 ms) the feed's first post is there after 2.98 s instead of 2.65 s
(medians of 7 first visits with an empty cache, signed in). How much of that is the fonts wasn't measured.

**PageSpeed,** phone: performance, accessibility, best practices, SEO.

| Page       | Before (2026-12-26)  | After          |
| ---------- | -------------------- | -------------- |
| `/`        | 100 / 100 / 96 / 100 | To be measured |
| `/explore` | 99 / 100 / 100 / 92  | To be measured |
| a profile  | 100 / 100 / 100 / 92 | To be measured |

## Smoke-test checks

Run them on the production URLs. Since Phase 12 the API answers only what comes through the website, so every check
uses `$web`. A call to `$api` gets `403` for everything except `/api/v1/health`; only check F makes one, to see
exactly that. In PowerShell, set these first:

```powershell
$web = 'https://<web>.vercel.app'
$api = 'https://<api>.onrender.com'
Set-Content "$env:TEMP\probe.json" '{"email":"probe@example.com","password":"wrong-password-123456"}' -NoNewline -Encoding ascii
```

| #   | What it proves                       | Expected                                                                                         |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| A   | Production config is validated       | A deploy without `WEB_ORIGIN` fails and its log names it, no secrets printed (see step 4's note) |
| B   | HTTPS cookies survive the proxy      | `dc_rt`: HttpOnly, Secure, SameSite=Strict, Path=/api/v1/auth; `dc_has_session` next to it       |
| C   | `Origin` arrives unchanged           | Signing in on `$web` works; the same request without `Origin` gets `403`                         |
| D   | Vercel doesn't cache API answers     | `cache-control: no-store`; `x-vercel-cache` is not `HIT`                                         |
| E   | The API sees the visitor's IP        | The smallest `TRUST_PROXY_HOPS` whose rate-limit key shows your IP                               |
| F   | What a direct call to Render can do  | `403` (since Phase 12): nobody gets past the website and its limits                              |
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
- **I and J.** Render → **Logs**, after C, G and any redeploy. A deploy's own log panel only
  covers that deploy: to see the old instance shutting down, use **Logs** with "Last 24 hours".

DevTools labels (Chrome): "Preserve log" is labelled **Keep log**, and a request's **Timing** tab
can hide behind `>>` next to **Initiator**.

**Check E: finding `TRUST_PROXY_HOPS`.** Express picks the client from `X-Forwarded-For`, counting
`TRUST_PROXY_HOPS` proxies back from the API. Too few, and every visitor shares a proxy's IP (one
person's failed logins rate-limit everyone). Too many, and the API trusts an entry a client wrote
itself (possible whenever Vercel isn't in the path: check F). Vercel overwrites `X-Forwarded-For`,
so through Vercel a too-high value still _looks_ right: the correct value is the **smallest** one
that shows your IP.

1. Your public IP: `curl.exe -s https://api64.ipify.org` (IPv6 if your connection has it).
2. One failed login through Vercel:
   `curl.exe -s -o NUL -w "%{http_code}" -X POST "$web/api/v1/auth/login" -H "Origin: $web" -H "Content-Type: application/json" --data-binary "@$env:TEMP\probe.json"`
3. Upstash → the database → **Data Browser**: the newest key `rl:login-ip:ip:<address>`
   holds the address the API used.
4. Not your IP? Render → **Environment** → `TRUST_PROXY_HOPS` + 1 → **Save and deploy**, then
   repeat from step 2. The first value that shows your IP is the answer; it then goes into
   `render.yaml` (on 2026-12-17: `4`, see [ADR 0013](adr/0013-client-ip-behind-proxy-chain.md)).
   Re-measure whenever the hosting path changes.

**Check F: calling Render directly.** The API is also public at `$api`, without Vercel in front.
Since Phase 12 ([ADR 0032](adr/0032-prove-requests-come-through-vercel.md)) this must print `403`:

```powershell
curl.exe -s -o NUL -w "%{http_code}" -X POST "$api/api/v1/auth/login" -H "Origin: $web" -H "X-Forwarded-For: 203.0.113.50" -H "Content-Type: application/json" --data-binary "@$env:TEMP\probe.json"
```

Anything else means that `REQUIRE_PROXY_SECRET` isn't `true`, and that a caller can pick the address they're
counted under: `X-Forwarded-For` above is made up (203.0.113.50 is reserved for documentation). That was so
until Phase 12: on 2026-12-17 the limiter counted such a call under that address (see the results below), and
[ADR 0013](adr/0013-client-ip-behind-proxy-chain.md) weighed the options.

## Measurements

Measured on 2026-12-17/18 (smoke test), 2026-12-18 (Phase 4 release), 2026-12-23 (Phase 6
and Phase 7 releases), 2026-12-24 (Phase 8, Phase 9 and Phase 10 releases) and 2026-12-25 (Phase 11
and Phase 12 releases) and 2026-12-26 (Phase 13 release).

| Metric                                                                                                                    | Value                                                                                                                                                                                                                                                                           | How                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Render build, then deploy (first deploy)                                                                                  | 38.8 s (build + refused start, check A); first live deploy: 47.8 s (2026-12-17)                                                                                                                                                                                                 | Render → Events                                                                                                                                                                                       |
| Vercel first deploy                                                                                                       | 35 s (2026-12-17)                                                                                                                                                                                                                                                               | Vercel → Deployments                                                                                                                                                                                  |
| `TRUST_PROXY_HOPS`                                                                                                        | 4 (2026-12-17)                                                                                                                                                                                                                                                                  | Check E                                                                                                                                                                                               |
| Login, as the API sees it (`POST /api/v1/auth/login → 200 (… ms)`), median (n=4)                                          | 193.5 ms (184, 36, 203, 209 ms)                                                                                                                                                                                                                                                 | Render logs. On the laptop, one Argon2 hash took 49.6 ms on a full core                                                                                                                               |
| Refresh, as the browser sees it (Waiting for server response), median of 5 reloads                                        | 488.78 ms (528.08, 160.39, 488.78, 202.30, 626.03 ms)                                                                                                                                                                                                                           | DevTools → Network → `refresh` → Timing. Locally: 25–48 ms                                                                                                                                            |
| Refresh, as the API sees it, median of 5 (the same five requests)                                                         | 20 ms (56, 18, 20, 18, 139 ms)                                                                                                                                                                                                                                                  | Render logs                                                                                                                                                                                           |
| Render cold start: page reload after 16+ idle minutes until `refresh` answers                                             | 23.81 s total (23.80 s waiting) after a night idle (2026-12-18); status 200, still signed in; the page showed "Checking your session…". An earlier cold start: about 24 s (read off the timeline)                                                                               | DevTools, Keep log on. Also note the status and whether you stayed signed in                                                                                                                          |
| Neon wake-up: `Database reachable (… ms)` right after a Render cold start                                                 | median 1374 ms (1275, 1374, 1804 ms)                                                                                                                                                                                                                                            | Render logs (the API pings the database when it starts)                                                                                                                                               |
| `Database reachable (… ms)` at a deploy start                                                                             | 1755 ms and 2315 ms (2026-12-17), 796 ms (2026-12-18, 12:49 IST); 2051 ms (2026-12-18, 15:46 deploy) and 824 ms (15:51 deploy); whether Neon was asleep each time isn't known                                                                                                   | Render logs                                                                                                                                                                                           |
| Neon warm: `checks.database.latencyMs` from `curl.exe -s "$web/api/v1/health/ready"`, second call                         | 4 ms (first call 33 ms: a new pool connection)                                                                                                                                                                                                                                  | curl                                                                                                                                                                                                  |
| Redis warm: `checks.redis.latencyMs`, same call                                                                           | 2 ms                                                                                                                                                                                                                                                                            | curl                                                                                                                                                                                                  |
| A refused login (`429`) vs a wrong password (`401`), check G                                                              | 3 ms vs 113 ms                                                                                                                                                                                                                                                                  | Render logs                                                                                                                                                                                           |
| Profile page `/u/riya06` from Pune, as curl sees it (CDN delivery, no function ran), 2026-12-18 16:02 IST                 | 6 requests, all `200`. ttfb 0.077, 0.086, 0.136, 0.085, 0.110, 0.114 s; total 0.362, 13.934, 0.252, 0.195, 0.225, 0.218 s. The 13.934 s request is **unexplained**: its shell arrived at once (ttfb 0.086 s) and the rest took about 13.8 s; not investigated yet               | `curl.exe -w`, [Phase 4 release](#phase-4-release), step 5                                                                                                                                            |
| Profile data, Runtime Cache miss and hit, as the function sees them                                                       | To be measured (Phase 13, from Vercel's logs)                                                                                                                                                                                                                                   | Vercel logs                                                                                                                                                                                           |
| GitHub link, whole callback (`github.linked` `durationMs`), **locally** with the development OAuth App, one run           | 4,189 ms (2026-12-18), the first sync's 668 ms included                                                                                                                                                                                                                         | dev log                                                                                                                                                                                               |
| GitHub refresh, **locally**: full sync (200) vs unchanged (304), one run each                                             | 668 ms (200, 2 repositories) vs 720 and 762 ms (304s)                                                                                                                                                                                                                           | dev log, `github.sync` `durationMs`                                                                                                                                                                   |
| GitHub requests left after a 200, then after two 304s (`rateLimitRemaining`), locally                                     | 4,999, then 4,999 and 4,999: the 304s cost nothing                                                                                                                                                                                                                              | dev log                                                                                                                                                                                               |
| The same three on **production**, account `riya06`, 2026-12-18 18:34–18:35 UTC (2026-12-19 00:04–00:05 IST), one run each | Link callback 2,989 ms (`github.linked` `durationMs`; the access log line says 2991 ms). First full sync (`trigger: link`, 200, 2 repositories) 878 ms. Three refreshes with no changes (304): 448, 393 and 433 ms. `rateLimitRemaining` 4,999 after every call                 | Render logs                                                                                                                                                                                           |
| Public profile JSON, **locally** (dev seed, 2026-12-18): `aarav-mehta`, linked GitHub account with 6 repositories shown   | 2,308 bytes, of which the `github` part is 1,440. The same profile without GitHub wasn't measured. (617 bytes for `priya-nair`, a different profile with no GitHub link: not a before/after pair.)                                                                              | `curl.exe -s -o NUL -w "%{size_download}" http://localhost:4000/api/v1/users/aarav-mehta`; the GitHub part: `JSON.stringify(data.github).length` of that response (ASCII only, so characters = bytes) |
| Phase 6 release and deploy, **production** (2026-12-23)                                                                   | Migrated 14:46:34 IST; release #24 merged 14:55:34 IST; Render Manual Deploy of `0b79394` logged "Database reachable (602 ms)" and was live at 14:57:22 IST; `dist/server.js` 145.1 kB                                                                                          | Render logs, read by Sarthak and his reviewer                                                                                                                                                         |
| Post API durations, **production**, account `riya06`, two sessions on 2026-12-23                                          | `POST /posts` 117 ms (first session) and 36 ms (second); `GET /posts` 2–18 ms; `GET /posts/:id` 2–4 ms; `GET /users/riya06/posts` 5–33 ms, median 5.5 ms of 10; `PATCH /posts/:id` 6–14 ms; `DELETE /posts/:id` 12–14 ms                                                        | Render access log lines, read by Sarthak and his reviewer                                                                                                                                             |
| First requests after a deploy or an idle spell, **production**, 2026-12-23                                                | The first auth refresh after the deploy 925 ms, then 13–23 ms; in the second session the first requests after an idle spell 640–833 ms, then 12–17 ms (likely Neon waking from scale-to-zero; not proven)                                                                       | Render access log lines, read by Sarthak and his reviewer                                                                                                                                             |
| Phase 7 release and deploy, **production** (2026-12-23)                                                                   | Release #26 merged 19:01:42 IST; Render Manual Deploy of `fc4ef57` started 19:11:29 IST and was live at 19:12:20 IST: 49.9 s, about 11 s of it between "Running 'node …'" and "listening"; "Database reachable (616 ms)"; `dist/server.js` 158.9 kB                             | Render logs, read by Sarthak and his reviewer                                                                                                                                                         |
| Like, comment and post-states API durations, **production**, account `riya06`, 2026-12-23                                 | `PUT` like 9–10 ms; `DELETE` like 8–10 ms; `GET` post-states 3–9 ms (median 4 of 8); `POST` comment 14 ms (top-level) and 9 ms (reply); `GET` comments 6–54 ms (54 ms when the cache first filled); `GET` replies 7 ms; `DELETE` comment 8 ms; `POST /posts` 103 ms             | Render access log lines, read by Sarthak and his reviewer                                                                                                                                             |
| First requests after an idle spell, **production** (Phase 7 release, 2026-12-23)                                          | `GET /posts` 1,156 ms; after a later cold start, "Database reachable (2375 ms)", then an auth refresh of 260 ms                                                                                                                                                                 | Render logs, read by Sarthak and his reviewer                                                                                                                                                         |
| Like burst and comment queries, **locally** (2026-12-23)                                                                  | See [database.md](database.md#comments-and-likes-phase-7): 50 likes of one post 102 ms median per request in the API log vs 50 ms over 50 posts; comment pages 0.46–0.79 ms (median of 5)                                                                                       |
| Phase 8 release and deploy, **production** (2026-12-24)                                                                   | Release #28 merged 10:51:23 IST; Render Manual Deploy of `853cb07` started 10:51:54 IST and was live at 10:52:44 IST (about 50 s); "Database reachable (796 ms)"; `dist/server.js` 168.3 kB                                                                                     | GitHub and Render logs, read by Sarthak and his reviewer                                                                                                                                              |
| Follow, follow-states and follow-list API durations, **production** (Phase 8 release, 2026-12-24)                         | `PUT` follow 8–21 ms (n=3); `DELETE` follow 11–12 ms (n=2); `GET` follow-states 3–6 ms (median 4, n=7); `GET` followers 6–11 ms (n=2); `GET` following 5 ms (n=2)                                                                                                               | Render access log lines, read by Sarthak and his reviewer                                                                                                                                             |
| Registering an account, **production** (2026-12-24), one run                                                              | `POST /auth/register` 557 ms                                                                                                                                                                                                                                                    | Render access log lines, read by Sarthak and his reviewer                                                                                                                                             |
| Follow queries, **locally** (2026-12-23)                                                                                  | See [database.md](database.md#follows-phase-8): list pages 0.26–0.42 ms, follow-states for 50 names 0.37–0.45 ms, one follow 0.89 ms (medians of 5)                                                                                                                             | `EXPLAIN (ANALYZE, BUFFERS)` on `pnpm db:seed:large`                                                                                                                                                  |
| Feed query, **locally** (2026-12-24)                                                                                      | See [database.md](database.md#feed-phase-9): 3.53 ms for a typical viewer, 28.03 ms for 2,000 followees, at 1,000,000 posts (medians of 5)                                                                                                                                      | `pnpm bench:feed`                                                                                                                                                                                     |
| Phase 9 release and deploy, **production** (2026-12-24)                                                                   | Release #30 merged 13:46:46 IST; Render Manual Deploy checked out `18b3ab3` at 13:47:22 IST and was live at 13:48:02 IST; "Database reachable (1811 ms)"; `dist/server.js` 169.6 kB                                                                                             | GitHub and Render logs, read by Sarthak and his reviewer                                                                                                                                              |
| `GET /feed` API duration, **production** (Phase 9 release, 2026-12-24)                                                    | 3–11 ms (median 4, n=5)                                                                                                                                                                                                                                                         | Render access log lines, read by Sarthak and his reviewer                                                                                                                                             |
| Phase 10 release, and uploads on **production** (2026-12-24)                                                              | Release #32 merged 20:29:14 IST; live 20:30 IST after 46.4 s; "Database reachable (2262 ms)". Six uploads: processing 34–7,592 ms, Cloudinary 1,554–3,395 ms; whole request 3,706–10,085 ms (n=4)                                                                               | [Phase 10 release](#phase-10-release), results: API log, GitHub, Render and the browser, read by Sarthak and his reviewer                                                                             |
| Phase 11 release, and search on **production** (2026-12-25)                                                               | Release #34 merged 15:51:35 IST; live 15:54:06 IST after 46.3 s; "Database reachable (705 ms)"; `dist/server.js` 214.9 kB. `GET /search/posts` 5–72 ms (median 6.5, n=10), `GET /search/people` 10–40 ms (n=3); whole request 149–424 ms (median 161, n=9) and 163–197 ms (n=3) | [Phase 11 release](#phase-11-release), results: API log, GitHub, Render and the browser, read by Sarthak and his reviewer                                                                             |
| Phase 12 release, and accounts on **production** (2026-12-25)                                                             | Release #36 merged 20:56:00 IST; live 20:57:35 IST after 41 s; "Database reachable (1890 ms)". Password change 490 ms, account deletion 106 ms, leaked password refused in 471 ms, register 406 ms, sign-in 227 ms, refused sign-in 311 ms, refresh 13–20 ms (one run each)     | [Phase 12 release](#phase-12-release), results: API log, GitHub, Render and the browser, read by Sarthak and his reviewer                                                                             |
| Phase 13 release, and the start on **production** (2026-12-26)                                                            | Release #38 merged 18:19:28 IST; live 18:20:20 IST after 48 s; "Database reachable (3599 ms)". Our start 3.6 and 3.4 s (before: median 12.1 s, n=16); cold start until `refresh` answers 16.47 s                                                                                | [Phase 13 release](#phase-13-release), results: GitHub, Render and the browser, read by Sarthak and his reviewer                                                                                      |
| Memory of the API while uploading                                                                                         | At most 468 MB of 512 MB: [table below](#memory-while-uploading-phase-10)                                                                                                                                                                                                       | The reviewer's test of the committed code                                                                                                                                                             |
| Image processing and uploads, **locally** (2026-12-24)                                                                    | See [database.md](database.md#images-phase-10): 109 ms of CPU time for a shrunk photo, 344 ms for a phone photo (medians of 10); whole upload 1,740 and 2,342 ms (medians of 5)                                                                                                 | `pnpm bench:images`; requests to the local API                                                                                                                                                        |
| Other API durations, **production** (Phase 9 release, 2026-12-24)                                                         | `POST /posts` 79 and 13 ms; `PUT` follow 12 ms; `DELETE` follow 11 ms; `GET` post-states 3–8 ms (median 4, n=8); `DELETE /posts/:id` 12 ms; login 459 ms (right after the deploy) and 160 ms; auth refresh 14 and 15 ms                                                         | Render access log lines, read by Sarthak and his reviewer                                                                                                                                             |

What both runs support: **a `304` used none of GitHub's request limit** (`rateLimitRemaining` stayed
at 4,999 throughout, locally and on production). Whether a `304` also saves time is open: locally
the `304`s took longer than the full sync (720 and 762 ms vs 668 ms), on production about half as
long (393–448 ms vs 878 ms), and only one full sync was measured in each place.

What check L watches for: Vercel gives up after 120 s, and Render documents about a minute to wake
(we measured 23.81 s on 2026-12-18, an earlier run about 24 s). Two samples don't set an upper
bound, so the margin rests on the documented figure: a refresh should succeed, just slowly. If it
ever failed _after_ the API had rotated the token, the browser would keep the old cookie;
presenting it again more than 10 s later looks exactly like a stolen token
(`auth.refresh_token_reused`), and the session would be revoked. Look for that event in the logs
after every cold start. It has happened once, on 2026-12-24, most likely through a lost answer rather
than a cold start ([Phase 9 release](#phase-9-release), Results). Since Phase 12 a lost answer no longer ends
the session ([ADR 0011](adr/0011-refresh-token-rotation.md#addition-lost-answers-2026-12-25)).

### Starting the API (Phase 13)

`node dist/server.js` until `/api/v1/health/ready` answers, on Sarthak's laptop (i7-14700HX on battery, Windows 11,
Node.js 24.24.0, `NODE_ENV=test`, local PostgreSQL and Redis), 2026-12-26. The old and the new build took turns, 7
counted starts each; medians.

|                                    | Before (own code bundled)          | After (one file)                    |
| ---------------------------------- | ---------------------------------- | ----------------------------------- |
| Start                              | 2,929 ms (2,677–3,478)             | 741 ms (721–782)                    |
| CPU time                           | 3,031 ms                           | 875 ms                              |
| Working set                        | 254 MiB                            | 104 MiB                             |
| `dist/`                            | `server.js` 246 kB, its map 628 kB | `app.js` 2,822 kB, its map 1,771 kB |
| On a tenth of a CPU (the reviewer) | 15.7–18.4 s, 245 MiB               | 4.0–5.2 s, 149 MiB                  |
| Cold start on production           | 23.81 s (2026-12-18)               | 16.47 s (2026-12-26)                |

### Memory while uploading (Phase 10)

Measured by the reviewer on 2026-12-24: the built API of `e21eb53`, Node.js 24.22, Linux, 512 MB without
swap, `MALLOC_ARENA_MAX=2`, and a stand-in for Cloudinary that answers at once. The numbers are the peak of
the whole process since its start; the steps ran one after another in the same process.

| Step                                                                                                      | Peak             |
| --------------------------------------------------------------------------------------------------------- | ---------------- |
| Started                                                                                                   | 148 MB           |
| 60 usual pictures, one after another (2048 × 1536 photo, 2560 × 1440 screenshot, 4032 × 3024 phone photo) | 292 MB           |
| 15 worst files, one after another (16-bit interlaced PNG, 4096 × 3072, 156 kB)                            | 388 MB           |
| 60 uploads at once of the worst file, padded to 3.9 MB, plus 8 logins; twice                              | 460, then 468 MB |
| 100 uploads that never finish, then 200 clients that send a picture and hang up                           | 468 MB           |

- Without `MALLOC_ARENA_MAX`: 480 MB after the 60 usual pictures, then killed during the worst files.
- After 2,160 uploads cut off at random moments, all 5 places were free again.
- With a tenth of a CPU, the whole request took 1.6 s for a shrunk photo, 2.2 s for a screenshot, 2.8 s for a
  phone photo and 8.0 s for the worst file. `GET /posts` took a median of 5 ms alone and 50 ms while a picture
  was processed.

## Smoke-test results (2026-12-17/18)

Production: Vercel `https://dev-connect.vercel.app` → Render `https://devconnect-api-616r.onrender.com`
→ Neon PostgreSQL 18 and Upstash, all in Singapore. All twelve checks were run.

- **A.** The first deploy, without `WEB_ORIGIN`, refused to start (38.8 s, build + refused start).
- **B.** `dc_rt` is HttpOnly, Secure, SameSite=Strict, Path=/api/v1/auth, set on
  `dev-connect.vercel.app`, and expires after 7 days. `dc_has_session` is readable, Secure,
  SameSite=Lax, Path=/.
- **C.** Signing in on `dev-connect.vercel.app` works; the same login without an `Origin` header
  gets `403`.
- **D.** `/api/v1/auth/refresh` answers with `Cache-Control: no-store` and `X-Vercel-Cache: MISS`.
- **E.** `TRUST_PROXY_HOPS` = 4 (finding 2); now in `render.yaml`.
- **F.** A direct call to Render was counted under the address it sent (finding 3).
- **G.** 10 × `401`, then `429`; a `429` took 3 ms against 113 ms for a wrong password.
- **H.** Malformed JSON gets `VALIDATION_ERROR` ("The request body is not valid JSON."), an unknown
  route gets `NOT_FOUND`; both are JSON with a `requestId` and no stack trace.
- **I.** One JSON object per line with `"env":"production"`; `auth.login_failed` lines carry a
  `reason` and no email (no `@`).
- **J.** When Render spun the instance down after 15 idle minutes, it logged
  `Shutting down gracefully` with `"signal":"SIGTERM"` (2026-12-17, 14:48:48 UTC).
- **K.** Latencies in the measurements table above.
- **L.** Cold start 23.81 s, status 200, still signed in; no `auth.refresh_token_reused` after any
  cold start.

Findings:

1. **A `DATABASE_URL` without `sslmode` was accepted.** The config check passed, and the API failed
   only at its first query (`connection is insecure`). Fixed: in production the API now refuses to
   start unless `DATABASE_URL` uses `sslmode=verify-full` and `REDIS_URL` is `rediss://`.
2. **With `TRUST_PROXY_HOPS=1`, every visitor shared Render's internal address** as their
   rate-limit key, so one person's failed logins would have limited everyone. Measured value: 4
   ([ADR 0013](adr/0013-client-ip-behind-proxy-chain.md)).
3. **Check F: a direct call to `onrender.com` with `X-Forwarded-For: 203.0.113.50` was counted
   under that address.** Per-IP login and sign-up limits can be bypassed by skipping Vercel; the
   per-account limit (hashed email) still holds. Accepted for now
   ([ADR 0013](adr/0013-client-ip-behind-proxy-chain.md)).
4. **A change to `render.yaml` deploys by itself, despite `autoDeployTrigger: 'off'`.** On
   2026-12-18 the smoke-test wrap-up was merged into `main` by mistake (PR #10, 12:24 IST) and
   reverted there (PR #11, 12:28), then went through `develop` (PR #12) and was released (PR #13,
   12:49). Render didn't deploy after #10: its `render.yaml` values (`TRUST_PROXY_HOPS` 4,
   `WEB_ORIGIN`) already matched the Dashboard. The revert put `TRUST_PROXY_HOPS` back to `'1'`
   in `render.yaml`, and the Blueprint sync deployed 9c39560 by itself (started 12:28, live
   12:29); #13 set it back to 4 and deployed 20d9cba the same way (started and live 12:49). Nobody
   clicked Manual Deploy, so production ran the old code with `TRUST_PROXY_HOPS=1` from 12:29 to
   12:49. [Render's docs](https://render.com/docs/infrastructure-as-code) say that a push that
   modifies the Blueprint file deploys the resources it adds or modifies, and that Dashboard
   values that conflict with it are overwritten at the next sync. They don't mention
   `autoDeployTrigger`; what we observed is that it covers ordinary commits only. A change to
   `render.yaml` that touches no setting doesn't deploy either, now observed too: PR #15 changed
   only a comment in `render.yaml` and was merged into `main` at 13:21 IST, and Render's Events
   show no deploy between 12:49 and 15:45. Changed: the
   `autoDeployTrigger` row and comment now state the exception, and
   [Deploying a change](#deploying-a-change-until-phase-16) applies migrations before the release
   is merged and checks the base branch of every pull request.
   **Confirmed again by the Phase 5 release:** it added `GITHUB_CLIENT_ID` and
   `GITHUB_CLIENT_SECRET` to `render.yaml`, and Render deployed 8c53eb2 by itself (Deploy started
   and live at 23:52 IST on 2026-12-18, no Manual Deploy). The secret had been set with **Save
   only** before the merge, and the deploy went live, so the production startup check found it.

## Known limitations

- **Cold starts.** The first request after 15 idle minutes waits while Render wakes the instance:
  about a minute according to Render, 23.81 s measured on 2026-12-18 (an earlier run about 24 s).
  Free tier only; paid instances don't sleep.
- **Argon2 on 0.1 CPU.** The hashing parameters were sized for a full core
  ([auth.md](auth.md#what-the-hashing-cost-buys)); on a tenth of one, each login takes longer and
  fewer fit in a second. Measured: a whole successful login, as the API times it (Argon2 plus the
  database and Redis calls), took a median of 193.5 ms (n=4); for comparison, one hash alone took
  49.6 ms on the laptop's full core. The parameters stay: they're the OWASP minimum. Since Phase 12 one
  hash runs at a time, so a burst of sign-ins waits in line instead of failing
  ([ADR 0034](adr/0034-password-change-and-account-deletion.md)).
- **Manual migrations and deploys,** run from one person's machine. Phase 16 moves both into CI.
- **Preview deployments** use the production API, and their sign-ins get `403`: `WEB_ORIGIN` trusts
  one origin. That's the CSRF check working, not a bug.
- **No channel binding** for the database connection yet (see above).
- **Runtime Cache allowance.** If the monthly reads or writes run out, the cache pauses; assumed to
  behave as misses, so every profile visit would wait for the API (and Render's cold start). To be
  confirmed the first time it happens; watch the usage in the Vercel dashboard.
- **"Not found" entries.** Anyone can request many valid-looking unknown names; each is cached as a
  miss for a few minutes, using cache writes, and so are random post ids. Only Vercel's firewall rule limits
  this: 3,000 requests a minute per address.
- **`200` for unknown profiles and capitalised URLs** (see [How the profile page is
  served](#how-the-profile-page-is-served)). Search engines read the `noindex` and the canonical
  link; a real `404`/`308` would need a `proxy.ts` running on every `/u/*` request.
- **GitHub snapshots go stale.** There is no background refresh (Render's free plan has no worker):
  a snapshot is as fresh as its last link or Refresh. At most 100 repositories, the most recently
  pushed ([ADR 0018](adr/0018-github-repo-snapshot-refresh.md)).
- **Any signed-in user can expire `latest-posts`** (through `refreshPostPages`), at most once per
  call; that only makes the next `/explore` visit fetch from the API. Each call counts against the person's
  200 identity lookups per 15 minutes.
- **`/explore` can be up to 60 s behind** other people's posts (the author's own change shows at
  once). After a week with no visit, the first visit waits for the API.
- **Any signed-in user can expire any post's comments** (`refreshComments`), at most once per call;
  that only makes the next visit to that post fetch its comments from the API. Limited like the action
  above.
- **Cached counts can be about a minute old** for signed-out visitors (signed-in viewers get live
  counts, above), and the comment count in a cached comments heading likewise.
- **Follower, following and post counts can be about a minute old** for signed-out visitors
  (Phase 8); signed-in viewers get live counts.
- **A follow list's cursor reveals a time:** when the follow in the page's last row was made
  ([api.md](api.md#follows)). It holds no user id.
- **The feed has no live updates** (Phase 9): new posts by followed people appear on the next visit once
  the loaded feed is 30 s old, or after a reload.
- **The feed's cost grows with the number of people followed:** 28.03 ms for 2,000 followees, 40.85 ms
  with index-only scans off (locally, [database.md](database.md#feed-phase-9)). No limit on follows yet.
- **Comments can't be edited,** and deleting a comment deletes its replies (by design, ADR 0022).
- **Reading has one limit for everything** (Phase 12): 300 requests at once and 20 a second per address. People
  behind one address, like a campus, share it.
- **No moderation of pictures** (Phase 10). Anyone signed in can post any picture. On free accounts Cloudinary
  checks uploads automatically, and flagged content can switch off **all** uploads (they answer `401`, ours
  `503`).
- **A deleted picture can stay visible for some minutes** to someone who has its address: we ask Cloudinary
  to clear its caches, which takes time, and browsers keep their own copy.
- **GitHub photos come from GitHub's servers,** which see the visitor's IP address
  ([ADR 0027](adr/0027-which-photo-is-shown.md)).
- **An animated WebP over 1 MB becomes a still picture:** the browser shrinks it before the API could refuse
  it as animated.
- **A failed deletion at Cloudinary has no timer:** it is tried again with the next upload, deletion or
  start, 10 minutes later at the earliest ([ADR 0026](adr/0026-unattached-images-and-their-cleaner.md)).
- **At most 5 uploads at a time,** for everyone together; a sixth is asked to try again.
- **Nobody has tested a real iPhone or Safari** (Phase 10).
- **The start page's test numbers are written by hand** (`lib/project-facts.ts`), with the day they were counted.
- **Pictures of shared links stay in chat apps** as they were when the link was first sent (Phase 14).
- **Search finds whole words only,** and corrects typos in names but not in posts. Two swapped letters, or a
  typo in a short name, are still missed ([ADR 0029](adr/0029-people-search.md)).
- **The limit on searches is per address:** people behind one address share it.
- **What people search for stands in the address** (`/search?q=…`), so it is in their browser history, and
  Vercel's request logs show it, in a request's details. Our logs don't.
- **An access token still works for up to 15 minutes** after the password was changed or the account deleted
  (Phase 12). It can't be revoked.
- **The limits kept in memory start fresh** whenever the API restarts, and so do all others while Redis is down.
- **A deleted account's username is free at once,** and someone else can take it.
- **Leaked passwords are accepted while Pwned Passwords is down** or slower than 2 seconds. The log says so.
- **Nobody is told by email that their password was changed:** we send no email yet.
- **Vercel's toolbar doesn't work on previews:** our Content-Security-Policy blocks it.

## Troubleshooting

- **Render build: an error from `corepack`.** Corepack couldn't fetch pnpm. Temporary fallback for
  `buildCommand`: `npm install -g pnpm@12.11.2 && pnpm install --frozen-lockfile --filter @devconnect/api... && pnpm --filter @devconnect/api build`.
- **Deploy fails with `Invalid environment configuration`.** The message names each variable at
  fault. Fix it under **Environment**; the previous deploy keeps serving meanwhile.
- **`SECURITY WARNING: The SSL modes 'prefer', 'require', and 'verify-ca'…`.** In production the
  API now refuses `sslmode=require` at startup, so this warning comes from tools run on your
  machine, for example the migration in step 3 with a hand-pasted Neon string (there `NODE_ENV` is
  `development`, so the production rules don't apply). The fix is the same: use
  `sslmode=verify-full`, or the step 3 snippet, which sets it for you.
- **`connection is insecure (try using sslmode=require)`.** `DATABASE_URL` has no `sslmode`. Add
  `?sslmode=verify-full`. The API itself now refuses to start with such a URL (the deploy fails
  with `Invalid environment configuration`), but other tools given the same URL still fail this
  way.
- **`function uuidv7() does not exist` while migrating.** The Neon project runs Postgres 17 or
  older. Nothing was changed (migrations run in one transaction); create a Postgres 18 project.
- **`403 FORBIDDEN` when signing in.** `WEB_ORIGIN` must equal the address bar's origin exactly
  (`https://`, no trailing slash, the production domain, not a per-deployment URL).
- **`ROUTER_EXTERNAL_TARGET_ERROR`, or 502/504 from Vercel.** The API didn't answer within 120 s:
  Render → Logs and Events.
- **`/api/v1/health/ready` answers 503.** The API can't reach Neon. Neon suspends a free project
  that used up its monthly compute until the next month: check its dashboard.
- **`relation "users" does not exist`.** The migrations weren't applied to this database (step 3).
- **`getaddrinfo ENOTFOUND …neon.tech` while migrating.** This computer can't look the name up. Nothing was
  changed. Try again, or use another network or DNS server (`1.1.1.1`). Seen on 2026-12-25.
- **`Connection terminated due to connection timeout` while migrating.** The database didn't answer in time,
  most likely because Neon was asleep. Nothing was changed: no query had been sent. Open
  `/api/v1/health/ready` on the website, wait for its answer, and try again. Seen on 2026-12-25, when the
  script waited 5 seconds; since Phase 13 it waits 30.
- **`TimeoutError` with `VercelRemoteCacheHandler: Failed to set …` in Vercel's log,** for a page that was
  served. Vercel paused the function during a background refresh. Harmless: the next visit refreshes again.
  Seen once, on `/explore`, on 2026-12-25.
- **A new colour or class is missing on the live site, but not locally.** The stylesheet was built from an old
  `globals.css`. Since Next.js 16.3 `next build` keeps a cache in `.next/cache/turbopack`, and Vercel brings it back
  for the next build. When packages and `globals.css` change together, `@tailwindcss/turbopack` 4.3.3 then reads the
  old text. The reviewer reproduced it 8 of 8 times with the release before Phase 13 and this one: the text on the
  orange buttons lost its colour (contrast 3.32 light, 1.9 dark). `turbopackFileSystemCacheForBuild: false` in
  `apps/web/next.config.ts` turns that cache off (right 3 of 3 times), for a few seconds more per build. Known
  upstream: [vercel/next.js#100326](https://github.com/vercel/next.js/issues/100326) and
  [tailwindlabs/tailwindcss#20584](https://github.com/tailwindlabs/tailwindcss/issues/20584); Tailwind's half is
  fixed in 4.3.5. If it ever happens again: Vercel → Deployments → Redeploy, without the existing build cache.

## What Phase 16 changes

- The API ships as the Phase 15 Docker image (`runtime: docker` in `render.yaml`).
- A GitHub Actions job applies migrations (expand → contract, guarded by an advisory lock), then
  triggers the deploy; `autoDeployTrigger` becomes `checksPass`.
- Database channel binding.
