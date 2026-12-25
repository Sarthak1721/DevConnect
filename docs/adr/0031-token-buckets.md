# 0031. Rate limits: token buckets in Redis, in memory for volume and when Redis fails

- Status: Accepted (replaces [0012](0012-fixed-window-login-rate-limiting.md))
- Date: 2026-12-25

## Context

The fixed windows of ADR 0012 had four known weaknesses: up to 2L requests around a window's edge; no limit
at all while Redis is down; an IPv6 user could pick a new address for every request; and a script that kept
guessing after its refusal still cost four Redis commands per attempt, of the 500,000 a month in Upstash's
free plan (past that, every command fails). Reading had no limits, and Render's free plan has a tenth of a
CPU.

## Decision

**A token bucket in one number.** A rule allows L requests at once and gives one back every I = W / L.
Instead of tokens we store the moment the bucket is full again:

```
next = max(fullAt, now) + I;   wait = next − now − L · I;   wait > 0 → refused, else fullAt = next
```

There is no edge to exploit, and the wait is exact: it becomes `Retry-After`, rounded up to seconds. Every
interval is a whole number of milliseconds (a test checks this).

**In Redis, one script for all buckets of a request.** Nothing else runs in between, and nothing is taken
unless every bucket allows it: a refusal by the address' bucket costs the account's bucket nothing. The time
is Redis' own, so API instances with different clocks agree.

**A refusal is remembered** in the process until its wait is over. A guessing script costs no Redis command
after its first refusal: 200 wrong sign-ins used 800 commands, now 64 (the reviewer's test).

**When Redis fails, the same buckets are kept in memory.** Before, everyone got through: 60 of 60 wrong
sign-ins in the reviewer's test. Now 10 do. A warning is logged at most once a minute.

**Where a bucket lives** depends on what it's for. Guessing, sign-ups and spam: Redis, because these limits
must survive a restart and hold across instances. Sheer volume: memory, because it's cheap there and a
restart does no harm.

| Rule               | L per W        | Counted per          | Lives in |
| ------------------ | -------------- | -------------------- | -------- |
| `login-account`    | 10 per 15 min  | SHA-256 of the email | Redis    |
| `login-ip`         | 50 per 15 min  | address              | Redis    |
| `register-ip`      | 30 per hour    | address              | Redis    |
| `password-confirm` | 10 per 15 min  | user                 | Redis    |
| `github-link`      | 10 per 15 min  | user                 | Redis    |
| `github-sync`      | 10 per hour    | user                 | Redis    |
| `post-create`      | 10 per 15 min  | user                 | Redis    |
| `post-edit`        | 30 per 15 min  | user                 | Redis    |
| `comment-create`   | 30 per 15 min  | user                 | Redis    |
| `content-delete`   | 60 per 15 min  | user                 | Redis    |
| `like-change`      | 100 per 15 min | user                 | Redis    |
| `follow-change`    | 50 per 15 min  | user                 | Redis    |
| `image-upload`     | 20 per hour    | user                 | Redis    |
| `profile-save`     | 60 per 15 min  | user                 | Redis    |
| `search-ip`        | 100 per 5 min  | address              | Redis    |
| `address`          | 300 per 15 s   | address              | memory   |
| `github-callback`  | 60 per 15 min  | address              | memory   |
| `identity`         | 200 per 15 min | user                 | memory   |

- `register-ip` was 10: a class on one campus address must be able to sign up.
- `address` is on every request: 300 at once, then 20 a second. On a tenth of a CPU the API answers about 85
  simple requests a second (the reviewer's test), so one address gets at most a quarter.
- `identity` guards `GET /auth/me`, which only the web app's Server Actions call.

**Address keys.** `::ffff:1.2.3.4` counts as `1.2.3.4`, and an IPv6 address counts as its /64 network, which is
what one connection gets.

**The address rule runs before the request logger.** Logging every refusal wrote 674 KiB in 25 s and cost
visitors more than the refusals did (the reviewer's test). Instead there is at most one line a minute: how many
were refused, for which reason, from how many addresses, and never an address. A request from this machine
that passed no proxy is exempt (tests, benchmarks, curl); behind Render that never happens.

**Memory is bounded.** Full buckets are dropped every 10 s, and there are at most 20,000 keys. Above that, new
keys share one bucket per rule. Refusals follow the same rules, except that one without room is simply not
remembered: a shared refusal would hit strangers.

## Consequences

- At most L requests at once, and then exactly the average rate: about 970 guesses a day against one account.
- The limits in memory start fresh after a restart, and each instance would have its own. We run one.
- While Redis is down, its limits start fresh as well: an attacker can gain at most one more bucket.
- Targeted lockout remains: whoever knows your email can use up its 10 attempts. It is shorter now: one more
  attempt every 90 s instead of none until the window ends.
- A campus shares one address, and so one `address` bucket. 20 requests a second is generous for people.
- `RateLimit` headers are still an Internet-Draft, so we send `Retry-After` only.

## Alternatives considered

- **Sliding log or sliding counter:** also without edges, but up to L timestamps per key, or an approximation.
- **Tokens and a timestamp per bucket:** the usual form of the same algorithm, with two values to keep
  consistent instead of one.
- **Failing closed without Redis:** a cache outage would become a sign-in outage.
- **Everything in memory:** free, but guessing limits would start again with every deploy and every cold start.
- **A package** (`express-rate-limit`, `rate-limiter-flexible`): one more dependency for about 150 lines of
  code, in a place where we want to know exactly what happens when Redis fails.
