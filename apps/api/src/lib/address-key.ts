import { isIPv4, isIPv6 } from 'node:net';

/**
 * The part of an IP address that stands for one connection, for limits per address.
 *
 * - IPv4: the address. "::ffff:203.0.113.7" is the same address, as a socket that also accepts IPv6
 *   writes it.
 * - IPv6: the first 64 bits, the network. Providers give each connection at least a whole /64, and a
 *   device picks new addresses inside it whenever it likes: counted one by one, no limit would hold.
 */
export function addressKey(address: string | undefined): string {
  if (address === undefined) return 'unknown';
  if (isIPv4(address)) return address;
  const [bare = ''] = address.split('%'); // fe80::1%eth0: the zone only means something on that host
  if (!isIPv6(bare)) return 'unknown';

  const groups = groupsOf(bare);
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = groups;
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff) {
    return [g >> 8, g & 0xff, h >> 8, h & 0xff].join('.');
  }
  return `${[a, b, c, d].map((group) => group.toString(16)).join(':')}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address. */
function groupsOf(address: string): number[] {
  // The URL parser writes every form of an IPv6 address the same way, a dotted ending included.
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const parse = (part: string | undefined) =>
    part ? part.split(':').map((group) => Number.parseInt(group, 16)) : [];
  const [before, after] = canonical.split('::');
  const [head, tail] = [parse(before), parse(after)];
  return [...head, ...Array.from({ length: 8 - head.length - tail.length }, () => 0), ...tail];
}
