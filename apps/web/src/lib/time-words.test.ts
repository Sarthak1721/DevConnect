import { describe, expect, it } from 'vitest';
import { durationWords, timeWords } from './time-words';

const words = (iso: string, now: string, timeZone = 'UTC') =>
  timeWords(iso, Date.parse(now), timeZone);

describe('timeWords', () => {
  const posted = '2026-12-21T12:00:00.000Z';

  it.each([
    ['2026-12-21T12:00:00.000Z', 'just now'],
    ['2026-12-21T12:00:59.999Z', 'just now'],
    ['2026-12-21T12:01:00.000Z', '1 min ago'],
    ['2026-12-21T12:59:59.999Z', '59 min ago'],
    ['2026-12-21T13:00:00.000Z', '1 h ago'],
    ['2026-12-22T11:59:59.999Z', '23 h ago'],
    ['2026-12-22T12:00:00.000Z', 'yesterday'],
    ['2026-12-22T23:59:59.999Z', 'yesterday'],
    ['2026-12-23T00:00:00.000Z', null],
    ['2027-12-22T12:00:00.000Z', null],
  ])('at %s: %s', (now, expected) => {
    expect(words(posted, now)).toBe(expected);
  });

  it('is patient with a clock that runs behind', () => {
    expect(words(posted, '2026-12-21T11:58:00.000Z')).toBe('just now');
  });

  it('calls only the calendar day before today yesterday', () => {
    const mondayNight = '2026-12-21T23:00:00.000Z';
    expect(words(mondayNight, '2026-12-22T08:00:00.000Z')).toBe('9 h ago');
    expect(words(mondayNight, '2026-12-22T23:30:00.000Z')).toBe('yesterday');
    expect(words(mondayNight, '2026-12-23T08:00:00.000Z')).toBeNull();
  });

  it("goes by the reader's calendar", () => {
    // 20:00 UTC on Monday is already Tuesday in India, and still Monday in New York.
    const evening = '2026-12-21T20:00:00.000Z';
    const now = '2026-12-23T04:00:00.000Z';
    expect(words(evening, now, 'Asia/Kolkata')).toBe('yesterday');
    expect(words(evening, now, 'UTC')).toBeNull();
    expect(words(evening, now, 'America/New_York')).toBe('yesterday');
  });

  it('works on the days on which the clock changes', () => {
    // Berlin: 25 October 2026 has 25 hours, 29 March 2026 has 23.
    expect(words('2026-10-24T22:30:00.000Z', '2026-10-26T22:30:00.000Z', 'Europe/Berlin')).toBe(
      'yesterday',
    );
    expect(words('2026-03-28T23:30:00.000Z', '2026-03-30T21:30:00.000Z', 'Europe/Berlin')).toBe(
      'yesterday',
    );
    expect(
      words('2026-03-28T22:30:00.000Z', '2026-03-29T22:30:00.000Z', 'Europe/Berlin'),
    ).toBeNull();
  });
});

describe('durationWords', () => {
  it.each([
    [0, 'less than a minute'],
    [59, 'less than a minute'],
    [60, '1 minute'],
    [3_599, '59 minutes'],
    [7_300, '2 hours'],
    [86_400, '1 day'],
    [250_000, '2 days'],
  ])('%i seconds: %s', (seconds, words) => {
    expect(durationWords(seconds)).toBe(words);
  });
});
