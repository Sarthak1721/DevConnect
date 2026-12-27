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
  red line pass. Four tests use it, and a fifth needs a reason as good as theirs:
  - the lost answer, "the API doesn't answer" and the start page's sentence about the API: they break the network on
    purpose;
  - "a deleted account is gone from every page", only for one exact line each in Firefox
    (`TypeError: Error in input stream`) and WebKit (`TypeError: Load failed`). The app leaves the page as soon as
    the deletion is done. The rest of the Server Action's answer, the refreshed page, is cut off then, and these two
    report it. People see nothing of it.
- One line passes everywhere: Firefox reports a font that was still on its way when the test left the page
  (`downloadable font: download failed`, only with the status for "cut off"). A font that is missing or refused
  has another status, and still fails the test.
- A Server Action sends its result first and the refreshed page behind it. A test that leaves the page after one
  waits for the end of the answer (`untilCacheKnows` in `support/steps.ts`), or the same line appears.
- **Never touch the clipboard of the computer.** A test of copy or paste gives the page a `navigator.clipboard` of its
  own, or a paste event made in the page (`editor.spec.ts`). Real Ctrl+V pastes whatever you copied last.
- **Take only the path of a share picture** (`share.spec.ts`). The built app writes the address of the real site into
  `og:image`, and a test must not go there.
- `layout-shift.spec.ts` loads pages slowly, in Chrome only, and fails when something jumps. Its message names what did.
  Our fonts come at full speed there: after the first text, chance would decide, because any name can take one line
  more in one font than in the other. A test of its own compares how wide text is before and after our font arrives.
  It doesn't trust Playwright's `networkidle`, which can come before a slow page has started to ask for anything.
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

| Run on GitHub, 2026-12-26 | Result     | p95 there | p95 with 100 more | CPU per request | Memory, at most |
| ------------------------- | ---------- | --------- | ----------------- | --------------- | --------------- |
| 1                         | 500 people | 171 ms    | 757 ms            | 0.8 ms          | 75 MiB          |
| 2                         | 700 people | 361 ms    | 2,398 ms          | 0.7 ms          | 78 MiB          |
| 3                         | 500 people | 265 ms    | 2,066 ms          | 0.9 ms          | 74 MiB          |

Two more runs the same day: 500 people each, p95 202 and 216 ms.

No request failed. After SIGTERM the API was gone within 68 to 151 ms, with more than 200 connections open. On the
reviewer's machine, with the same limits: 500 people, p95 401 ms (1,060 ms with 600).

The CPU is what runs out. A tenth of one is 100 ms of work a second, and under load a request takes 0.7 to 1.0 ms of
it, depending on GitHub's machine. So the API can answer 100 to 140 requests a second, which is what 500 to 700 people
send.

What it leaves out: Neon and Upstash with their distance and their limits, Vercel, signing in (slow on purpose),
uploads, and a cold start.

## Measured

On Sarthak's laptop (i7-14700HX, Windows 11, Node.js 24.24.0), 2026-12-26, each run alone.

| What                                  | Result                                                                      |
| ------------------------------------- | --------------------------------------------------------------------------- |
| Unit tests                            | 984: shared 314, web 315, API 355 (2026-12-27)                              |
| Integration tests                     | 606 in 232 s                                                                |
| Coverage of the shared package        | 97.3 % of statements, 94.4 % of branches                                    |
| Coverage of the API                   | 92.8 % of statements, 90.8 % of branches                                    |
| Every browser test 20 times           | 1,820 passed, 0 failed (Chrome 800, Firefox 520, WebKit 500)                |
| How long that took, 4 tests at a time | Chrome 51.2 min, Firefox 8.3 min, WebKit 16.8 min                           |
| Jobs on GitHub                        | Tests and build 3 min 18 s, browser tests 4 min 3 s, load test 11 to 13 min |

The times of the browsers can't be compared with each other: only Chrome runs the accessibility checks, and the
laptop was plugged in for some runs and on battery for others.

Those repetitions found two mistakes in the tests themselves. Firefox complained when a page was left in the
middle of a Server Action's answer (see "How to write one"). And the stand-in for Vercel opened a new connection to
Next.js for every file, until Windows had no port left; it uses its connections again now.

**Phase 14, 2026-12-27.** 164 browser tests (Chrome 67, Firefox 49, WebKit 48) take 3.0 to 3.2 minutes, 4 at a time, and
the 48 in Linux's WebKit pass too. The files with new tests, 10 times each: 1,039 passed, 1 failed. The one was a mistake
in the app: a tab that was just starting could miss a theme chosen in another tab. After the fix that test passed 40 of 40
times in WebKit, and its file 10 times in all three browsers (150 passed).

**GitHub's machine showed what the laptop couldn't.** On the pull request `layout-shift.spec.ts` was red: 0.24 on a post
and 0.23 on a profile, where 0.05 is allowed. Following that up brought three mistakes in the app:

- Until our font arrives the text stands in Arial, and Linux has none. There it stood in a font 15 % wider, and whole
  pages moved. Now Arial's twins on Linux are named too, and headings have a stand-in of their own: of 2,100 names on a
  wide screen, 46 take one line more or less when our font arrives; it was 234.
- When a post arrived before its comments, their placeholder jumped into sight: 0.15 on a phone. Now it waits.
- On one's own profile "Follow" became the wider "Edit profile", and a name that just fitted needed a second line: 0.30
  on a wide screen. Now the buttons are equally wide.

To find the last two, the reviewer held back every request of ten pages, one at a time, on the server and in the browser:
127 visits, on a phone and a wide screen, now 0.015 at most. With the new tests there are 169 browser tests (Chrome 70,
Firefox 50, WebKit 49).

**Do the tests notice a mistake?** On 2026-12-25 the reviewer made 241 small ones in the code behind sessions, limits,
uploads, lists and passwords, one at a time (`>` became `>=`, a call or an SQL condition was gone), and ran the tests
after each. They noticed 175. Of the other 66, 28 change nothing, 8 touch only a log line, and 30 were gaps. Each of
the 30 has a test now, and all 30 are noticed.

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
- **How it looks.** Nothing compares screenshots. axe finds missing labels and weak contrast, not an ugly page. After a
  change, look at the page beside its drawing ([design/README.md](design/README.md)), light and dark, from 320 to 1280 px.
- **Stopping gracefully, on Windows.** Windows has no SIGTERM. The load test in a container checks it.
