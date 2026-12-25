# 0028. Post search: Postgres full-text search with our own word rules

- Status: Accepted
- Date: 2026-12-25

## Context

People should find posts by their words. Since Phase 2 every post stores its words, reduced to their
roots, in `posts.search_vector` with a GIN index (ADR 0003); nothing read them until now. Developers write
words Postgres's parser cuts wrongly: "Node.js", "CI/CD" and "next.config.ts" are one token each, and C++
loses its pluses. Ranking has a cost too: to say which matches are best, every match must be scored.

## Decision

- **PostgreSQL alone.** No search engine.
- **`search_text()`, one small SQL function (migration 0009),** rewrites developer words before the parser
  sees them: C++ and #cpp become `cpp`, C# becomes `Csharp`, nodejs and Node.js both become `Node_js`. The
  same function is applied to the posts and to the search, so both sides agree.
- **`websearch_to_tsquery`:** "exact phrases", `or` and `-word`, and no input is a syntax error.
- **Best match first, with `ts_rank`** and its default settings; equal scores newest first. "Newest" is a
  switch: the same query with 0 as everyone's score.
- **Ranked by `querytree()`,** the search without its excluded words: for "react -api" `ts_rank` gives every
  post 0, and the best match would silently mean the newest.
- **Matches first, `MATERIALIZED`, then the page.** Postgres can't mix the two steps, so what a search costs
  depends on the number of matches, never on how far down the posts it must walk to find a few.
- **Keyset paging** by score, time and id. The score is a whole number, so the cursor holds it exactly.
- **A search nothing can answer is a `400`** ("the", "-react"), decided by `querytree()` too.
- **The rule was fixed before measuring:** at 100,000 posts a median under 150 ms for every kind of search
  except twelve common words. It holds with the setting of [ADR 0030](0030-random-page-cost.md); the
  numbers are in [database.md](../database.md#measured-dev-machine-2026-12-25).

## Consequences

- An edited post is found by its new words at once: Postgres computes the column in the same statement.
- Changing `search_text()` later needs the column's expression set again in the same migration, which
  rewrites every post under a lock. drizzle-kit doesn't see the function, and for a changed formula it
  generates DROP COLUMN + ADD COLUMN, which loses the index: that SQL is written by hand.
- Whole words only: "typesc" doesn't find TypeScript, and typos aren't corrected.
- Roots are English. Other languages are found by the exact word.
- Common words get slower with every post that holds them, because each one is scored. When that is too
  slow, the next step is to look among the newest posts first: three times the SQL, so not before.
- The order can be gamed by repeating a word. Accepted for now; spam is a separate problem.

## Alternatives considered

- **Elasticsearch, Meilisearch, Typesense:** better typo handling and ranking. Also a second store to pay
  for, run, fill and keep in step with every edit and delete. Not at this size.
- **An own text search parser or dictionary:** a parser is C code that Neon wouldn't load; a dictionary only
  sees the tokens after they have been cut wrongly.
- **`ts_rank_cd`** (closeness of the words): twenty times "react" got twenty times the score of a normal
  post, and the reviewer measured 13.5 s against 2.0 s for twelve `or` words at 1,000,000 posts.
- **Dividing by the text's length:** favours one-line posts.
- **Ranking by likes:** hides new posts, and a score that changes while someone pages repeats and skips rows.
- **Ranking only the newest matches:** faster, but "best match" would then miss the best one.
- **OFFSET for ranked pages:** counts from the top again for each page, and shifts when someone posts.
- **A space instead of an underscore in `search_text()`:** Postgres reads `node_js` as a phrase. With a space
  "react -node.js" would exclude "node" and demand "js".
