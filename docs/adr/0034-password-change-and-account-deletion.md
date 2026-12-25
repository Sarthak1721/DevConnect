# 0034. Passwords and account deletion: one hash at a time, leak check, guarded writes

- Status: Accepted
- Date: 2026-12-25

## Context

Until now nobody could change a password or delete their account. Both ask for the current password and both
end sessions, so they meet sign-ins, refreshes and each other at the same moment. And every password check
costs Argon2's 19 MiB and its CPU time, on a tenth of a CPU.

## Decision

**One hash at a time.** Every hash and every check waits in one line: one runs, at most 50 wait, and the next
gets `503` with `Retry-After: 5`. With 40 sign-ins at once on a tenth of a CPU, 2 to 9 used to fail with
a `500`, and a visitor's `GET /posts` took up to 10 s meanwhile. With the line none fails and `GET /posts` takes
2.4 s at most; all 40 are answered about a second later than before ([measured](../security.md#measured)). The
cause: four hashes occupy all four of Node's worker threads, and opening a database connection needs one of them.

**New passwords are checked against data breaches**, at sign-up and at a change, with Pwned Passwords. Only the
first five characters of the SHA-1 leave the API, and padding hides which answer came back. If the service
doesn't answer within 2 seconds, the password is accepted and a warning logged: someone else's outage must not
stop sign-ups. Not at sign-in: someone with a leaked password must still be able to get in and change it.

**Changing the password** ends every session and starts a new one for this browser, in one transaction. The
order of the checks is: input, rate limit, current password, policy with the person's own details, "not the
current one", leak check. Whoever doesn't know the current password learns nothing about the new one.

**Every write names the hash it verified** (`WHERE password_hash = …`), and so does the start of a session. Without
that, in 300 rounds of the reviewer's test, 233 sessions of the old password survived a change made at the same
moment, and 156 times a sign-in that was upgrading old hash parameters wrote the old password back. With it: 0
and 0.

**When such a write finds nothing, we look once more**, in one helper that sign-in, change and deletion share.
Otherwise a right password is refused while a sign-in elsewhere upgrades the hash (184 of 300 rounds in the
reviewer's test).

**Deleting an account is one `DELETE`.** The foreign keys take everything along, and the triggers correct other
people's counters. Deletions run one after another (an advisory lock), and one that Postgres ends because of a
deadlock runs again, three times in all: 101 of 180 failed without these two, 0 of 120 with them (the reviewer's
test). Uploaded pictures that no post uses are due for the cleaner at once.

**Both share one limit** (`password-confirm`, 10 per 15 minutes per user): a stolen access token must not become
a way to guess the password.

**In the browser** both requests run under the same lock as a refresh, so that no tab refreshes with the old
cookie in between. After a deletion, a Server Action expires every cached page that shows the person. It has no
token to check any more, so it asks the API and acts only if the name belongs to nobody.

## Consequences

- An access token already issued works for up to 15 minutes after a change or a deletion. It can't be revoked
  (ADR 0006); after a deletion there is nobody behind it.
- If the answer to a change is lost, the password is changed and this browser is signed out too: its cookie
  belongs to a session that has ended. The person signs in with the new password.
- Deletion is immediate and final. Comments by others on the person's posts go too, and so do replies to the
  person's comments.
- A freed username can be taken at once.
- Nobody is told by email that their password was changed: we send none yet.

## Alternatives considered

- **More threads (`UV_THREADPOOL_SIZE`) instead of a line:** the connections would work again, but on a tenth of a
  CPU more hashes at once only make each slower, and each holds 19 MiB.
- **A list of common passwords in the repository:** the known lists hold hardly any with 15 characters
  (`password-policy.ts`); the breach data does.
- **A grace period before the deletion:** needs a hidden state in every query, and someone who asks for
  deletion means it.
- **Deleting in the background:** the person would be told "done" before it is.
- **`SERIALIZABLE` transactions instead of the hash in `WHERE`:** also correct, but every sign-in could then fail
  and need a retry.
