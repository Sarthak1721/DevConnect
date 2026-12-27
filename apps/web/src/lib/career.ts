import type { EducationEntry, ExperienceEntry } from '@devconnect/shared';
import { type Hue, HUES } from './hues';

/**
 * The career graph's layout: which branch runs in which lane, and where its name fits. The drawing
 * is components/public-profile/career-graph.tsx. This file knows no DOM and no clock, so every case can
 * be tested.
 *
 * Time is counted in months: year * 12 + month (0 to 11). Positions are shares of the width, from 0 to 1,
 * so CSS alone stretches the drawing. Names don't stretch. They are placed for the narrowest width the
 * graph is shown at: on a wider page only the gaps between them grow, so what fits there fits everywhere.
 */

/** On a profile. Narrower pages hide the graph: the lists of experience and education tell the same. */
export const NARROWEST = 712;
/** The radius of a branch's corners. */
export const CORNER = 28;

const MOST_LANES = 5;
/** Between a branch and the next one in its lane. */
const GAP = 14;
/** One that starts this close to another's end continues it. */
const JOINT = 12;
/** A branch of one month over forty years would be a dot. */
const SHORTEST = 24;
/** Half the width a branch's leg takes, with some air. */
const LEG = 6;
/** Between two names, or a name and a leg. */
const NAME_GAP = 8;

export type CareerEntry = {
  /** "experience-0", "education-1": the entry's place in the profile's lists. */
  id: string;
  title: string;
  place: string;
  start: number;
  end: number | null;
};

/** `offset` pixels from `at`: to the right for a name above its line, to the left for one before it. */
export type CareerName = {
  level: 'above' | 'before';
  at: number;
  offset: number;
  withPlace: boolean;
};

export type CareerBranch = {
  id: string;
  title: string;
  place: string;
  hue: Hue;
  /** 0 is the outermost lane, farthest from the main line. */
  lane: number;
  start: number;
  end: number;
  /** Still going on: the line is solid until today, and dotted up to an expected end. */
  running: boolean;
  /** Starts at the end of the branch before it, in the same lane: a station instead of a leg. */
  joined: boolean;
  /** Another branch starts at its end. */
  continues: boolean;
  /** null when it fits nowhere: the list has it. */
  name: CareerName | null;
};

export type Career = {
  lanes: number;
  today: number;
  branches: CareerBranch[];
  years: { year: number; at: number }[];
  pushes: number[];
};

/** A day or month as months, with the part of the month that has passed: "2026-07-16" → 24318.5. */
export function monthsOf(date: string): number {
  const [year = 0, month = 1, day = 1] = date.slice(0, 10).split('-').map(Number);
  return year * 12 + month - 1 + (day - 1) / 30;
}

/** What the graph shows of a profile. An entry that starts in the future isn't drawn yet. */
export function careerEntries(
  profile: { experience: ExperienceEntry[]; education: EducationEntry[] },
  today: number,
): CareerEntry[] {
  const work = profile.experience.map((entry, index) => ({
    id: `experience-${index}`,
    title: entry.title,
    place: entry.company,
    start: monthsOf(entry.startDate),
    end: entry.endDate === null ? null : monthsOf(entry.endDate) + 1,
  }));
  const study = profile.education.map((entry, index) => {
    // Education only knows years: from the middle of the first one to the middle of the last, or all
    // of a single one.
    const oneYear = entry.startYear === entry.endYear;
    return {
      id: `education-${index}`,
      title: entry.degree,
      place: entry.school,
      start: entry.startYear * 12 + (oneYear ? 0 : 6),
      end: entry.endYear === null ? null : entry.endYear * 12 + (oneYear ? 12 : 6),
    };
  });
  return [...work, ...study].filter((entry) => entry.start < today);
}

/** null for a career of less than a year: that is no picture yet. */
export function layoutCareer(
  entries: CareerEntry[],
  today: number,
  {
    pushes = [],
    narrowest = NARROWEST,
  }: {
    /** The last push to each project, in months. */
    pushes?: number[];
    /** The narrowest place, in pixels, in which this graph will stand. */
    narrowest?: number;
  } = {},
): Career | null {
  // By their start; of two that start together, the longer one is farther out.
  const sorted = entries.toSorted(
    (a, b) => a.start - b.start || (b.end ?? Infinity) - (a.end ?? Infinity),
  );
  const first = sorted[0]?.start;
  if (first === undefined || today - first < 12) return null;

  // A little air on both sides.
  const last = Math.max(today, ...sorted.map((entry) => entry.end ?? today));
  const from = first - Math.max(3, (last - first) * 0.06);
  const to = last + Math.max(1, (last - first) * 0.03);
  const at = (month: number) => (month - from) / (to - from);

  const branches = placeBranches(sorted, today, at, narrowest);
  placeNames(branches, at(today), narrowest);
  return {
    lanes: Math.max(...branches.map((branch) => branch.lane)) + 1,
    today: at(today),
    branches,
    years: yearMarks(from, to, at, narrowest),
    // Projects that were pushed on the same day share one ring.
    pushes: [...new Set(pushes)].filter((month) => month > from && month <= today).map(at),
  };
}

/**
 * Interval partitioning, the greedy algorithm for "how many meeting rooms": in the order of their start,
 * each branch takes the outermost lane that is free. That never needs more lanes than there are branches
 * at the same time. A branch that starts where another ends goes on in its lane, like a train that
 * changes its number at a station.
 */
