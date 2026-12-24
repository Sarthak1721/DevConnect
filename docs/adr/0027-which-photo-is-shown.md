# 0027. Which photo is shown: their own, GitHub's, or initials

- Status: Accepted
- Date: 2026-12-24

## Context

A person appears on posts, comments, follow lists, their profile and their own account panel. Since
Phase 5 some have a linked GitHub account with a photo; since Phase 10 anyone can upload one. Most will
have neither. Every place must show the same thing.

## Decision

- **In this order:** the uploaded photo, else the linked GitHub account's photo, else initials.
- **The API decides, in one SQL helper** (`avatarUrlOf` in `db/sql-helpers.ts`), and every answer that
  names a person carries the result as `avatarUrl`. The web app only draws it.
- **GitHub's photo is looked up when it is read,** never copied to `users`. Linking, unlinking and a new
  photo at GitHub take effect without anything to keep in step.
- **Only the owner learns which one it is** (`hasOwnAvatar` on `/users/me/profile`), because only an
  uploaded photo can be removed.
- **Initials are drawn by the web app:** the first letters of the first and last word, by whole
  characters, on a colour derived from the username. A photo that can't be loaded falls back to them.
- **Beside a visible name the picture is decoration:** an empty `alt`, so a screen reader doesn't say the
  name twice.

## Consequences

- One lookup by primary key per author without an uploaded photo. What it costs on a page of posts:
  [database.md](../database.md#images-phase-10).
- A visitor's browser loads GitHub photos from GitHub's servers, which see the visitor's IP address. The
  request carries no referrer, so not which page was read.
- Cached pages show an old photo until they are refreshed. The owner's own pages are refreshed at once,
  like a changed name.

## Alternatives considered

- **Copy the GitHub photo to Cloudinary when linking:** no request to GitHub's servers. But it makes a
  second copy that grows old, and stores a picture nobody asked us to store.
- **Write GitHub's address into `users.avatar_url`:** no lookup. Then the column no longer says whose photo
  it is, and unlinking has to know what to undo.
- **Gravatar:** needs a hash of the email address in public pages, which can be guessed back.
- **Initials as a picture made by the API:** a request per person for two letters.
