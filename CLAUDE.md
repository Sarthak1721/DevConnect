# DevConnect: instructions for Claude Code

DevConnect is a developer social and portfolio platform, built phase by phase (roadmap in
`README.md`) as Sarthak's portfolio project. Its values: depth over features, understanding over
copied code, measured results over claimed ones, production thinking over basic CRUD.

## How we work

- Sarthak owns the project and decides. Each phase's design comes from his reviewer (Claude in the
  Claude app) as a written brief. Your job: implement the brief, verify it, report.
- Start every phase in plan mode. Sarthak has the plan reviewed before you edit anything.
- If the brief is unclear, contradicts the code or these rules, or you would design something
  differently: stop and ask. Don't improvise around it.
- Work in small steps; after each one the code builds and the tests pass.
- Sarthak is learning from this project: when you explain, say what changed, why, and where (file
  and function), in plain words.

## Stack (fixed: don't switch or add technologies)

pnpm 12 workspaces · Node.js 24 · TypeScript · Next.js 16 App Router + React 19 + Tailwind 4
(`apps/web`) · Express 5 + Drizzle ORM + PostgreSQL 18 + Redis (`@redis/client`) (`apps/api`) ·
Zod 4 schemas shared through `packages/shared` · Vitest 5 · pino logs · GitHub Actions CI.

Next.js 16 differs from older versions: read `apps/web/AGENTS.md` before changing the web app.

## Where things are

- `apps/api/src/modules/<feature>/`: routes → controller → service → repository. The `auth` module
  is the reference: read it before writing a new module.
- Unit tests sit next to the code (`*.test.ts`); API integration tests (real Postgres and Redis)
  are in `apps/api/tests/integration/`; browser tests of the built app are in `apps/e2e/`.
- `docs/api.md` (envelopes, error codes, endpoints), `docs/database.md` (schema, indexes,
  migrations), `docs/testing.md`, `docs/auth.md`, `docs/security.md`, `docs/deployment.md`, `docs/adr/` (decisions).
  Read the doc for an area before changing it.
- `docs/design/`: the rules and drawings for everything people see. Read its `README.md` before changing the look of
  a page. Colours and text sizes come from `apps/web/src/app/tokens.css`: never a colour or `text-sm` in a component.

## Commands (repository root)

- `pnpm install --frozen-lockfile` · `pnpm dev` (API :4000, web :3000)
- `pnpm check`: format, lint, typecheck, unit tests
- `pnpm format`: applies the format. Never run Prettier inside a package folder: there it doesn't see
  the root's `.prettierignore`
- `pnpm infra:up`, then `pnpm test:integration` (Docker Desktop must be running: if it isn't, ask
  Sarthak to start it)
- `pnpm test:e2e`: builds, then tests in Chrome, Firefox and WebKit (`pnpm infra:up` first). One file in one
  browser: `pnpm test:e2e sign-up --project=firefox`. `pnpm e2e:serve`: the same app, to click through
- `pnpm test:coverage`: unit and integration tests, and how much of the code they reach
- `pnpm build` · `pnpm audit`
- `pnpm load-test`: how many people at once (`pnpm db:seed:large` and `pnpm build` first)
- `pnpm db:generate` after a schema change · `pnpm db:migrate` · `pnpm db:seed` (local only;
  replaces all local data)

A task is done only when `pnpm check`, `pnpm test:integration`, `pnpm build` and `pnpm audit` all
pass, and `pnpm test:e2e` too when the web app or an answer of the API changed. A change
limited to Markdown files and `.claude/` needs only `pnpm check`. Read the full output: warnings count too.

## Never

1. Never read, print, create or edit `.env` files, and never print environment values (`env`,
   `printenv`, `Get-ChildItem Env:`). A new variable goes into `apps/api/src/config/env.ts`
   (validated) and `.env.example` (placeholder); Sarthak fills in real values himself.
2. Never put a secret (password, JWT secret, API key, token, connection string) in code, tests,
   docs, commits, logs or your replies. Never generate production secrets or handle production
   connection strings: Sarthak does that in his own terminal and the platforms' dashboards.
