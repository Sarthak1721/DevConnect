import type { Hue } from './hues';

/**
 * What the start page says about this project. Every number was counted or measured, on the day named here, and
 * stands in docs/testing.md too. Count again before changing one.
 */
export const REPOSITORY = 'https://github.com/Sarthak1721/DevConnect';

export const COUNTED_ON = '27 December 2026';

export const TESTS = { unit: 984, integration: 606, browser: 165 };

/** The load test: with 500 people at once on a tenth of a CPU, the site still answered in time. */
export const PEOPLE_AT_ONCE = 500;

export const LOAD_TESTED_ON = '26 December 2026';

const allTests = TESTS.unit + TESTS.integration + TESTS.browser;

export type Phase = {
  number: number;
  name: string;
  built: string;
  pullRequest: number;
  hue: Hue;
};

/** The five lines of the start page, from the top. */
export const PHASES = [
  {
    number: 13,
    name: 'Testing',
    built: `${allTests.toLocaleString('en-US')} automated tests`,
    pullRequest: 37,
    hue: 'coral',
  },
  {
    number: 12,
    name: 'Security',
    built: 'Limits, and a strict content policy',
    pullRequest: 35,
    hue: 'blue',
  },
  { number: 6, name: 'Posts', built: 'Code that stays code', pullRequest: 23, hue: 'amber' },
  {
    number: 5,
    name: 'GitHub',
    built: 'Repositories that are really yours',
    pullRequest: 19,
    hue: 'green',
  },
  {
    number: 4,
    name: 'Profiles',
    built: 'One page for every developer',
    pullRequest: 16,
    hue: 'violet',
  },
] as const satisfies readonly Phase[];
