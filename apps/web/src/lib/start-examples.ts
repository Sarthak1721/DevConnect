import type { EducationEntry, ExperienceEntry, PublicGithub } from '@devconnect/shared';
import { careerEntries, layoutCareer, monthsOf } from './career';

/**
 * The invented examples on the start page, from docs/design/drawings/start.html. They are shown by the same
 * components as real profiles and posts.
 */

/** A constant: the page is made once, at build time, and has no clock. */
const TODAY = monthsOf('2026-12-26');

/** The narrowest place for the graph on the start page (components/start/stop.tsx). */
const NARROWEST = 540;

const experience: ExperienceEntry[] = [
  {
    title: 'Backend intern',
    company: 'Tidepool Labs',
    startDate: '2026-05-01',
    endDate: null,
  },
  {
    title: 'Teaching assistant',
    company: 'Pune University',
    startDate: '2025-08-01',
    endDate: '2026-04-01',
  },
];

const education: EducationEntry[] = [
  { school: 'Pune University', degree: 'BTech Electronics', startYear: 2023, endYear: 2027 },
];

const pushes = ['2026-03-16', '2026-07-16', '2026-10-04', '2026-12-22'].map(monthsOf);

export const EXAMPLE_CAREER = layoutCareer(careerEntries({ experience, education }, TODAY), TODAY, {
  pushes,
  narrowest: NARROWEST,
});

/** The same career in words: on a phone, and for screen readers. */
export const EXAMPLE_CAREER_LIST = [
  { id: 'experience-0', time: 'May 2026 to today' },
  { id: 'experience-1', time: 'Aug 2025 to Apr 2026' },
  { id: 'education-0', time: '2023 to 2027' },
].flatMap(({ id, time }) => {
  const branch = EXAMPLE_CAREER?.branches.find((found) => found.id === id);
  return branch ? [{ id, time, title: branch.title, place: branch.place, hue: branch.hue }] : [];
});

/** Without an address: invented projects lead nowhere, so their rows aren't links. */
export const EXAMPLE_PROJECTS: PublicGithub['repositories'] = [
  {
    name: 'payments-ledger',
    description: 'Double-entry bookkeeping. A transfer can be repeated and is booked once.',
    htmlUrl: '',
    language: 'TypeScript',
    stars: 18,
    forks: 0,
    pushedOn: null,
  },
  {
    name: 'keyset-demo',
    description: 'Page 500 as fast as page 1, with the numbers to prove it.',
    htmlUrl: '',
    language: 'SQL',
    stars: 7,
    forks: 0,
    pushedOn: null,
  },
];

export const EXAMPLE_POST = `Small win: moved a hot loop from \`HashMap\` to a sorted \`Vec\` with binary search. For 200 keys the branch predictor likes it better than the hash does.

\`\`\`rust
let i = keys.binary_search(&needle);
match i {
    Ok(at) => Some(&values[at]),
    Err(_) => None,
}
\`\`\``;
