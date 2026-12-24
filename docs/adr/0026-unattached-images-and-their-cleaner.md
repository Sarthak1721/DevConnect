# 0026. No forgotten images: a list, triggers and a cleaner

- Status: Accepted
- Date: 2026-12-24

## Context

A picture lives in two systems that share no transaction: our database says who uses it, Cloudinary holds
the file. People upload a picture and never post. Posts, photos and whole accounts are deleted. The server
can stop between any two steps. Each of these can leave a file that nobody uses, nobody can find and
nobody deletes, though its owner may think it's gone.

## Decision

One rule: **every image we store at Cloudinary is used by exactly one post or profile, or it is on a
list**, the table `unattached_images`.

- **On the list before the upload.** The row is written first, then the file is sent. A crash in between
  leaves a row, never an unknown file. An upload is kept for 24 hours.
- **Off the list by the transaction that uses it.** Attaching deletes the row and writes the post or user
  in one transaction. Of two posts claiming one upload, the second finds no row. If the save fails, the
  row is back and the upload still usable.
- **Back on the list by triggers.** When a post or user row with an image is deleted, or its image changes,
  a row trigger lists the old image, due at once. It works for every path: the API, a cascade from a
  deleted account, SQL typed by hand.
- **A cleaner deletes what is due.** It runs when the API starts and after anything that may have listed an
  image. It takes up to 10 rows by moving their time 10 minutes ahead (`FOR UPDATE SKIP LOCKED`), calls
  Cloudinary with no transaction open, and then forgets the rows. "Not found" counts as deleted.
- **An image the cleaner has touched can't be attached** (`attempts = 0`): moving the time ahead makes the
  row look fresh again while its file is being deleted.

## Consequences

- Deleting a post doesn't wait for Cloudinary, and works while Cloudinary is down.
- A failed deletion is tried again when the cleaner next runs, at the earliest 10 minutes later. No timer
  waits for that: on a quiet day it can take until the next upload, deletion or start.
- After a failed upload the row stays for its 24 hours. The file may still arrive at Cloudinary after our
  timeout; deleting at once would find nothing and forget it.
- `TRUNCATE` fires no row triggers, so both seeds first copy the images in use onto the list.
- `owner_id` has no foreign key: the list must outlive the account. `public_id` has no format check: a
  trigger that fails would stop someone from deleting their post.
- Integration tests check the rule after every test that touches images.

## Alternatives considered

- **Delete at Cloudinary inside the request:** no table. If the call fails, either the deletion of the post
  fails too, or the image is forgotten. A cascade never gets there at all.
- **Compare both sides every night:** finds everything, whatever the cause. It needs a scheduler, which the
  free plan lacks, reads the whole collection every time, and could delete an image that is being attached
  at that moment.
- **Listing old images in the API's code instead of triggers:** visible in one place, but every future
  statement that touches a post or user has to remember it, and cascades can't.
- **Let Cloudinary expire uploads:** then a used image has to be marked as kept, in a second system, and a
  lost call would delete a picture in use.
