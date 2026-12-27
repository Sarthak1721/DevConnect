# DevConnect

A developer social and portfolio platform: profiles, verified GitHub projects, posts with pictures,
follows, a personalized feed and search. Built phase by phase as a production-style full-stack project.

> **Status:** Phases 0–14 are done and live at <https://dev-connect.vercel.app>. The hosting is free, so
> the first load after a quiet spell can take up to a minute. Next: Phase 15, Docker
> ([roadmap](#roadmap)).

## Tech stack

| Layer   | Technology                                                                        |
| ------- | --------------------------------------------------------------------------------- |
| Web     | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4                    |
| API     | Node.js 24, Express 5, TypeScript, Zod 4, pino                                    |
| Data    | PostgreSQL 18, Redis 8 (run locally with Docker Compose)                          |
| Tooling | pnpm 12 workspaces, ESLint 9, Prettier, Vitest 5, Playwright, GitHub Actions (CI) |

## Repository layout

```
apps/
  api/          Express REST API      → http://localhost:4000/api/v1
  web/          Next.js web app       → http://localhost:3000 (forwards /api/* to the API)
  e2e/          Browser tests of the built app (Playwright)
packages/
  shared/       Zod schemas + TypeScript types used by both apps
docker/         Init scripts for the local Postgres container
docs/           auth.md, security.md, testing.md, api.md, database.md, deployment.md, design/ and adr/ (Architecture Decision Records)
render.yaml     Render Blueprint: the API's production service, as code (docs/deployment.md)
```

## Getting started

### 1. Prerequisites

| Tool           | Version                       | How to install (Windows)                                                                                                                             |
| -------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js        | 24 LTS (see `.nvmrc`)         | [nodejs.org/en/download](https://nodejs.org/en/download): choose **v24** in the version menu (the site now defaults to 26), Windows Installer (.msi) |
| pnpm           | 12 (pinned in `package.json`) | `npm install --global pnpm@12`, then pnpm switches to the exact pinned version itself                                                                |
| Docker Desktop | Recent, WSL 2 backend         | [docker.com](https://www.docker.com/products/docker-desktop/)                                                                                        |
| Git            | Recent                        | [git-scm.com](https://git-scm.com)                                                                                                                   |

Two Windows details before you check:

- `npm` and `pnpm` start through small PowerShell scripts, which Windows blocks by default. Allow
  scripts for your own account once (no admin needed):
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- After installing Node.js or pnpm, open a **new** terminal. A terminal reads `PATH` (the list of
  folders it searches for programs) only when it starts.

Check your setup:

```powershell
node -v                 # v24.x
pnpm -v                 # 12.x
docker compose version  # prints a version, so Docker Desktop is running
```

### 2. Install dependencies

```powershell
pnpm install
```

### 3. Create your local environment files

These copies are git-ignored, so they never reach GitHub. If your `apps/api/.env` is older than
Phase 3, copy the example again (or add its `REDIS_URL`, `JWT_ACCESS_SECRET`,
`JWT_ACCESS_TTL_SECONDS` and `REFRESH_TOKEN_TTL_DAYS` lines): the API refuses to start without them.

```powershell
# Windows (PowerShell)
Copy-Item apps\api\.env.example apps\api\.env
Copy-Item apps\web\.env.example apps\web\.env.local
```

```bash
# macOS / Linux
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
```

GitHub linking (Phase 5) is optional locally: with `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`
left empty, the editor says linking isn't set up, and the seeded `aarav-mehta` still shows a linked
account. To try it, create your own development OAuth App with one Redirect URI,
`http://localhost:3000/api/v1/github/callback`, wildcard matching off
([docs/auth.md](docs/auth.md#github-account-linking)), and put its two values in `apps/api/.env`.

Image upload (Phase 10) is optional locally too: without the three `CLOUDINARY_…` values, uploads answer
"Image upload isn't configured" and everything else works. To try it, create a free Cloudinary account,
switch on **Strict transformations** (Settings → Security), put its three values in `apps/api/.env`, and
check them with `pnpm --filter @devconnect/api check:cloudinary`.

Then give the API its own secret for signing access tokens. Generate 32 random bytes and paste the
output after `JWT_ACCESS_SECRET=` in `apps/api/.env`:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Every environment (your laptop, CI, production) gets a different secret, and none is ever committed.

### 4. Start PostgreSQL and Redis, then create the tables

```powershell
pnpm infra:up       # starts both containers and waits until they report healthy
pnpm db:migrate     # applies the SQL migrations in apps/api/src/db/migrations
pnpm db:seed        # optional: 8 sample developers with posts, likes, comments and follows
```

Seeded accounts all use the password `seed-password-for-local-dev` (local development only).

### 5. Run the apps

```powershell
pnpm dev            # API on :4000 and web app on :3000, with hot reload
```

Open <http://localhost:3000>. "API online" at the end of the page means the browser reached the
API through the Next.js proxy. <http://localhost:4000/api/v1/health/ready> shows whether the API can
reach the database and Redis.

Create an account at <http://localhost:3000/register>, or sign in with a seeded one
(`aarav-mehta@example.com`, password `seed-password-for-local-dev`). How sign-in works:
[docs/auth.md](docs/auth.md).

## Scripts

Run from the repository root.

| Command                 | What it does                                                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`              | Start API and web app together (`dev:api` / `dev:web` for just one)                                                               |
| `pnpm build`            | Production builds: API bundle (`apps/api/dist`) and Next.js app                                                                   |
| `pnpm check`            | Format, lint, types and unit tests (no database needed)                                                                           |
| `pnpm lint`             | ESLint across the whole repo (`pnpm lint:fix` to auto-fix)                                                                        |
| `pnpm format`           | Format every file with Prettier (`format:check` only reports)                                                                     |
| `pnpm typecheck`        | TypeScript type checking in every package                                                                                         |
| `pnpm test`             | Unit tests, once (`pnpm --filter @devconnect/api test:watch` to watch)                                                            |
| `pnpm test:integration` | Integration tests against Postgres + Redis (`pnpm infra:up` first)                                                                |
| `pnpm test:coverage`    | Unit and integration tests, and how much of the code they reach (`pnpm infra:up` first)                                           |
| `pnpm test:e2e`         | Build, then test in Chrome, Firefox and WebKit ([docs/testing.md](docs/testing.md); `pnpm infra:up` first)                        |
| `pnpm e2e:serve`        | Start the built app as the browser tests see it, at <https://localhost:3443>                                                      |
| `pnpm load-test`        | How many people can use the API at once (after `db:seed:large` and `build`)                                                       |
| `pnpm bench:password`   | Time Argon2id hashing with the API's real parameters on this machine                                                              |
| `pnpm bench:likes`      | Time a burst of likes on one post and on many (API running locally)                                                               |
| `pnpm bench:feed`       | Compare two feed queries on the local database (after `db:seed:large`)                                                            |
| `pnpm bench:search`     | Time the search queries on the local database (after `db:seed:large --realistic`)                                                 |
| `pnpm bench:images`     | CPU time and bytes of processing an uploaded image (nothing needs to run)                                                         |
| `pnpm audit`            | Check every dependency against published security advisories                                                                      |
| `pnpm infra:up`         | Start Postgres + Redis containers                                                                                                 |
| `pnpm infra:down`       | Stop them (data is kept)                                                                                                          |
| `pnpm infra:reset`      | Stop them and delete the database volume                                                                                          |
| `pnpm infra:logs`       | Follow container logs                                                                                                             |
| `pnpm db:migrate`       | Apply pending migrations to the database in `DATABASE_URL`                                                                        |
| `pnpm db:generate`      | Write a migration for schema changes (see docs/database.md)                                                                       |
| `pnpm db:seed`          | Replace local data with a small sample dataset                                                                                    |
| `pnpm db:seed:large`    | Replace local data with 100k+ generated rows (`--posts 1000000` for more, `--realistic` for real-looking names, skills and texts) |
| `pnpm db:psql`          | Open a SQL prompt inside the Postgres container                                                                                   |

## Quality

Every pull request has to pass two jobs. How it all works: [docs/testing.md](docs/testing.md).

- **984 unit and 606 integration tests**, the latter against a real PostgreSQL and Redis. Together they reach 93 % of
  the API's statements. Races are tested as races: two devices at once, an account deleted while GitHub answers,
  twenty likes at the same moment.
- **164 browser tests** (67 in Chrome, 49 in Firefox, 48 in WebKit) against the built app over HTTPS, behind a stand-in
  for the production proxy. Every page is also checked for accessibility, light and dark, wide and narrow.
- **Tests of the tests:** 241 small mistakes were made on purpose in the code behind sessions, limits, uploads, lists
  and passwords, one at a time. 30 of them mattered and no test noticed. Now each of the 30 has a test that does.
- **Load test** of the API with the limits of its free hosting, a tenth of a CPU and 512 MB: **500 people at once**,
  each doing something every 5 to 15 seconds. 95 % of the requests took under 500 ms and none failed, in the lowest
  of three runs ([numbers](docs/testing.md#load-test)).
- **Fast start:** the API is ready after 4.0–5.2 s on a tenth of a CPU instead of 15.7–18.4 s, because everything it
  runs is in one file ([ADR 0036](docs/adr/0036-the-api-in-one-file.md)).

## Troubleshooting

- **`pnpm` (or `node`) "is not recognized as the name of a cmdlet".** It isn't installed, or this
  terminal was opened before you installed it. Install it (see Prerequisites), then open a new
  terminal.
- **`npm` or `pnpm` is blocked ("running scripts is disabled on this system").** Allow locally
  created scripts once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- **Ctrl+C on Windows prints `Terminate batch job (Y/N)?`, `Failed` and
  `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL`.** This is normal: the servers have stopped. Windows asks that
  question whenever Ctrl+C interrupts a script started through a `.cmd` file, and pnpm reports the
  interrupted scripts as failed. If the `PS D:\DevConnect>` prompt is already back, don't type an
  answer; you are back in PowerShell.
- **`next dev` offers to upgrade Next.js with a coding agent.** It found a security advisory for the
  installed version. Choose **Skip** (or wait 10 seconds), then upgrade deliberately: see
  [ADR 0008](docs/adr/0008-dependency-security-updates.md).
- **`Invalid environment configuration` mentioning `NODE_ENV`, `DATABASE_URL`, `REDIS_URL` or
  `JWT_ACCESS_SECRET`.** Your `apps/api/.env` is older than the code. Copy `apps/api/.env.example`
  again (or add the missing lines), and generate a secret as shown in step 3.
- **`Redis unreachable: rate limits are counted in this process`.** Redis isn't running: `pnpm infra:up`. The
  API still works (readiness says `degraded`); only linking GitHub doesn't.
- **`403 FORBIDDEN` when signing in from the browser.** Open the app at exactly
  `http://localhost:3000`, the `WEB_ORIGIN` in `apps/api/.env`. `http://127.0.0.1:3000` is a
  different origin to the browser, so the CSRF check refuses it.
- **`403 FORBIDDEN` ("must come from the DevConnect web app") from curl or Postman.** The auth
  endpoints that use cookies require an `Origin` header (CSRF protection). Add
  `-H "Origin: http://localhost:3000"`; see [docs/api.md](docs/api.md).
- **Signed out after every page reload.** The session cookie only works on `http://localhost:3000`
  (or HTTPS). Opening the app through your computer's network IP (`http://192.168.…`) makes the
  browser drop it, because it is a `Secure` cookie.
- **`429 RATE_LIMITED` while testing logins.** Ten attempts per account per 15 minutes. Wait, or
  clear your local counters: `docker compose exec redis redis-cli FLUSHDB`, then restart the API (it remembers
  refusals itself).
- **`Database unreachable` when the API starts, or `connect ECONNREFUSED 127.0.0.1:5432`.** Postgres
  isn't running: start Docker Desktop, then `pnpm infra:up`. The API keeps running, and
  `/api/v1/health/ready` answers 503 until the database is back.
- **`relation "users" does not exist`.** The tables haven't been created yet: `pnpm db:migrate`.
- **`password authentication failed for user "devconnect"`.** The database volume was created with
  other credentials. `pnpm infra:reset`, `pnpm infra:up`, `pnpm db:migrate` (this deletes local data).
- **Port 5432 or 6379 is already in use** (for example by a locally installed PostgreSQL). Create a
  `.env` file in the repository root with `POSTGRES_PORT=5433` (or `REDIS_PORT=6380`); Docker Compose
  reads it. Use the same port in `DATABASE_URL` and set `TEST_DATABASE_URL` for the integration
  tests (e.g. `postgresql://devconnect:devconnect@127.0.0.1:5433/devconnect_test`).
- **`pnpm infra:up` fails to connect to Docker.** Start Docker Desktop and wait until it says it is
  running.
- **Changed `docker/postgres/init/*.sql` but nothing happened.** Init scripts only run on an empty
  volume. Run `pnpm infra:reset`, then `pnpm infra:up`.
- **Git warns about CRLF line endings.** The repository enforces LF (`.gitattributes`). Run
  `git config --global core.autocrlf false` once.

## Documentation

- [Authentication](docs/auth.md): tokens, cookies, sessions, passwords, threats and defences.
- [Security](docs/security.md): what protects what, all limits, deleting an account, replacing a secret.
- [Testing](docs/testing.md): the kinds of tests, how to run and write them, and what they can't see.
- [API reference](docs/api.md): every endpoint, its request, responses and error codes.
- [Database](docs/database.md): schema, indexes and the queries they serve, migrations, seeds.
- [Deployment](docs/deployment.md): Vercel, Render, Neon and Upstash setup, deploys, smoke-test
  checks and measurements.
- [Design](docs/design/README.md): colours, text, the line, and a drawing of every page.
- [Architecture Decision Records](docs/adr/README.md): the reasoning behind each major choice.

## Roadmap

- [x] Phase 0: Requirements and architecture
- [x] Phase 1: Project setup
- [x] Phase 2: Database design
- [x] Phase 3: Authentication
  - [x] Deployment smoke test (auth only, free tiers)
- [x] Phase 4: User profile
- [x] Phase 5: GitHub integration
- [x] Phase 6: Posts
- [x] Phase 7: Comments and likes
- [x] Phase 8: Follow system
- [x] Phase 9: Personalized feed
- [x] Phase 10: Image upload
- [x] Phase 11: Search
- [x] Phase 12: Security and rate limiting
- [x] Phase 13: Testing
- [x] Phase 14: Frontend polish
- [ ] Phase 15: Docker
- [ ] Phase 16: Deployment
- [ ] Phase 17: Monitoring and production hardening
- [ ] Phase 18: Documentation
