import { z } from 'zod';
import { skillSchema } from './profile';
import { findTextProblem } from './text';

/**
 * Skills: a shared vocabulary ("TypeScript", "Node.js") with a URL-safe slug per entry
 * ("typescript", "node-js"). The slug is the identity: two names with the same slug are the same
 * skill, so "node.js" typed by one person reuses the "Node.js" someone else created first.
 * docs/adr/0016 explains the choices.
 */

export const SKILL_NAME_MAX_LENGTH = 40;
/** The skills_slug_format CHECK. */
export const SKILL_SLUG_MAX_LENGTH = 40;
export const MAX_SKILLS = 20;

/** The display name as stored: trimmed, inner whitespace collapsed ("Machine   Learning"). */
export function normalizeSkillName(raw: string): string {
  return raw.trim().replace(/\s+/gu, ' ');
}

/**
 * Letters that Unicode decomposition (NFKD) doesn't turn into ASCII. Without this map, "Straße"
 * would become "strae". Not a transliteration of whole scripts: Greek, Cyrillic, CJK... end up
 * with no ASCII left and are refused with a clear message.
 */
const SPECIAL_LETTERS: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
};

/**
 * The URL/lookup form of a skill name. May return "" when nothing ASCII is left: callers refuse
 * that (see findSkillNameProblem).
 *
 *   Node.js → node-js       C++ → c-plus-plus     C# → c-sharp     C → c
 *   .NET → dot-net          ASP.NET → asp-net     UI/UX → ui-ux    Español → espanol
 *
 * Symbols that carry meaning in skill names are spelled out, so C, C++ and C# stay three skills
 * instead of all becoming "c". A dot at the start of a word (".NET") is read as "dot", which keeps
 * ".NET" apart from any skill called "Net"; a dot inside a word (Node.js) is just a separator.
 */
export function slugify(name: string): string {
  // NFKD splits "ñ" into "n" + a combining tilde and "Ｃ" (full width) into "C"; dropping the
  // combining marks (\p{M}) then leaves the plain letter.
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  return Array.from(plain, (char) => SPECIAL_LETTERS[char] ?? char)
    .join('')
    .replace(/\+/g, ' plus ')
    .replace(/([a-z0-9])#/g, '$1 sharp ')
    .replace(/(^|[^a-z0-9])\.(?=[a-z0-9])/g, '$1 dot ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** What's wrong with an (already normalised) skill name, or undefined. */
export function findSkillNameProblem(name: string): string | undefined {
  const textProblem = findTextProblem(name, { min: 1, max: SKILL_NAME_MAX_LENGTH });
  if (textProblem) return textProblem;
  const slug = slugify(name);
  if (slug === '') return 'Use at least one Latin letter or digit (a–z, 0–9).';
  // Refused rather than cut short: cutting could make two different skills share a slug.
  if (slug.length > SKILL_SLUG_MAX_LENGTH) {
    return `This name is too long once written for a web address (${slug.length} characters, at most ${SKILL_SLUG_MAX_LENGTH}). Please shorten it.`;
  }
  return undefined;
}

/** One skill as the user typed it, turned into { name, slug }. */
export const skillNameSchema = z.string({ error: 'Enter a skill.' }).transform((raw, ctx) => {
  const name = normalizeSkillName(raw);
  const problem = findSkillNameProblem(name);
  if (problem) {
    ctx.issues.push({ code: 'custom', message: problem, input: raw });
    return z.NEVER;
  }
  return { name, slug: slugify(name) };
});

/**
 * Body of PUT /users/me/skills: the complete, ordered list (it replaces the stored one).
 * Two entries with the same slug ("C++" and "c++") are refused at the later one's index.
 */
export const skillsUpdateSchema = z.strictObject({
  skills: z
    .array(skillNameSchema)
    .max(MAX_SKILLS, { error: `Add at most ${MAX_SKILLS} skills.` })
    .check((ctx) => {
      const firstIndex = new Map<string, number>();
      ctx.value.forEach((skill, index) => {
        const earlier = firstIndex.get(skill.slug);
        if (earlier === undefined) {
          firstIndex.set(skill.slug, index);
          return;
        }
        ctx.issues.push({
          code: 'custom',
          message: `Already in the list as #${earlier + 1}.`,
          path: [index],
          input: skill.name,
        });
      });
    }),
});

export type SkillsUpdate = z.output<typeof skillsUpdateSchema>;

/** Query string of GET /skills (autocomplete). */
export const skillSearchQuerySchema = z.object({
  query: z
    .string({ error: 'Type part of a skill name.' })
    .trim()
    .min(1, { error: 'Type part of a skill name.' })
    .max(SKILL_NAME_MAX_LENGTH, { error: `Use at most ${SKILL_NAME_MAX_LENGTH} characters.` }),
});

export const SKILL_SEARCH_LIMIT = 10;

/** Body of GET /skills and PUT /users/me/skills. */
export const skillListSchema = z.object({ skills: z.array(skillSchema) });

export type SkillList = z.infer<typeof skillListSchema>;
