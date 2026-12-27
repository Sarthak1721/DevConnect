# 0039. Pictures for shared links, drawn on our server

- Status: Accepted
- Date: 2026-12-27

## Context

A link to a profile or a post, sent in a chat, showed only text. Chat apps and LinkedIn show a picture beside it if
the page names one (`og:image`), and people use DevConnect to show their work.

## Decision

**Next.js draws a PNG of 1200 × 630 px when it is asked for** (`opengraph-image.tsx`, `lib/server/share`): the
person's line, initials and name, with the headline, or the beginning of the post. All other pages share one
picture, drawn during the build. The data comes from the same cache as the page.

**Only from our own font files.** The library behind `ImageResponse` asks Google for a font when a letter is
missing. So letters we don't have are left out before drawing, and a name in another script becomes the username.

**Never the profile photo.** Chat apps keep these pictures for a long time, and a deleted photo should be gone.

**Addresses are complete** (`metadataBase`, `lib/site-address.ts`), because a chat app can't follow a relative one.

## Consequences

- No new service, no upload, no new variable. A new headline is in the next picture that is asked for.
- Chat apps keep what they fetched: an old picture can stay there, and we can't change that.
- Someone who isn't there has no picture: the address answers 404.
- Names in other scripts and emoji are missing in the pictures.

## Alternatives considered

- **One picture for the whole site:** nothing to draw, but every link looks the same.
- **Cloudinary with text over a picture:** addresses with other people's texts in them, and our strict
  transformations ([ADR 0025](0025-image-upload-through-the-api.md)) would have to be loosened.
- **The picture of the post, or the photo:** any shape, often unreadable small, and see above.
