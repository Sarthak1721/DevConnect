# 0032. Proving that a request came through our website

- Status: Accepted (closes check F of [ADR 0013](0013-client-ip-behind-proxy-chain.md))
- Date: 2026-12-25

## Context

The API is public at its Render address. Whoever calls it there, without Vercel in front, chooses the address
that the per-address limits count (check F, 2026-12-17), and can rotate it for every request. All limits per
address are worthless as long as that works.

Our own server code (Server Components, Server Actions) calls Render directly too, for all visitors
together, from a few Vercel addresses. It must not share one visitor's limit.

## Decision

**A shared secret in one header**, `x-devconnect-via` (a constant in `packages/shared`):

| Value           | Set by                                          | On                               |
| --------------- | ----------------------------------------------- | -------------------------------- |
| `edge:<secret>` | Vercel, by a request transform in `vercel.json` | every browser request to `/api`  |
| `web:<secret>`  | `serverFetch` in `apps/web/src/lib/server`      | every call our server code makes |

Vercel's `set` replaces whatever a visitor sent under that name.

**The gate** is the API's first middleware, before the request logger. It compares with every secret in
`PROXY_SECRETS` in constant time, notes `edge`, `web` or `direct` on the request, and deletes the header, so
that no log line can contain it. Then, in this order: `GET /api/v1/health` answers; with
`REQUIRE_PROXY_SECRET=true` a `direct` request gets 403; every request except `web` counts against its
address ([ADR 0031](0031-token-buckets.md)).

**Two steps to switch it on.** The secret alone changes nothing except the log field `via` and the health
check's `via`. Only when that shows `edge` through Vercel is `REQUIRE_PROXY_SECRET` set. Setting it back to
`false` undoes everything. The API refuses to start when it is `true` and there is no secret.

**Two secrets at a time** make replacing one possible without a gap: add the new one at Render, change it at
Vercel and redeploy, remove the old one at Render.

## Consequences

- Called directly, Render answers 403 and the health check, nothing else. The visitor's address can be
  trusted, because only Vercel's path is left.
- The health check stays open: Render restarts a service that doesn't answer it. It touches no database.
  Because it answers before Helmet and the logger, it has no `X-Request-Id`.
- One more secret to keep, in two places. If they differ, every visitor gets 403: the release checks for it
  before switching on.
- `vercel.json` can't import the constant; a test compares them.
- A changed variable at Vercel reaches new deployments only.
- Locally nothing is configured and nothing is checked.
- This proves the path, not the person. Tokens, ownership checks and the Origin check stay as they are.

## Alternatives considered

- **A `proxy.ts` in Next.js that adds the header:** a function call for every API request, on a plan with
  limited ones. The transform runs in Vercel's router.
- **Allowing only Vercel's addresses at Render:** the free plans offer no stable list, and Vercel's addresses
  are shared with every other Vercel customer.
- **Signing each request (HMAC over path and time):** also protects against a leaked header, but needs code on
  every request, and the header only travels inside TLS between Vercel and Render.
- **mTLS or a private network:** not available on the free plans.
