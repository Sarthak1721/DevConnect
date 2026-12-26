# 0036. The API in one file

- Status: Accepted
- Date: 2026-12-26

## Context

Render's free plan stops the API after 15 quiet minutes, and the next visitor waits until it is back: 23.81 s,
measured on 2026-12-18. Our build used to bundle only our own code. Every package was still loaded from
`node_modules`, so Node.js opened, read and compiled 1,099 files at every start, on a tenth of a CPU.

## Decision

**esbuild puts everything into one file**, `dist/app.js`, except `argon2` and `sharp`. Those have compiled parts
and are loaded from `node_modules` as before. `scripts/build.mjs` says when a package has to stay outside.

**`dist/server.js` is what gets started.** It turns source maps on and then loads the app. The flag
`--enable-source-maps` did the same, but with it Node.js read the whole map at every start.

**pino-pretty runs in the same process**, in development only. It used to run in a worker thread, which looks for
files next to its own and can't work from inside a bundle.

|                                        | Before      | After     |
| -------------------------------------- | ----------- | --------- |
| Start on a tenth of a CPU (reviewer)   | 15.7–18.4 s | 4.0–5.2 s |
| Memory after the start (reviewer)      | 245 MiB     | 149 MiB   |
| Start on Sarthak's laptop, median of 7 | 2,929 ms    | 741 ms    |
| Working set there, once it is ready    | 254 MiB     | 104 MiB   |

## Consequences

- A cold start on production loses most of the time that is ours. Measured on production on 2026-12-26: from
  "Running 'node …'" to "listening" 3.6 s and 3.4 s, instead of a median of 12.1 s (16 starts from 22 to 25
  December, 10.9 to 15.3 s). The visitor waits 16.47 s until the refresh answers, instead of 23.81 s: Render's own
  part stays.
- **The first logged error is slow.** Node.js reads the source map only when a stack trace needs it. That blocks the
  API once, for 1.1 to 1.5 s on a tenth of a CPU, and takes about 40 MiB from then on (the reviewer's test).
- A new package with compiled parts, or one that looks for files next to its own, has to be added to the list in
  `scripts/build.mjs`. The browser tests run the built API, so a forgotten one shows up there.
- Tools that change a package while Node.js loads it, as automatic instrumentation does (Phase 17), find nothing to
  change: such a package has to stay outside too.

## Alternatives considered

- **Node's compile cache** (`module.enableCompileCache`): saves compiling but not opening 1,099 files, and
  gained little in the reviewer's test.
- **A startup snapshot** (`node --build-snapshot`): made for apps without native modules; ours has two.
- **Loading sharp only for the first upload:** saves a part of the start, and makes that upload slower instead.
