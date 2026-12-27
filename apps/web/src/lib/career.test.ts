import { describe, expect, it } from 'vitest';
import {
  careerEntries,
  type CareerEntry,
  layoutCareer,
  monthsOf,
  NARROWEST,
  textWidth,
} from './career';

const TODAY = monthsOf('2026-12-26');
const entry = (title: string, start: string, end: string | null, place = 'Acme'): CareerEntry => ({
  id: title,
  title,
  place,
  start: monthsOf(start),
  end: end === null ? null : monthsOf(end),
});

/** "title@lane" for every branch, from the oldest. */
const lanes = (entries: CareerEntry[]) =>
  layoutCareer(entries, TODAY)?.branches.map((branch) => `${branch.title}@${branch.lane}`);

describe('careerEntries', () => {
  it('counts a job to the end of its last month, and education from summer to summer', () => {
    const entries = careerEntries(
      {
        experience: [
          { title: 'Intern', company: 'Acme', startDate: '2026-01', endDate: '2026-03' },
        ],
        education: [
          { degree: 'BTech', school: 'MIT-WPU', startYear: 2023, endYear: 2027 },
          { degree: 'Course', school: 'Acme', startYear: 2022, endYear: 2022 },
        ],
      },
      TODAY,
    );
    expect(entries).toEqual([
      {
        id: 'experience-0',
        title: 'Intern',
        place: 'Acme',
        start: monthsOf('2026-01'),
        end: monthsOf('2026-04'),
      },
      {
        id: 'education-0',
        title: 'BTech',
        place: 'MIT-WPU',
        start: monthsOf('2023-07'),
        end: monthsOf('2027-07'),
      },
      {
        id: 'education-1',
        title: 'Course',
        place: 'Acme',
        start: monthsOf('2022-01'),
        end: monthsOf('2023-01'),
      },
    ]);
  });

  it("leaves out what hasn't begun", () => {
    const education = [{ degree: 'MSc', school: 'Acme', startYear: 2027, endYear: null }];
    expect(careerEntries({ experience: [], education }, TODAY)).toEqual([]);
  });
});

