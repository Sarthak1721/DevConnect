# 0017. GitHub account linking: an OAuth App, no scope, no stored token

- Status: Accepted
- Date: 2026-12-18

## Context

A profile can carry a GitHub link the owner typed (`socialLinks.github`), but nothing proves it is
theirs. Phase 5 adds a section the owner can't fake: "Verified via GitHub", with some of their
public repositories. The proof has to come from GitHub itself, and the feature must not turn
DevConnect into a holder of GitHub credentials: a database leak should expose nothing that acts on
anyone's GitHub account. Linking is not a sign-in method.

The flow runs through the web app's `/api` rewrite (ADR 0006), so the callback is on the web
origin, and the API has Redis (ADR 0012) and the `Origin` check for cookie endpoints.

## Decision

- **A GitHub OAuth App**, web application flow, one per environment, created by Sarthak. Each has
  exactly **one Redirect URI** (GitHub's form allows up to 10, each with its own wildcard-matching
  option), with **wildcard matching off**: `<WEB_ORIGIN>/api/v1/github/callback`. The client ID is
  public (production: `render.yaml`); the secret lives only in the Render Dashboard and local
  `.env` files.
- **No scope.** GitHub then grants read-only access to public information, which is all we read.
- **`state` + PKCE (S256) + a browser-binding cookie.** `state` is 32 random bytes, stored in Redis
  under its SHA-256 for 10 minutes (GitHub's code lifetime) and taken once (`GETDEL`). PKCE makes a
  stolen code useless without our verifier. The `dc_gh_link` cookie (HttpOnly, Secure,
  SameSite=Lax, Path=`/api/v1/github/callback`, 10 minutes) ties the attempt to the browser that
  started it; Redis keeps its hash, compared in constant time. Without it, an attacker could have a
  victim approve the attacker's attempt and get the victim's GitHub account linked to the
  attacker's profile (account-linking CSRF, RFC 6749 §10.12, RFC 9700 §4.7).
- **The user token is used once, then the grant is deleted.** After the code exchange, one
  `GET /user` gives the numeric id and login; then `DELETE /applications/{client_id}/grant`
  (best effort, Sarthak's choice) ends the token and removes DevConnect from the user's Authorized
  OAuth Apps. The token is never stored or logged. If the deletion fails, the link stands and
  `github.grant_revoke_failed` is logged.
- **Identity is GitHub's numeric user id** (unique across DevConnect users), not the login, which
  can change. Linking another account replaces the previous one.
- **Every outcome is a `303` to the editor** with one word (`linked`, `cancelled`, `expired`,
  `taken`, `error`), never GitHub's text. The callback's query string is never logged.
- **All GitHub calls are serial**, each with a 5-second timeout. Redirects are followed, but a
  response whose final URL isn't on the origin we called is refused.

## Consequences

- Nothing in our database or logs can act on a user's GitHub account. Refreshing repositories later
  uses the app's own credentials instead (ADR 0018).
- The browser-binding cookie must reach the callback on GitHub's cross-site redirect, so it is
  `Lax`, not `Strict`; it is scoped to one path and lives 10 minutes.
- Redis is required to start a link: if it is down, linking answers `503` instead of linking
  without a stored state.
- Verified on 2026-12-18 with the development app: the account linked in one run of 4,189 ms, and
  DevConnect was not listed under Authorized OAuth Apps afterwards.
- One more secret to manage per environment, and a release step that sets it by hand (`sync: false`
  values aren't prompted for on an existing Render Blueprint).

## Alternatives considered

- **A GitHub App** instead of an OAuth App. Finer permissions and webhooks, but installations,
  expiring user tokens and a private key we don't need just to learn who someone is.
- **Storing the user's token** (encrypted). It would let us read on the user's behalf, but makes us
  a credential store: key management, rotation, and a much worse leak. Public data doesn't need it.
- **Keeping the grant** (discarding the token without deleting the grant). Simpler, but leaves
  DevConnect listed in the user's authorized apps for no reason.
- **The user typing their GitHub username.** Nothing to verify; exactly the unverified link we
  already have.
- **`state` without the binding cookie.** Stops forged callbacks, not the account-linking CSRF
  above.
- **Wildcard matching or several Redirect URIs.** More addresses GitHub would send codes to, for no
  benefit: we have one callback per environment.
