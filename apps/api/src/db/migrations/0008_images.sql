CREATE TABLE "unattached_images" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"public_id" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"url" text,
	"width" integer,
	"height" integer,
	"stored_at" timestamp (3) with time zone,
	"delete_after" timestamp (3) with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unattached_images_stored_together" CHECK (num_nulls("unattached_images"."url", "unattached_images"."width", "unattached_images"."height", "unattached_images"."stored_at") in (0, 4)),
	CONSTRAINT "unattached_images_url_https" CHECK ("unattached_images"."url" ~ '^https://'),
	CONSTRAINT "unattached_images_attempts_non_negative" CHECK ("unattached_images"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "posts" DROP CONSTRAINT "posts_image_fields_together";--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "image_width" integer;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "image_height" integer;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "image_alt" text;--> statement-breakpoint
CREATE UNIQUE INDEX "unattached_images_public_id_key" ON "unattached_images" USING btree ("public_id");--> statement-breakpoint
CREATE INDEX "unattached_images_delete_after_idx" ON "unattached_images" USING btree ("delete_after");--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_image_size_positive" CHECK ("posts"."image_width" > 0 and "posts"."image_height" > 0);--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_image_alt_valid" CHECK (char_length("posts"."image_alt") between 1 and 500 and "posts"."image_alt" ~ '[^[:space:]]' and "posts"."image_alt" !~ '[\t\n]');--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_image_alt_characters" CHECK ("posts"."image_alt" !~ '[\u0001-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]');--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_image_alt_needs_image" CHECK ("posts"."image_alt" is null or "posts"."image_url" is not null);--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_image_fields_together" CHECK (num_nulls("posts"."image_url", "posts"."image_public_id", "posts"."image_width", "posts"."image_height") in (0, 4));--> statement-breakpoint

-- Written by hand from here on (drizzle-kit can't express triggers). See docs/adr/0026.
--
-- When a post or a profile stops using an image, the image goes on the list of images to delete,
-- in the same transaction and whichever way it happened: replaced, removed, the post deleted, or
-- the whole account deleted (a cascade, which application code never sees).
--
--   * FOR EACH ROW, unlike the counter triggers in 0002: Postgres allows no transition tables
--     together with a column list, and the column list matters. A like updates posts.like_count,
--     never image_public_id, so it doesn't fire these triggers at all.
--   * date_trunc: delete_after is a timestamptz(3), and Postgres ROUNDS to the column's precision.
--     Rounded up, "now" would lie in the future for a cleaner that runs right after the commit.
--   * stored_at stays empty, so a detached image can never be attached again.
--   * ON CONFLICT DO NOTHING: an error here would make it impossible to delete the post.
CREATE FUNCTION list_detached_post_image() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO unattached_images (public_id, owner_id, delete_after)
  VALUES (OLD.image_public_id, OLD.author_id, date_trunc('milliseconds', now()))
  ON CONFLICT (public_id) DO NOTHING;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER posts_image_after_delete
  AFTER DELETE ON posts
  FOR EACH ROW WHEN (OLD.image_public_id IS NOT NULL)
  EXECUTE FUNCTION list_detached_post_image();
--> statement-breakpoint
CREATE TRIGGER posts_image_after_update
  AFTER UPDATE OF image_public_id ON posts
  FOR EACH ROW WHEN (OLD.image_public_id IS NOT NULL AND OLD.image_public_id IS DISTINCT FROM NEW.image_public_id)
  EXECUTE FUNCTION list_detached_post_image();
--> statement-breakpoint
CREATE FUNCTION list_detached_avatar() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO unattached_images (public_id, owner_id, delete_after)
  VALUES (OLD.avatar_public_id, OLD.id, date_trunc('milliseconds', now()))
  ON CONFLICT (public_id) DO NOTHING;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER users_avatar_after_delete
  AFTER DELETE ON users
  FOR EACH ROW WHEN (OLD.avatar_public_id IS NOT NULL)
  EXECUTE FUNCTION list_detached_avatar();
--> statement-breakpoint
CREATE TRIGGER users_avatar_after_update
  AFTER UPDATE OF avatar_public_id ON users
  FOR EACH ROW WHEN (OLD.avatar_public_id IS NOT NULL AND OLD.avatar_public_id IS DISTINCT FROM NEW.avatar_public_id)
  EXECUTE FUNCTION list_detached_avatar();
