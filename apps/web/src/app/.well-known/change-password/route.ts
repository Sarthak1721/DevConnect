/**
 * The well-known address for changing a password (https://w3c.github.io/webappsec-change-password-url/):
 * password managers send people here when a saved password has leaked.
 */
export function GET(): Response {
  // 302: temporary, so no browser remembers it should the page ever move.
  return new Response(null, { status: 302, headers: { Location: '/settings/account' } });
}
