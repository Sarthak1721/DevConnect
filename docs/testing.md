# Testing

What is tested where, how to run it, how to write a browser test, and what no test here can see.

## Kinds of tests

| Kind        | Where                           | Runs against                                                       | Command                             |
| ----------- | ------------------------------- | ------------------------------------------------------------------ | ----------------------------------- |
| Unit        | next to the code, `*.test.ts`   | one function; no database, no network                              | `pnpm test` (part of `pnpm check`)  |
| Integration | `apps/api/tests/integration`    | the API with a real PostgreSQL and Redis; fakes for other services | `pnpm test:integration`             |
| Browser     | `apps/e2e/tests`                | the **built** app in Chrome, Firefox and WebKit                    | `pnpm test:e2e` (builds first)      |
| Load        | `apps/api/scripts/load-test.ts` | the built API and more and more people                             | `pnpm load-test`, or GitHub Actions |

Integration, browser and load tests need `pnpm infra:up`. Each uses a database of its own and leaves your
development data alone; only the load test runs on `devconnect`, after `pnpm db:seed:large`, and removes what it
wrote.

`pnpm test:coverage` runs the unit and integration tests of the API and the shared package and says how much of
the code they reach. It fails when that falls below the thresholds in `apps/api/vitest.coverage.config.ts` and
`packages/shared/vitest.config.mjs`. They sit just below today's values: a guard against new code without tests,
not a goal. A line that ran isn't a line that was checked. To see whether a test checks something, make the
mistake it is meant to find and watch it fail.

## Browser tests

Once per computer, download the browsers (several hundred MB, into your user profile):

```powershell
pnpm --filter @devconnect/e2e exec playwright install chromium firefox webkit
```

Then:

```powershell
pnpm test:e2e                                    # build, then everything
pnpm test:e2e sign-up --project=firefox          # one file, one browser
pnpm --filter @devconnect/e2e browser sign-up    # without building: only when the app hasn't changed
```

To watch one test, add `--project=chrome --headed`. To go through it step by step, add `--debug`. After a failure
in CI, download the `browser-tests` artifact from the run and open its report:
`pnpm --filter @devconnect/e2e exec playwright show-report <folder>`. Its trace shows the page at every step.

`pnpm e2e:serve` starts the same app without tests, at <https://localhost:3443>, so you can click through it. The
browser warns about the certificate, which is made up at every start. Use a private window: `localhost` shares its
cookies between ports, so you would be signed out of `pnpm dev`.

### What runs

`apps/e2e/servers/start.ts` starts everything and stops it again ([ADR 0035](adr/0035-browser-tests-against-the-built-app.md)):

```
browser ── https://localhost:3443 ── stand-in for Vercel ─┬─ /api/*  → built API  ─ PostgreSQL, Redis
                                     (proxy secret,       │                       ─ fakes: GitHub, Cloudinary,
                                      visitor's address)  │                               Pwned Passwords
                                                          └─ the rest → built Next.js
```

It reads no `.env` file. Its secrets are made up at every start.

### How to write one

- **Make your own people.** `newPerson()` registers somebody through the real API, `signedIn(person)` opens a
  browser signed in as them, `visit()` one of a stranger. Each has cookies and an address of its own.
- Tests run at the same time, in any order, many times. So nothing is cleaned up, and nothing counts on the
  database being empty.
- Find things as a person does, by role and label. No test ids.
- After a click, wait for what the page itself says, or for the new address. Only then look from elsewhere, for
  example as another visitor. Never wait for a number of seconds.
- Look for a post on its author's profile, not on `/explore`: there, other tests' posts push it down. A test that
  is about `/explore` writes its post through the page, because only the web app refreshes that cached list.
- A GitHub account is a random number below 100,000,000. The fake makes one up for any number.
- The safety net (`support/safety-net.ts`) watches every page and fails the test for a violated security policy, an
  uncaught error, a red line in the console or a request that leaves this machine. `allowConsole` lets one kind of
  red line pass. Three tests use it, and a fourth needs a reason as good as theirs:
  - the lost answer, and "the API doesn't answer": they break the network on purpose;
  - "a deleted account is gone from every page", only in Firefox and only for the exact line
    `TypeError: Error in input stream`. The app leaves the page as soon as the deletion is done. The rest of the
    Server Action's answer, the refreshed page, is cut off then, and Firefox reports it.
