# 0013. Finding the client IP behind Vercel, Cloudflare and Render

- Status: Accepted (the check F bypass is closed by [0032](0032-prove-requests-come-through-vercel.md))
- Date: 2026-12-18

## Context

The per-IP rate limits ([ADR 0012](0012-fixed-window-login-rate-limiting.md)) key on `req.ip`.
Behind proxies, Express finds that address in `X-Forwarded-For`, where each proxy appends the
address it received the request from. With `trust proxy` set to a number _n_
(`TRUST_PROXY_HOPS`), Express treats the _n_-th hop counting back from the API as the client and
ignores everything further left, which anyone could have written.

In production a browser request travels Vercel (the `/api/*` rewrite,
[ADR 0006](0006-auth-tokens-and-api-proxy.md)) → Cloudflare, which sits in front of Render →
Render's internal proxy → the API. The deployment smoke test measured this on 2026-12-17
(docs/deployment.md, check E), raising `TRUST_PROXY_HOPS` one step at a time from 1:

| Hop back from the API | Address seen                                      |
| --------------------- | ------------------------------------------------- |
| 1                     | Render's internal proxy (10.x)                    |
| 2                     | Cloudflare (104.22.x)                             |
| 3                     | Vercel's outgoing proxy (not observed separately) |
| 4                     | the visitor                                       |

At 1, every visitor shared Render's internal address as their rate-limit key, so one person's
failed logins would have limited everyone. 4 was the smallest value that showed the visitor's own
IP.

Check F then called Render directly (`https://devconnect-api-616r.onrender.com`, skipping Vercel)
with `X-Forwarded-For: 203.0.113.50`, and the attempt was counted under 203.0.113.50. On that path
fewer proxies append addresses, so with 4 hops trusted Express reaches an entry the caller wrote
itself. Anyone who calls Render directly can therefore choose the IP that the per-IP login and
sign-up limits count, and bypass them by rotating it.

## Decision

- `TRUST_PROXY_HOPS = 4`, written into `render.yaml` with the measured path in a comment. The
  smallest value that works is chosen because through Vercel a larger one would still _look_ right
  (Vercel overwrites `X-Forwarded-For`) while trusting more client-written entries elsewhere.
- **Accept check F's bypass for now**, until rate limiting is reworked (Phase 12) or deployment is
  (Phase 16). There are no real users yet, and the per-account limit (SHA-256 of the email, 10
  attempts per 15 minutes) doesn't depend on the IP, so guessing one account's password stays
  capped.

## Consequences

- Through Vercel, each visitor gets their own per-IP counters, as intended.
- Direct calls to Render can spread attempts over made-up addresses: the per-IP limits (`login-ip`,
  `register-ip`) don't stop someone who skips Vercel. Mass sign-ups and credential stuffing across
  many accounts are only slowed by Argon2's cost until this is fixed.
- The value depends on the hosting path. If Vercel, Cloudflare or Render change how many proxies
  they put in front of the API, it has to be measured again (check E); the comment in
  `render.yaml` says so.

## Alternatives considered

- **A shared secret header that only the Vercel path adds** (the rewrite sends it, the API refuses
  or doesn't trust requests without it). Closes the bypass, but it is a new secret to create,
  rotate and keep in both Vercel and Render, and the web app needs code that adds the header to
  every proxied request (how, in Next.js 16, is still to be checked). Worth it once there are real
  users; a candidate for Phase 16.
- **Allowing only Vercel's addresses at Render.** Works only if Vercel's outgoing addresses form a
  list that stays stable and if Render (or the API) can filter on it; neither has been checked for
  the free plans, and an allowlist that changes without notice would lock every visitor out.
- **Keying per-IP limits on another header** (for example one Vercel sets). A caller who skips
  Vercel can send any header they like, so this moves the problem instead of fixing it, unless the
  header is also authenticated, which is the first alternative.
- **Accept it for now (chosen).** No real users yet, the per-account limit still caps password
  guessing, and the proper fix belongs with the rate-limiting rework (Phase 12) or the deployment
  pipeline (Phase 16).