3. Never log passwords, tokens, cookies, emails or other personal data (see `lib/logger.ts`).
   Production error responses never contain stack traces.
4. Never add a dependency without asking first, with the reason. Follow ADR 0008: the newest
   version that is patched and at least 24 hours old; never bypass `minimumReleaseAge`; never add
   an `allowBuilds` entry or an audit exception without asking.
5. Never commit to `develop` or `main`, force-push, rewrite pushed history, or open or merge pull
   requests. Push only after Sarthak says yes.
6. Never edit a migration that has been applied. Schema changes go through `pnpm db:generate`, and
   must work with the code still running (expand, then contract). Never run migrations or seeds
   against anything except the local Docker database.
7. Never weaken a check to make it pass: no skipped tests, `eslint-disable`, `@ts-ignore`,
   `as any` or loosened config. Fix the cause, or stop and report.
8. Never invent numbers. A measurement comes from a command you ran (quote its output); anything
   else is "To be measured".
9. Never delete files, discard changes or reset state (`git reset --hard`, `git clean`,
   `git checkout --`, `pnpm infra:reset`, `pnpm db:seed`, `pnpm db:seed:large`) without asking.
   Never import `seed/dev.ts` or `seed/large.ts` from other code: both wipe data as soon as they
   are loaded (`seed/dev-data.ts` is safe to import).
10. Never change `.github/`, `render.yaml` or deployment settings unless the brief asks for it.
11. Never leave background processes (dev servers, watchers) running when you finish.

## Always

- One branch per phase, from an up-to-date `develop`: `feature/phase-N-<name>` (or `fix/…`,
  `chore/…`). Conventional Commits, subject at most 72 characters.
- Tests with every change: unit tests for logic, integration tests for endpoints and SQL, a browser test for
  every flow people see (how to write one: `docs/testing.md`).
- Validate all input with Zod (in `packages/shared` when the web app needs the schema too). Keep
  the response envelope, error codes and layering described in `docs/api.md`.
- Parameterized SQL only; ownership checks inside the SQL (`WHERE … AND author_id = $user`);
  keyset pagination for lists.
- Every endpoint that writes or is expensive has a rule in `RATE_LIMITS` (`apps/api/src/lib/rate-limit.ts`).
  Refresh, logout and logout-all are the exceptions: only the rule per address applies to them.
- Server code of the web app calls the API through `serverFetch`, never `fetch` directly.
- A page that loads anything from a new outside address needs it in `apps/web/src/lib/security-headers.ts`.
- Browser code must run in Safari 16.4, Chrome and Edge 111 and Firefox 128 (the oldest that Next.js 16
  and Tailwind 4 support). Check MDN before using a newer browser function: one that is missing can
  take the whole page down.
- Comments explain why, in plain English, like the existing code.
- Update the docs in the same change: `docs/api.md` for endpoints, `docs/database.md` for the
  schema, and a new ADR (`docs/adr/`, next number, same format) for each significant decision,
  with the alternatives considered.
- Commands for Sarthak to run must work in Windows PowerShell 5.1: no `&&` (use `;` or separate
  lines), `curl.exe` instead of `curl`.

## When something fails

Report in this order: the error, why it happened, the file, the section, the fix, why the fix
works, how to verify it. Keep environment problems (Docker not running, ports, network) separate
from code problems.

## End-of-task report

When a task is finished, or you stop, reply with this report. Nothing secret goes in it.

1. **Summary**: two or three sentences.
2. **Branch and commits**: hash and message of each; pushed or not.
3. **Files changed**: a table of file | what changed | why.
4. **Decisions**: every choice the brief didn't dictate, and the alternative you rejected.
5. **Verification**: each command you ran and its result (test counts; format, lint, typecheck,
   build and audit status), quoted from the output.
6. **Measurements**: value, command, conditions; or "To be measured".
7. **Deviations and problems**: where you departed from the brief, what failed, how you fixed it.
8. **For Sarthak**: what he must do himself (dashboards, secrets, merges), a Conventional
   Commits title for the pull request (at most 72 characters), and how he can check your work.
9. **Open questions**.