- A Server Action sends its result first and the refreshed page behind it. A test that leaves the page after one
  waits for the end of the answer (`untilCacheKnows` in `support/steps.ts`), or the same line appears.
- Every flow people see has a test. A new page also goes into the list in `support/world.ts`, which the checks
  for titles, headings and accessibility go through.
- Never bend a test around a mistake in the app, and never leave out a browser to make it pass.

## Load test

How many people can use the API at once on Render's free plan? `pnpm load-test` starts the built API and lets
people use it: everyone does one thing every 5 to 15 seconds, from an address of their own, in the proportions
written down in `apps/api/scripts/load-test/people.ts`. It begins with 100 people and adds 100 at a time, a minute
each, until 95 % of the requests no longer finish within 500 ms, or one fails. The step before that is the
result.

With `LOAD_TEST_LIMITS=docker` (Linux only) the API runs in a container with a tenth of a CPU and 512 MB. The
workflow "Load test" does this on GitHub: by hand, or when the test itself changes. It is evidence, not a gate,
because GitHub's machines differ. The README quotes the lowest of three runs.

| Run                                 | Result         | Memory          |
| ----------------------------------- | -------------- | --------------- |
| The reviewer's two, while designing | see below      | 140 and 144 MiB |
| GitHub Actions, three runs          | To be measured | To be measured  |

The reviewer's p95: 31 and 36 ms with 200 people, 96 and 100 ms with 300, 391 and 1,403 ms with 400, 275 and
1,169 ms with 500; no request failed.

What it leaves out: Neon and Upstash with their distance and their limits, Vercel, signing in (slow on purpose),
uploads, and a cold start.

## Measured

On Sarthak's laptop (i7-14700HX, Windows 11, Node.js 24.24.0), 2026-12-26, each run alone.

| What                                  | Result                                                       |
| ------------------------------------- | ------------------------------------------------------------ |
| Unit tests                            | 875: shared 314, web 206, API 355                            |
| Integration tests                     | 606 in 232 s                                                 |
| Coverage of the shared package        | 97.3 % of statements, 94.4 % of branches                     |
| Coverage of the API                   | 92.8 % of statements, 90.8 % of branches                     |
| Every browser test 20 times           | 1,820 passed, 0 failed (Chrome 800, Firefox 520, WebKit 500) |
| How long that took, 4 tests at a time | Chrome 51.2 min, Firefox 8.3 min, WebKit 16.8 min            |
| Both CI jobs                          | To be measured                                               |

The times of the browsers can't be compared with each other: only Chrome runs the accessibility checks, and the
laptop was plugged in for some runs and on battery for others.

Those repetitions found two mistakes in the tests themselves. Firefox complained when a page was left in the
middle of a Server Action's answer (see "How to write one"). And the stand-in for Vercel opened a new connection to
Next.js for every file, until Windows had no port left; it uses its connections again now.

## What no test here can see

- **Vercel, Render, Neon and Upstash themselves.** The stand-in is our idea of Vercel. The checks after each release
  ([deployment.md](deployment.md)) stay.
- **Safari on a real iPhone.** WebKit here is its engine with an iPhone's size, without its keyboard, gestures or
  private relay.
- **The error pages of `/p/<id>` and `/u/<name>`.** They appear when the API fails for Next.js itself. The tests can
  only disturb what the browser asks for.
- **A lost answer after more than 10 seconds.** The browser test reloads at once, within the grace period, where the
  old cookie still works anyway. The later path is covered by
  `apps/api/tests/integration/refresh-lost-answer.test.ts`.
- **How it looks.** Nothing compares screenshots. axe finds missing labels and weak contrast, not an ugly page.
- **Stopping gracefully, on Windows.** Windows has no SIGTERM. The load test in a container checks it.