function placeBranches(
  sorted: CareerEntry[],
  today: number,
  at: (month: number) => number,
  narrowest: number,
): CareerBranch[] {
  const branches: CareerBranch[] = [];
  const lastInLane: CareerBranch[] = [];

  sorted.forEach((entry, order) => {
    const start = at(entry.start);
    const canJoin = (branch: CareerBranch | undefined) =>
      branch !== undefined && !branch.running && Math.abs(branch.end - start) * narrowest <= JOINT;

    const free = lastInLane.findIndex(
      (branch) => canJoin(branch) || (start - branch.end) * narrowest >= GAP,
    );
    const lane = free === -1 ? lastInLane.length : free;
    if (lane >= MOST_LANES) return; // nobody can read more of them; the list has this one too

    const before = lastInLane[lane];
    const joined = canJoin(before);
    if (before && joined) {
      before.continues = true;
      before.end = start;
    }
    const branch: CareerBranch = {
      id: entry.id,
      title: entry.title,
      place: entry.place,
      hue: HUES[order % HUES.length] ?? HUES[0],
      lane,
      start,
      end: Math.max(at(entry.end ?? today), start + SHORTEST / narrowest),
      running: entry.end === null || entry.end > today,
      joined,
      continues: false,
      name: null,
    };
    lastInLane[lane] = branch;
    branches.push(branch);
  });
  return branches;
}

type Span = { lo: number; hi: number };

/**
 * A name stands above its line, at the first free place from the left; if there is none, before the
 * branch. First with the place ("Backend intern, Tidepool Labs"), then only the title. In the way are the
 * legs of the branches farther out, and whatever else is in the same lane. All in pixels at the
 * narrowest width.
 */
function placeNames(branches: CareerBranch[], today: number, narrowest: number): void {
  const px = (share: number) => share * narrowest;
  const legAt = (share: number) => ({ at: share, lo: px(share) - LEG, hi: px(share) + LEG });
  const legsOf = (branch: CareerBranch) => [
    ...(branch.joined ? [] : [legAt(branch.start)]),
    ...(branch.continues || branch.running ? [] : [legAt(branch.end)]),
  ];
  const isFree = ({ lo, hi }: Span, others: Span[]) =>
    lo >= 0 &&
    hi <= narrowest &&
    others.every((other) => hi + NAME_GAP <= other.lo || other.hi + NAME_GAP <= lo);

  const taken: (Span & { lane: number })[] = [];
  for (const branch of branches) {
    const legs = branches.filter((other) => other.lane < branch.lane).flatMap(legsOf);
    const inLane = branches
      .filter((other) => other.lane === branch.lane && other !== branch)
      .map((other) => ({ lo: px(other.start), hi: px(other.end) }));
    const names = taken.filter((name) => name.lane === branch.lane);
    const lineEnd = px(branch.running ? today : branch.end);

    const first = { at: branch.start, offset: branch.joined ? 16 : CORNER };
    const behindLegs = legs
      .filter((leg) => leg.hi > px(branch.start))
      .sort((a, b) => a.hi - b.hi)
      .map((leg) => ({ at: leg.at, offset: LEG + 10 }));

    const findSpot = (withPlace: boolean): { name: CareerName; span: Span } | null => {
      const width = textWidth(withPlace ? `${branch.title} ${branch.place}` : branch.title);
      for (const spot of [first, ...behindLegs]) {
        const lo = px(spot.at) + spot.offset;
        const span = { lo, hi: lo + width };
        // The first spot may reach over the end of a short branch; a later one needs its line below it.
        if (
          (spot === first || span.hi <= lineEnd) &&
          isFree(span, [...legs, ...inLane, ...names])
        ) {
          return { name: { level: 'above', ...spot, withPlace }, span };
        }
      }
      if (branch.joined) return null; // its neighbour stands before it
      const hi = px(branch.start) - 14;
      const span = { lo: hi - width, hi };
      const lines = inLane.map((line) => ({ lo: line.lo, hi: line.hi + LEG }));
      if (!isFree(span, [...legs, ...lines, ...names])) return null;
      return { name: { level: 'before', at: branch.start, offset: 14, withPlace }, span };
    };

    const found = findSpot(true) ?? findSpot(false);
    if (!found) continue;
    branch.name = found.name;
    taken.push({ ...found.span, lane: branch.lane });
  }
}

/** Every year, or every 2nd, 5th, … so that the numbers keep their distance. */
function yearMarks(
  from: number,
  to: number,
  at: (month: number) => number,
  narrowest: number,
): Career['years'] {
  const yearWidth = (12 / (to - from)) * narrowest;
  const step = [1, 2, 5, 10, 20].find((years) => years * yearWidth >= 54) ?? 50;
  const marks: Career['years'] = [];
  for (let year = Math.ceil(from / 12 / step) * step; year * 12 <= to; year += step) {
    const x = at(year * 12) * narrowest;
    if (x >= 18 && x <= narrowest - 18) marks.push({ year, at: at(year * 12) });
  }
  return marks;
}

/**
 * The width of a text in the graph (bold, 16 px, Atkinson Hyperlegible Next), without a browser: five
 * widths instead of one per letter. Measured against the real font: up to 7 % too much, never too little.
 */
export function textWidth(text: string): number {
  let width = 0;
  for (const character of text) {
    if (/[iljI.,:;'|! ]/.test(character)) width += 4.9;
    else if (/[frt()[\]/"-]/.test(character)) width += 6.6;
    else if (/[mwMW@%]/.test(character)) width += 14.6;
    else if (/[a-z]/.test(character)) width += 9.4;
    else if (/[ -ɏ]/.test(character)) width += 10.9;
    else width += 17; // another script, or an emoji
  }
  return width;
}
