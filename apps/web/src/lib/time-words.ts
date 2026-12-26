const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Which calendar day a moment is in a time zone, as a number that grows by one each day. */
function dayNumber(moment: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(moment);
  const part = (type: string) => Number(parts.find((found) => found.type === type)?.value);
  // Counting whole days in UTC, where each has 24 hours: a change to summer time can't shift the result.
  return Date.UTC(part('year'), part('month') - 1, part('day')) / DAY;
}

/**
 * "just now", "5 min ago", "2 h ago", "yesterday"; null when the date says it better.
 *
 * Yesterday is the calendar day before today where the reader is, not "24 to 48 hours ago": with that, a post
 * of Monday 23:00 would still be from yesterday on Wednesday morning.
 */
export function timeWords(iso: string, now: number, timeZone: string): string | null {
  const then = Date.parse(iso);
  const passed = now - then;
  // Also for a clock that is a little behind ours.
  if (passed < MINUTE) return 'just now';
  if (passed < HOUR) return `${Math.floor(passed / MINUTE)} min ago`;
  if (passed < DAY) return `${Math.floor(passed / HOUR)} h ago`;
  if (passed < 2 * DAY + HOUR && dayNumber(now, timeZone) - dayNumber(then, timeZone) === 1) {
    return 'yesterday';
  }
  return null;
}
