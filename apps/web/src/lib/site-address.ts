/**
 * Where this site lives, without a slash at the end: for the addresses in link pictures and canonical links
 * (metadataBase), and for a profile on paper.
 *
 * Vercel says the production address in every build. Without that variable the public address is written out,
 * so a missing setting can't quietly send link pictures to localhost.
 */
export function siteAddress(
  env: { NODE_ENV?: string; VERCEL_PROJECT_PRODUCTION_URL?: string } = process.env,
): string {
  if (env.NODE_ENV === 'development') return 'http://localhost:3000';
  if (env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return 'https://dev-connect.vercel.app';
}
