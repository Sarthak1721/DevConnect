# 0033. Security headers for pages: a static Content-Security-Policy

- Status: Accepted
- Date: 2026-12-25

## Context

The API has sent security headers since Phase 1 (Helmet), the pages none. A Content-Security-Policy (CSP)
tells the browser what a page may load and run, so that injected HTML does less harm. React already escapes
all text, and the lint rule `react/no-danger` forbids the way around it; a CSP is the second line.

Next.js puts each page's data into inline `<script>` elements. A CSP can allow them all (`'unsafe-inline'`),
or exactly ours, by a nonce that changes with every response.

## Decision

**One fixed set of headers for every path except `/api`**, in `apps/web/src/lib/security-headers.ts`, sent by
`headers()` in `next.config.ts`: the CSP, `nosniff`, `Referrer-Policy`, `Permissions-Policy` and
`Cross-Origin-Opener-Policy`. HSTS is added by Vercel. The answers under `/api` keep the API's own.

What the CSP does:

- **Scripts** from our own site only, inline ones allowed, but no script attributes (`onerror="…"`) and no
  `eval`. These are what an injection usually needs: in the reviewer's test on eleven pages an injected
  `onerror`, a script from outside, `eval` and a request to another site were all blocked, and no page of ours
  violated the policy.
- **Requests** (`connect-src`) to our own site only: injected code can't send what it reads elsewhere with
  `fetch`.
- **Pictures** from our site, Cloudinary, GitHub's avatars, and `blob:` for the preview before an upload.
- **Nobody may frame us**, and we frame nobody.

Three things had to follow from it:

- `src/instrumentation-client.ts` tells Zod not to compile its schemas with `eval`.
- Our own `not-found.tsx` and `global-error.tsx`: the ones built into Next.js contain a `<style>` element.
- `next dev` gets `'unsafe-eval'`, inline styles and its websocket on top.

## Consequences

- `'unsafe-inline'` remains for scripts: a complete injected `<script>` element would run. React's
  escaping has to prevent that, as before.
- A new outside address in a page (a font, an embed, an image host) needs a line in the policy, or the browser
  refuses it.
- Vercel's toolbar on preview deployments is blocked. The previews themselves work.

## Alternatives considered

- **A nonce.** Next.js can only put it into pages rendered for each request, and its documentation calls nonces
  incompatible with Partial Prerendering. Every page would become dynamic, and the cached pages that hide the
  API's cold start (ADRs 0014 and 0016) would be gone.
- **Hashes of the inline scripts:** they contain the page's data, so they change with every post.
- **Trusted Types:** Turbopack's loader sets script addresses in a way it refuses.
- **Report-only:** reports need an endpoint that takes them, and a policy nobody violates can be enforced.
