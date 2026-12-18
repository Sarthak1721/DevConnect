/**
 * The cache tag of one public profile (docs/adr/0014): set by the cached fetch on /u/<username>,
 * invalidated by the Server Action after the owner saves. Tags are stored in plain text by the
 * cache, so they hold only public data: the lower-case username.
 */
export function profileTag(username: string): string {
  return `profile:${username.toLowerCase()}`;
}
