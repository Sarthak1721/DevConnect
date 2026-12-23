# 0018. GitHub repositories: an on-demand snapshot, refreshed with app credentials

- Status: Accepted
- Date: 2026-12-18

## Context

The verified section shows up to 6 public repositories. Calling GitHub on every profile view would
make each page as slow and as fragile as GitHub, and spend a rate limit per visit. So we keep a
snapshot in `github_repositories`. The question is when and how to refresh it. Constraints: no
background worker or cron on Render's free plan (docs/deployment.md), no stored user token
(ADR 0017), and GitHub's limits: 60 requests an hour per IP unauthenticated (Render's IP is shared),
5,000 an hour per OAuth App with the app's client ID and secret.

## Decision

- **Refresh on demand only:** right after linking, and when the owner presses Refresh
  (`POST /users/me/github/sync`, 10 per user per hour).
- **With the app's credentials** (Basic auth, client ID and secret): 5,000 requests an hour for the
  whole app, public data only.
- **One page, at most 100 repositories**, the most recently pushed (`type=owner&sort=pushed`), with
  the stored **ETag**: an unchanged list answers `304`, which costs nothing against the limit when
  the request is authorized. Measured locally on 2026-12-18: 4,999 requests left after the first
  full sync, still 4,999 after two `304`s.
- **One refresh per user at a time:** a Redis lock (`SET NX PX 60000`, released by
  compare-and-delete); a second one answers `409 SYNC_IN_PROGRESS`. If Redis is down, the refresh
  answers `503`: no lock, no GitHub call.
- **Renames and reclaimed logins:** the list is fetched by login. If that `404`s, is empty, or
  contains a repository whose `owner.id` isn't the linked account's, we look the account up by its
  numeric id (`GET /user/{id}`), follow a new login once, and report a deleted account. Without the
  owner check, someone who took over an old login would get their repositories shown as ours.
- **The write keeps the owner's choices:** an upsert that never touches `is_pinned`, then a delete
  of what disappeared, in one transaction. Failures keep the snapshot and record one of our
  sentences, never GitHub's text.
- **Texts are cut by code points** (name 100, description 300 with the `…` included, language 50),
  matching the database `CHECK`s of migration 0005.

## Consequences

- Profile pages never wait for GitHub; the snapshot read costs one extra lateral subquery
  (0.832 ms median on the large seed, docs/database.md).
- A snapshot is only as fresh as its owner's last link or Refresh; the public page says "repositories
  as of <day>".
- Accounts with more than 100 repositories show only their 100 most recently pushed, which are the
  ones most likely to be featured anyway.
- _Updated 2026-12-19 with production numbers._ A `304` used none of GitHub's request limit:
  `rateLimitRemaining` stayed at 4,999 throughout, locally and on production. Whether it also saves
  time is open: locally the `304`s took 720 and 762 ms against 668 ms for the full sync, on
  production 393–448 ms against 878 ms, and only one full sync was measured in each place
  (docs/deployment.md, Measurements).

## Alternatives considered

- **A scheduled refresh** (cron, background worker). Fresher data, but there is no worker on the
  free plan, and refreshing every account costs requests whether anyone looks or not.
- **Webhooks.** Push-based and fresh, but they need a GitHub App or a hook per repository.
- **A scheduled GitHub Action calling the API.** Would work, but needs `.github/` changes and an
  API secret for the workflow; revisit with Phase 16's CI work.
- **Calling GitHub on each page view.** Latency and a rate-limit cost per visit, and the page fails
  when GitHub does.
- **GraphQL pinned items.** GitHub's own "pinned" list would be nice to reuse, but needs a user
  token, which we don't keep.
- **Unauthenticated requests.** 60 an hour per IP, shared by everyone on Render's IP.
- **Paging through every repository.** More requests and more ETags per refresh for repositories
  nobody would feature.
