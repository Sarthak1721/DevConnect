/**
 * Months and years on a profile (experience, education).
 *
 * "Not in the future" needs a clock and a time zone. The browser and the API each use their own
 * clock, but the same calendar: the one of UTC+14 (Kiribati), the earliest time zone on Earth. A
 * month counts as started as soon as it has started anywhere, so someone in India writing "this
 * month" on the 1st at 02:00 isn't refused because it's still the previous month in UTC. The
 * price: for a few hours a month, a person west of UTC+14 can enter next month. That's harmless.
 */

/** 'YYYY-MM' with a real month (01–12). */
export const YEAR_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The oldest year accepted: before any plausible developer's career or studies. */
export const EARLIEST_YEAR = 1950;

const EARLIEST_TIME_ZONE_OFFSET_MS = 14 * 60 * 60 * 1000; // UTC+14

/** The calendar date in UTC+14 at the instant `now`. */
function inEarliestTimeZone(now: Date): Date {
  return new Date(now.getTime() + EARLIEST_TIME_ZONE_OFFSET_MS);
}

/** The latest month that has started somewhere on Earth, as 'YYYY-MM'. */
export function latestMonth(now: Date = new Date()): string {
  const date = inEarliestTimeZone(now);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The latest year that has started somewhere on Earth. */
export function latestYear(now: Date = new Date()): number {
  return inEarliestTimeZone(now).getUTCFullYear();
}

/** The year of a 'YYYY-MM' string. */
export function yearOf(yearMonth: string): number {
  return Number(yearMonth.slice(0, 4));
}
