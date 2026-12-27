# Architecture Decision Records

An ADR is a short note that records one significant decision: the situation, what we chose, and
what that choice costs us. Code shows _what_ the system does; ADRs keep _why_ it does it that way,
so nobody (including future you, in an interview) has to reverse-engineer the reasoning.

Rules: one decision per file, numbered in order, never rewritten. If a decision changes, write a
new ADR that supersedes the old one and update the old one's status.

| ADR                                                      | Decision                                                                   | Status             |
| -------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------ |
| [0001](0001-record-architecture-decisions.md)            | Record architecture decisions as ADRs                                      | Accepted           |
| [0002](0002-monorepo-node-pnpm.md)                       | One monorepo: Node.js 24 LTS + pnpm 12 workspaces                          | Accepted           |
| [0003](0003-postgresql.md)                               | PostgreSQL as the primary database                                         | Accepted           |
| [0004](0004-separate-express-api.md)                     | A separate Express API instead of Next.js API routes                       | Accepted           |
| [0005](0005-drizzle-orm.md)                              | Drizzle ORM with plain-SQL migrations                                      | Accepted           |
| [0006](0006-auth-tokens-and-api-proxy.md)                | Token-based auth behind a same-origin API proxy                            | Accepted           |
| [0007](0007-typescript-6-and-eslint-9.md)                | Pin TypeScript 6.0 and ESLint 9 for tooling compatibility                  | Accepted           |
| [0008](0008-dependency-security-updates.md)              | Security updates: newest version that is patched and mature                | Accepted           |
| [0009](0009-database-schema-conventions.md)              | Database schema conventions: integrity enforced by Postgres                | Accepted           |
| [0010](0010-counters-with-statement-level-triggers.md)   | Denormalized counters maintained by statement-level triggers               | Accepted           |
| [0011](0011-refresh-token-rotation.md)                   | Rotating refresh tokens with reuse detection, per session                  | Accepted           |
| [0012](0012-fixed-window-login-rate-limiting.md)         | Fixed-window rate limiting in Redis, failing open                          | Superseded by 0031 |
| [0013](0013-client-ip-behind-proxy-chain.md)             | Client IP behind Vercel → Cloudflare → Render; accept check F              | Accepted           |
| [0014](0014-public-profile-rendering-and-caching.md)     | Public profiles: server-rendered, remote-cached, refreshed on save         | Accepted           |
| [0015](0015-tanstack-query-for-private-data.md)          | TanStack Query for private, per-user data in the browser                   | Accepted           |
| [0016](0016-skills-vocabulary-and-slugs.md)              | Skills: an open shared vocabulary, identified by slug                      | Accepted           |
| [0017](0017-github-account-linking.md)                   | GitHub account linking: an OAuth App, no scope, no stored token            | Accepted           |
| [0018](0018-github-repo-snapshot-refresh.md)             | GitHub repositories: an on-demand snapshot, refreshed with app credentials | Accepted           |
| [0019](0019-post-content-format-and-rendering.md)        | Post content: plain text with code, parsed by our own small parser         | Accepted           |
| [0020](0020-post-editing-with-a-version-precondition.md) | Editing posts: any time, marked edited, with a version precondition        | Accepted           |
| [0021](0021-likes-and-counts-on-cached-pages.md)         | Likes: idempotent PUT/DELETE, live viewer counts over cached pages         | Accepted           |
| [0022](0022-comments.md)                                 | Comments: one level of replies, deleted with their replies, never edited   | Accepted           |
| [0023](0023-follows.md)                                  | Follows: one-way, public lists, and cursors without user ids               | Accepted           |
| [0024](0024-feed.md)                                     | The feed: built on read, newest posts per followed author                  | Accepted           |
| [0025](0025-image-upload-through-the-api.md)             | Image upload: through our API, re-encoded, one at a time                   | Accepted           |
| [0026](0026-unattached-images-and-their-cleaner.md)      | No forgotten images: a list, triggers and a cleaner                        | Accepted           |
| [0027](0027-which-photo-is-shown.md)                     | Which photo is shown: their own, GitHub's, or initials                     | Accepted           |
| [0028](0028-post-search-with-postgres.md)                | Post search: Postgres full-text search with our own word rules             | Accepted           |
| [0029](0029-people-search.md)                            | People search: names by similarity, skills exactly                         | Accepted           |
| [0030](0030-random-page-cost.md)                         | `random_page_cost` = 1.1 for the whole database                            | Accepted           |
| [0031](0031-token-buckets.md)                            | Rate limits: token buckets in Redis, in memory when it fails               | Accepted           |
| [0032](0032-prove-requests-come-through-vercel.md)       | Prove requests come through Vercel: a secret header                        | Accepted           |
| [0033](0033-security-headers-for-pages.md)               | Security headers for pages: a static Content-Security-Policy               | Accepted           |
| [0034](0034-password-change-and-account-deletion.md)     | Passwords and account deletion: one hash at a time, guarded writes         | Accepted           |
| [0035](0035-browser-tests-against-the-built-app.md)      | Browser tests: the built app, behind a stand-in for Vercel                 | Accepted           |
| [0036](0036-the-api-in-one-file.md)                      | The API in one file, for a faster cold start                               | Accepted           |
| [0037](0037-design-system-of-our-own.md)                 | A design system of our own, without a component library                    | Accepted           |
| [0038](0038-theme-and-session-before-the-first-paint.md) | Theme and session known before the first paint                             | Accepted           |
| [0039](0039-share-pictures-from-our-server.md)           | Pictures for shared links, drawn on our server                             | Accepted           |
| [0040](0040-colouring-code-ourselves.md)                 | Colouring code ourselves                                                   | Accepted           |

## Template

```markdown
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context

What problem or force makes a decision necessary?

## Decision

What we chose, stated plainly.

## Consequences

What gets easier, what gets harder, and what we must watch.

## Alternatives considered

Each option we rejected, and why.
```