describe('layoutCareer', () => {
  it('is null without entries, and for a career of less than a year', () => {
    expect(layoutCareer([], TODAY)).toBeNull();
    expect(layoutCareer([entry('Intern', '2026-02', null)], TODAY)).toBeNull();
  });

  it('puts branches at the same time into different lanes, the oldest outside', () => {
    const study = entry('BTech', '2023-07', '2027-07');
    const job = entry('Intern', '2026-05', null);
    expect(lanes([job, study])).toEqual(['BTech@0', 'Intern@1']);
  });

  it('uses a lane again once it is free', () => {
    const first = entry('One', '2020-01', '2021-01');
    const second = entry('Two', '2022-01', '2023-01');
    expect(lanes([first, second])).toEqual(['One@0', 'Two@0']);
  });

  it('goes on in the same lane when one job follows another', () => {
    const career = layoutCareer(
      [entry('One', '2022-01', '2024-01'), entry('Two', '2024-01', null)],
      TODAY,
    );
    expect(career?.branches).toMatchObject([
      { title: 'One', lane: 0, joined: false, continues: true, running: false },
      { title: 'Two', lane: 0, joined: true, continues: false, running: true },
    ]);
    expect(career?.branches[0]?.end).toBe(career?.branches[1]?.start);
  });

  it('leaves out a sixth branch at the same time', () => {
    const career = layoutCareer(
      Array.from({ length: 6 }, (_, index) => entry(`Job ${index}`, `2020-0${index + 1}`, null)),
      TODAY,
    );
    expect(career?.lanes).toBe(5);
    expect(career?.branches).toHaveLength(5);
  });

  it('draws even a month in forty years', () => {
    const career = layoutCareer(
      [entry('Long', '1986-01', null), entry('Short', '2000-01', '2000-02')],
      TODAY,
    );
    const short = career?.branches[1];
    expect(((short?.end ?? 0) - (short?.start ?? 0)) * NARROWEST).toBeCloseTo(24);
  });

  it('writes the place beside the title, or only the title where there is less room', () => {
    const name = (place: string) =>
      layoutCareer([entry('Developer', '2024-01', null, place)], TODAY)?.branches[0]?.name;
    expect(name('Acme')).toMatchObject({ level: 'above', withPlace: true });
    expect(
      name('The University of Applied Sciences and Arts of Western Switzerland, Delémont'),
    ).toMatchObject({
      level: 'above',
      withPlace: false,
    });
  });

  it('gives a name less room in a narrower place', () => {
    const entries = [entry('BTech', '2023-07', null), entry('Teaching assistant', '2025-08', null)];
    const nameAt = (narrowest: number) =>
      layoutCareer(entries, TODAY, { narrowest })?.branches[1]?.name;
    expect(nameAt(712)).toMatchObject({ withPlace: true });
    expect(nameAt(380)).toMatchObject({ withPlace: false });
  });

  it('marks the last pushes up to today', () => {
    const career = layoutCareer([entry('Developer', '2024-01', null)], TODAY, {
      pushes: [monthsOf('2026-11-01T09:30:00.000Z'), monthsOf('2027-02-01')],
    });
    expect(career?.pushes).toHaveLength(1);
  });

  it('marks a day once, however many projects were pushed on it', () => {
    const career = layoutCareer([entry('Developer', '2024-01', null)], TODAY, {
      pushes: [monthsOf('2026-11-01T09:30:00.000Z'), monthsOf('2026-11-01T18:00:00.000Z')],
    });
    expect(career?.pushes).toHaveLength(1);
  });

  it('keeps lines and names apart in every career', () => {
    // Not random: a test must fail for everyone or for nobody (a small linear congruential generator).
    let seed = 7;
    const next = (below: number) =>
      Math.floor(
        ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648) * below,
      );
    const titles = [
      'Intern',
      'Senior software engineer',
      'WWW Manager',
      'Wissenschaftlicher Mitarbeiter',
      'QA',
    ];

    for (let round = 0; round < 1500; round += 1) {
      const span = [24, 60, 240, 540][next(4)] ?? 24;
      const entries = Array.from({ length: 1 + next(11) }, (_, index): CareerEntry => {
        const start = Math.floor(TODAY) - next(span);
        const end = start + 1 + next(60);
        return {
          id: String(index),
          title: titles[next(5)] ?? '',
          place: 'Acme',
          start,
          end: end > TODAY || next(6) === 0 ? null : end,
        };
      });
      const narrowest = [540, NARROWEST][next(2)] ?? NARROWEST;
      const career = layoutCareer(entries, TODAY, { narrowest });
      if (!career) continue;

      const boxes = career.branches.map((branch) => {
        const { name } = branch;
        if (!name) return null;
        const width = textWidth(name.withPlace ? `${branch.title} ${branch.place}` : branch.title);
        const edge = name.at * narrowest;
        return name.level === 'above'
          ? { lo: edge + name.offset, hi: edge + name.offset + width }
          : { lo: edge - name.offset - width, hi: edge - name.offset };
      });
      const problems: string[] = [];
      career.branches.forEach((a, i) => {
        const box = boxes[i];
        if (box && (box.lo < 0 || box.hi > narrowest)) problems.push(`${a.title}: outside`);
        career.branches.forEach((b, j) => {
          if (i === j) return;
          if (a.lane === b.lane) {
            if (a.start < b.start && a.end > b.start) problems.push('two lines in one lane');
            const other = boxes[j];
            if (box && other && box.lo < other.hi && other.lo < box.hi) problems.push('two names');
          } else if (box && b.lane < a.lane) {
            const legs = [
              ...(b.joined ? [] : [b.start]),
              ...(b.continues || b.running ? [] : [b.end]),
            ];
            for (const leg of legs) {
              const x = leg * narrowest;
              if (box.lo < x + 4 && x - 4 < box.hi) problems.push(`${a.title}: on a leg`);
            }
          }
        });
      });
      expect(problems, `round ${round}`).toEqual([]);
    }
  });
});
