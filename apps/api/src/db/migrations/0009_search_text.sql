-- Written by hand; only the snapshot is drizzle-kit's. For a changed formula it generates DROP COLUMN
-- + ADD COLUMN, which silently drops posts_search_vector_idx too. See docs/adr/0028.
--
-- Postgres's text parser reads "Node.js", "CI/CD" and "next.config.ts" as one token and drops the ++
-- of C++. search_text() rewrites such words first. The same function is applied to the post's text
-- (here) and to the search text (the API's query), so both sides always speak the same language.
--
-- From the inside out:
--   1. https://            removed, so a pasted link finds the posts that hold it
--   2. C#, F#              -> Csharp, Fsharp
--   3. C++, #cpp           -> cpp
--   4. nodejs, #nextjs     -> node_js, #next_js
--   5. Node.js, CI/CD, docker-compose -> Node_js, CI_CD, docker_compose
-- An underscore, not a space: Postgres reads node_js as the phrase "node, directly followed by js".
-- With a space, the search "react -node.js" would exclude "node" and demand "js".
--
-- To change this function later: CREATE OR REPLACE it AND repeat the ALTER TABLE below in the same
-- migration. Postgres doesn't recompute stored columns by itself, so old posts would keep old words.
CREATE FUNCTION search_text(input text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(input,
         '\mhttps?://', ' ', 'gi'),
         '\m([cf])#', '\1sharp', 'gi'),
         '\mc\+\+', 'cpp', 'gi'),
         '(\w)js\M', '\1_js', 'gi'),
         '(\w)[./-](?=\w)', '\1_', 'g');
--> statement-breakpoint
-- Rewrites every row under an ACCESS EXCLUSIVE lock, and keeps the column and its index.
ALTER TABLE "posts" ALTER COLUMN "search_vector" SET EXPRESSION AS (to_tsvector('english', search_text(content)));
--> statement-breakpoint
-- SET EXPRESSION removes the column's statistics; without them the planner guesses.
ANALYZE "posts";
