# 0029. People search: names by similarity, skills exactly

- Status: Accepted
- Date: 2026-12-25

## Context

One box should find a person by name or username, also with a small typo, and by skill, also in a mix:
"priya react". Similar letters are the right tool for names and the wrong one for skills: to `pg_trgm`,
C, C++ and C# are the same word.

## Decision

- **All words must match,** each one a name, a username or a skill. For every word the person's best hit
  counts, and the hits are added up.
- **Skills are recognised first.** The longest run of neighbouring words that is exactly a skill becomes one
  term: "react native python" is React Native and Python, not React. The comparison uses the skill's slug
  without hyphens, so "node js", "Node.js" and "nodejs" are the same. An exact term finds that skill only,
  so "c++" never lists people who know C.
- **A word that can't be written in a–z never becomes a skill:** "प्रिया react" is a name and a skill. The
  slug alone would drop the name.
- **Names use two trigram operators,** each in a branch of its own so that the indexes are used: `<%` at 0.6,
  and `<<%` at 0.5 for words of 5 letters or more. The second finds sharthak, kankrej, aditiya and
  rasberry; for short words it would match far too much.
- **Scores:** an exact skill 1000; a similar skill at most 900; a name up to 1000, but at most 900 when the
  term is exactly a skill. So "ruby" lists the people who know Ruby, then somebody called Ruby. A username
  that is exactly the text comes before everyone.
- **Equal scores:** more followers first, then the username.
- **At most 6 words,** unless the whole text is a skill. The skill is asked about first, so a skill on a
  profile, which links to this search, can't end in a refusal.
- **Email addresses are refused** with a message. Many usernames are the first part of an address, so
  a search by address would otherwise confirm whose it is.

## Consequences

- No new index: the trigram indexes on names and usernames (Phase 2) are used for the first time.
- Still missed: mostly two swapped letters (sarhtak), and typos in short names (prya).
- Names stay in a skill search on purpose. Someone called Ruby must be findable.
- Follower counts change while someone pages, so a person can show up again. The page shows them once.
- Headline, bio, location and email aren't searched, and no answer holds an email or a user id.

## Alternatives considered

- **Similar skills for every word:** "priya c++" listed a Priya who only knows C.
- **One lower threshold for everything:** finds more typos, and "c" finds Chandra.
- **Any word may match:** "priya react" would list everyone who knows React.
- **`fuzzystrmatch` (sounds like, edit distance):** Soundex and Metaphone are made for English names, and an
  edit distance has to be computed for every user.
- **Searching headlines and bios:** "React" in a bio isn't a skill, and long texts bury names. Later, if
  people miss it.
- **Hiding the people whose name matches a skill:** see above.
