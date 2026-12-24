# 0025. Image upload: through our API, re-encoded, one at a time

- Status: Accepted
- Date: 2026-12-24

## Context

Phase 10 lets people upload a profile photo and one image per post. A file from a stranger can claim to
be something it isn't, carry the place where it was taken, or be built to exhaust memory. The API that
has to deal with it has a tenth of a CPU and 512 MB. Cloudinary stores and delivers the pictures
(decided in Phase 0). Open were the path a file takes, what we store, and the limits.

## Decision

- **Browser → our API → Cloudinary.** The API checks a file's first bytes, decodes it, turns it upright,
  makes it fit and writes a new JPEG with sharp. Only that new file is stored, so metadata (the place,
  the camera) and anything hidden in the original are gone.
- **The request body is the file itself,** with its own `Content-Type`; no `multipart/form-data`. There
  is one file and nothing else to send, so there is nothing to parse and no upload library.
- **Upload first, then post.** `POST /images` answers an id, and the post names it. Writing goes on while
  the file uploads, a failed upload doesn't lose the text, and saving a post stays a short request.
- **Only JPEG, PNG and WebP can be opened.** Every other decoder in sharp is blocked. Animated files are
  refused; sharp doesn't recognise animated PNGs, so we look for their `acTL` chunk ourselves.
- **Limits, set by the memory and the CPU:**
  - 4 MB per file, and 12,582,912 pixels (4096 × 3072). The pixels decide the memory: a PNG of 0.6 MB
    can hold 50 megapixels.
  - One picture processed at a time, at most 20 seconds.
  - At most 5 uploads in the process, counted **before** a body is read. A sixth gets a `503` with
    `Retry-After: 5`. A place is free again when the connection is closed and the work has ended.
  - A body must arrive within 60 seconds. 20 uploads per user per hour.
  - `MALLOC_ARENA_MAX=2` on Render, so Linux's C library keeps less freed memory.
- **Stored: JPEG, quality 88, full colour resolution (4:4:4).** Posts fit inside 1600 × 1600, avatars are
  a square of at most 512. Nothing is enlarged.
- **Delivered: fixed sizes, made at upload.** WebP at 640 and 1280 for posts, 96 and 192 for avatars. The
  account has "Strict transformations" on, so nobody can order other sizes at our cost.
- **The browser shrinks first,** to save time and data: at most 2048 px. A PNG stays a PNG, because a
  browser's WebP halves the colour resolution. The API trusts none of this.
- **`next/image` with our own `loader`,** never Vercel's optimizer: the sizes exist already.

## Consequences

- Colour is why 4:4:4. A rendered 1600 × 900 code screenshot (error on the text's pixels only, sharp
  0.35.5):

  | JPEG setting  | Bytes       | Text PSNR   | Colour error (RMSE) |
  | ------------- | ----------- | ----------- | ------------------- |
  | q88 4:2:0     | 226,076     | 22.4 dB     | 13.8                |
  | **q88 4:4:4** | **309,440** | **29.1 dB** | **5.5**             |
  | q92 4:2:0     | 268,629     | 23.1 dB     | 13.0                |
  | q92 4:4:4     | 377,008     | 32.1 dB     | 4.0                 |

  Halving the colour resolution costs more than any quality setting brings back.

- Memory, from the reviewer's first tests (Linux, 512 MB, no swap, peak of the whole process): 452–473
  MB with the pixel limit first planned, 399–437 MB with this one. After 60 pictures: 461 MB without
  `MALLOC_ARENA_MAX`, 283 MB with it. The finished code under the same conditions: 292 MB after 60 usual
  pictures, 388 MB after the worst files, and at most 468 MB with 60 uploads at once. Without the
  setting it was killed ([deployment.md](../deployment.md#memory-while-uploading-phase-10)).
- Time, from the same tests at a tenth of a CPU: about 1 s for a photo the browser has shrunk, about 3 s
  for a 12-megapixel one, 9–10 s for the worst file found. The finished code, whole request: 1.6, 2.8
  and 8.0 s. On the development machine `pnpm bench:images` measures 109, 344 and 31 ms of CPU time for
  a shrunk photo, a phone photo and a screenshot ([database.md](../database.md#images-phase-10)).
- Uploads from everyone share one queue. Under load some people get "try again in a moment". With more
  users, processing belongs in a worker of its own.
- Every picture crosses our API twice. Render's bandwidth pays for that.
- Changing a delivered size means making it for every stored picture first: strict mode refuses it
  otherwise.
- Cloudinary names the sizes it made `.webp`. The same address with `.jpg` gets a `401` in strict mode
  (found on the real account), so `deliveredImageUrl()` changes the ending. API and web app share that
  function, and an upload whose addresses differ from ours is refused.

## Alternatives considered

- **Straight from the browser to Cloudinary, with a signature from us:** no load on our API. But the
  original would be stored with its metadata, and the checks would be Cloudinary's: we would learn what
  was uploaded only afterwards.
- **`multipart/form-data`:** the usual way to send a file with other fields. It needs a parser, a new
  dependency for the most exposed code we have.
- **Text and image in one request:** no unused uploads to clean up. But the person waits for the upload
  after pressing Post, and a failure at the end risks both.
- **Storing the original file:** the best quality. It keeps the metadata, and trusts a file we have only
  looked at from outside.
- **Storing WebP or AVIF:** smaller. WebP has no 4:4:4 in its lossy form, and AVIF takes far more CPU than
  we have.
- **Vercel's image optimizer:** built in, but limited on the free plan, and it would resize pictures that
  are already the right size.
- **Allowing 50 megapixels:** fits every camera. One such picture needs more memory than the server has.
