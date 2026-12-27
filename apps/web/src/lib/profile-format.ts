/**
 * Formatting for the public profile. Pure string work, no Date: "2024-03" is a calendar month,
 * not an instant, and converting it through Date could shift it by a time zone.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2024-03" → "Mar 2024". Anything unexpected is shown as it is rather than hidden. */
export function formatYearMonth(value: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && month ? `${month} ${match[1]}` : value;
}

/** "2023-06-14" → "June 2023", for "Joined June 2023". */
export function formatJoined(date: string): string {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date);
  if (!match) return date;
  const month = Number(match[2]);
  const name = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ][month - 1];
  return name ? `${name} ${match[1]}` : date;
}

/** "2026-12-01" (a UTC day from the API) → "Dec 1, 2026". String work only, so no time zone. */
export function formatUtcDay(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && month ? `${month} ${Number(match[3])}, ${match[1]}` : day;
}

/**
 * "2026-12-18T09:30:00.000Z" → "Dec 18, 2026, 09:30 UTC". Said in UTC on purpose: the same text on
 * the server and in every browser, and no hydration mismatch.
 */
export function formatUtcDateTime(iso: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return match?.[1] && match[2] ? `${formatUtcDay(match[1])}, ${match[2]} UTC` : iso;
}

/**
 * The link to put in href, or null. The API already refuses anything but http(s), and the
 * database refuses it for social links; this is the last check before a link reaches a page, so a
 * javascript: URL can't become clickable even if bad data got in some other way.
 */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** How many characters the longest word has: a name on a profile is as large as this word allows. */
export function longestWord(name: string): number {
  return Math.max(...name.split(/[\s-]+/).map((word) => [...word].length));
}

/** What to show for a link: the address without the scheme or a trailing slash. */
export function displayUrl(href: string): string {
  return href.replace(/^https?:\/\//, '').replace(/\/$/, '');
}
