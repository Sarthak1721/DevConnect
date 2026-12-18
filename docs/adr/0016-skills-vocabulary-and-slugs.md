# 0016. Skills: an open shared vocabulary, identified by slug

- Status: Accepted
- Date: 2026-12-18

## Context

A developer lists up to 20 skills, in order. Later phases will filter and search by skill (Phase
11), so "TypeScript" written by two people should be one skill, not two strings. But nobody
maintains a list of technologies for DevConnect, and a fixed list would always lack someone's tool.
The schema from Phase 2 already has a `skills` table (unique `slug`, `^[a-z0-9]+(-[a-z0-9]+)*$`,
≤ 40) and `user_skills` with positions.

## Decision

- **Open vocabulary.** Any valid name may be added; saving a list creates the skills that don't
  exist yet (`INSERT … ON CONFLICT (slug) DO NOTHING`) and reuses those that do, with their stored
  display name: the first spelling wins.
- **The slug is the identity**, computed by `slugify()` in `packages/shared/src/skills.ts`, the same
  code in the browser and the API:
  1. Unicode NFKD, then remove combining marks (`Español` → `Espanol`); map ß, æ, œ, ø, ł, đ, ð, þ;
     lower-case.
  2. Keep meaning that punctuation carries in technology names: `+` → `plus`, `#` after a letter or
     digit → `sharp`, a `.` starting a word → `dot` (`C++` → `c-plus-plus`, `C#` → `c-sharp`,
     `.NET` → `dot-net`, while `C` stays `c`). `Node.js` → `node-js`.
  3. Every other run of characters outside `a–z0–9` becomes one hyphen; hyphens are trimmed.
- **Refuse rather than guess.** A name with no Latin letter or digit (`日本語`) is refused, with a
  message; so is one whose slug would exceed 40 characters. No transliteration, no truncation.
- **Autocomplete** is a plain `ILIKE '%q%'` on the name (served by the existing trigram index from
  three characters), ranked exact, prefix, then `similarity()`; real search comes in Phase 11.

## Consequences

- Variants converge when their slugs match (`node.JS` = `Node.js`) and stay apart when they don't
  (`NodeJS` → `nodejs` is a different skill). Merging such near-duplicates would need an admin
  tool later.
- Anyone can add a skill name, including a silly one; it only shows on their own profile until
  someone else picks it. Moderation is out of scope.
- Skills written only in non-Latin scripts can't be added. A transliteration library could fix
  that later without changing existing slugs.
- `C`, `C++` and `C#` are three skills, as they should be; `.NET` and `NET` are different.

## Alternatives considered

- **A fixed, curated list.** Clean data, but someone has to maintain it, and every missing tool is
  a support request.
- **Free text per user** (a `text[]` on the profile). Simplest, but no shared identity: filtering
  "everyone with TypeScript" would have to match spellings at query time.
- **`net` for `.NET`.** Loses the meaning and collides with any skill called "Net"; `dot-net` is
  unambiguous.
- **Transliterating non-Latin names** (日本語 → nihongo). Needs a dependency and per-language rules,
  and its output is a guess the user didn't write.
- **Truncating long slugs.** Two different long names could truncate to the same slug and silently
  merge.
