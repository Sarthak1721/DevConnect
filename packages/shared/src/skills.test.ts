import { describe, expect, it } from 'vitest';
import {
  findSkillNameProblem,
  normalizeSkillName,
  skillNameSchema,
  skillsUpdateSchema,
  slugify,
} from './skills';

describe('slugify', () => {
  it.each([
    ['Node.js', 'node-js'],
    ['C++', 'c-plus-plus'],
    ['C#', 'c-sharp'],
    ['C', 'c'],
    ['F#', 'f-sharp'],
    ['Objective-C', 'objective-c'],
    ['UI/UX', 'ui-ux'],
    ['Español', 'espanol'],
    ['.NET', 'dot-net'],
    ['ASP.NET', 'asp-net'],
    ['Vue.js', 'vue-js'],
    ['Machine Learning', 'machine-learning'],
    ['Notepad++', 'notepad-plus-plus'],
    ['Straße', 'strasse'],
    ['ＴｙｐｅＳｃｒｉｐｔ', 'typescript'], // full-width letters
    ['  --Rust--  ', 'rust'],
  ])('%j → %j', (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it('keeps C, C++ and C# apart', () => {
    const slugs = ['C', 'C++', 'C#'].map(slugify);
    expect(new Set(slugs).size).toBe(3);
  });

  it('leaves nothing for names without Latin letters or digits', () => {
    expect(slugify('日本語')).toBe('');
    expect(slugify('Ελληνικά')).toBe('');
  });
});

describe('normalizeSkillName', () => {
  it('trims and collapses inner whitespace', () => {
    expect(normalizeSkillName('  Machine \t  Learning ')).toBe('Machine Learning');
  });
});

describe('findSkillNameProblem', () => {
  it('refuses a name with no ASCII letter or digit, with a clear message', () => {
    expect(findSkillNameProblem('日本語')).toBe(
      'Use at least one Latin letter or digit (a–z, 0–9).',
    );
  });

  it('refuses a name whose slug would be longer than 40 characters', () => {
    // 20 characters, but every "+" becomes "-plus-".
    expect(findSkillNameProblem('C++++++++++++++++++')).toMatch(/too long once written/);
  });

  it('refuses names that are empty, too long, or contain control characters', () => {
    expect(findSkillNameProblem('')).toBe('Fill in this field.');
    expect(findSkillNameProblem('a'.repeat(41))).toBe('Use at most 40 characters.');
    expect(findSkillNameProblem('Go\nRust')).toBe('Remove line breaks and control characters.');
    expect(findSkillNameProblem('Go\ud800')).toBe('Remove the invalid characters.');
  });
});

describe('skillNameSchema', () => {
  it('returns the display name and its slug', () => {
    expect(skillNameSchema.parse('  Node.js ')).toEqual({ name: 'Node.js', slug: 'node-js' });
  });
});

describe('skillsUpdateSchema', () => {
  it('keeps the order', () => {
    const parsed = skillsUpdateSchema.parse({ skills: ['Rust', 'C', 'C++', 'C#'] });
    expect(parsed.skills.map((skill) => skill.slug)).toEqual([
      'rust',
      'c',
      'c-plus-plus',
      'c-sharp',
    ]);
  });

  it('refuses a duplicate slug at the index of the repeat', () => {
    const result = skillsUpdateSchema.safeParse({ skills: ['Go', 'Node.js', 'node js'] });
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0]?.path).toEqual(['skills', 2]);
    expect(result.error?.issues[0]?.message).toBe('Already in the list as #2.');
  });

  it('allows at most 20 skills', () => {
    const skills = Array.from({ length: 21 }, (_, i) => `Skill ${i}`);
    expect(skillsUpdateSchema.safeParse({ skills }).success).toBe(false);
    expect(skillsUpdateSchema.safeParse({ skills: skills.slice(0, 20) }).success).toBe(true);
  });

  it('reports an invalid name at its index', () => {
    const result = skillsUpdateSchema.safeParse({ skills: ['Go', '日本語'] });
    expect(result.error?.issues[0]?.path).toEqual(['skills', 1]);
  });

  it('accepts an empty list (clears the skills)', () => {
    expect(skillsUpdateSchema.parse({ skills: [] })).toEqual({ skills: [] });
  });
});
