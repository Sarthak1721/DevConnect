# 0030. `random_page_cost` = 1.1 for the whole database

- Status: Accepted
- Date: 2026-12-25

## Context

The search queries failed their rule (ADR 0028) on the first try. For a common word Postgres read the whole
`posts` table although the index was several times faster. Two causes:

1. `random_page_cost` says how expensive a page out of order is, compared with 1 for the next page in the
   file. Its default, 4, describes a spinning disk, and makes every index look expensive.
2. Updating rows leaves empty space. After the seed's likes and comments, 14,921 of the 34,157 pages in the
   `posts` file held posts. Reading the whole table goes through all of them.

## Decision

- **Migration 0010 sets `random_page_cost` to 1.1 with `ALTER DATABASE`.** Every new connection gets it: the
  API, psql, tests, CI and benchmarks all plan the same way. Neon documents this way of setting it.
- **A test** checks that a new connection has it.
- **The tables aren't compacted to pass the rule.** A table with empty pages is the normal, harder case.

| Search, 100,000 posts                    | Default (3 runs)    | 1.1 (3 runs)     |
| ---------------------------------------- | ------------------- | ---------------- |
| One common word, best match              | 171.2, 166.2, 97.9  | 46.3, 45.1, 53.6 |
| One common word, newest                  | 140.1, 123.5, 200.4 | 45.4, 35.2, 35.5 |
| Three common words with `or`, best match | 175.8, 188.8, 194.0 | 95.0, 92.2, 94.6 |
| Three common words with `or`, newest     | 142.1, 144.2, 149.2 | 59.2, 57.8, 59.8 |
| Six single letters (people)              | 243.7, 135.4, 234.1 | 7.7, 7.3, 7.1    |

Milliseconds; each number is the median of 5 on the client (`pnpm bench:search`, development machine).

## Consequences

- It counts for every query, not only search. The reviewer compared 21 other reads and the like and follow
  writes at 1.1 and at 4: none was slower.
- PostgreSQL's documentation says a lower value fits when the data is mostly in memory, or on storage with a
  low cost for random reads such as one behind a network. Both are true on Neon. It also warns against
  changing it after a few experiments. So: **check the plans again when the database no longer fits in
  memory.**
- It takes effect for new connections only. The API gets it with its next restart.
- Undo: `ALTER DATABASE … RESET random_page_cost`.

## Alternatives considered

- **`enable_seqscan = off` for each search:** a switch for debugging. It also needs a transaction, with three
  more round trips.
- **`VACUUM FULL` in the seed:** passes the rule by hiding the problem.
- **`SET` on every connection the API opens:** psql and the benchmarks would then show other plans than the
  API gets.
- **Looking among the newest posts first:** three times the SQL, and it helps posts only.
