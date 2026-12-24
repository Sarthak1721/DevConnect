import { z } from 'zod';
import { nameSchema } from './auth';
import { publicGithubSchema } from './github';
import { EARLIEST_YEAR, latestMonth, latestYear, YEAR_MONTH_PATTERN, yearOf } from './dates';
import { nullableText, requiredText } from './text';
import { isDomainOrSubdomain, normalizeUrl, type UrlRules } from './urls';

/**
 * Validation for the profile endpoints (PATCH /users/me/profile, the public profile), shared by
 * the editor's forms (instant feedback) and the API (the rule that actually holds).
 *
 * The database repeats the length and link rules as CHECK constraints
 * (apps/api/src/db/schema/users.ts). The inner shape of experience and education (JSONB) is
 * guarded here only: see docs/database.md.
 */

export const HEADLINE_MAX_LENGTH = 120;
export const LOCATION_MAX_LENGTH = 100;
export const BIO_MAX_LENGTH = 2000;
export const MAX_EXPERIENCE_ENTRIES = 20;
export const MAX_EDUCATION_ENTRIES = 20;
export const EXPERIENCE_TITLE_MAX_LENGTH = 100;
export const EXPERIENCE_COMPANY_MAX_LENGTH = 100;
/**
 * 500, not more: the whole profile has to fit in one 100 kB request body even when every
 * character takes 4 bytes. 20 entries × (100 + 100 + 500) × 4 = 56,000 bytes; at 1000 it would be
 * 96,000 for experience alone. See the "largest valid profile" test.
 */
export const EXPERIENCE_DESCRIPTION_MAX_LENGTH = 500;
export const SCHOOL_MAX_LENGTH = 100;
export const DEGREE_MAX_LENGTH = 100;
/** A future end year is an expected graduation: up to 10 years ahead (an MD/PhD started now). */
export const EDUCATION_MAX_YEARS_AHEAD = 10;

// ---------------------------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------------------------

/** The portfolio link: http or https (as its CHECK says), stored in canonical form. */
export const portfolioUrlSchema = z
  .string({ error: 'Enter a web address, or leave the field empty.' })
  .nullable()
  .transform((value, ctx) => {
    const trimmed = value?.trim() ?? '';
    if (trimmed === '') return null;
    const result = normalizeUrl(trimmed, { httpsOnly: false });
    if (!result.ok) {
      ctx.issues.push({ code: 'custom', message: result.message, input: value });
      return z.NEVER;
    }
    return result.href;
  });

export const SOCIAL_LINK_KEYS = ['github', 'linkedin', 'x', 'website'] as const;
export type SocialLinkKey = (typeof SOCIAL_LINK_KEYS)[number];

/**
 * Which hosts each social link may point to, so a link labelled "GitHub" can't lead elsewhere.
 * LinkedIn and X: their subdomains too (in.linkedin.com, mobile.twitter.com); every subdomain of
 * a domain belongs to its owner. GitHub: the two hosts profiles live on (gist.github.com and
 * pages on github.io aren't profiles).
 */
const SOCIAL_LINK_RULES: Record<SocialLinkKey, UrlRules> = {
  github: {
    httpsOnly: true,
    host: {
      isAllowed: (host) => host === 'github.com' || host === 'www.github.com',
      message: 'Use a github.com address, e.g. https://github.com/your-name.',
    },
  },
  linkedin: {
    httpsOnly: true,
    host: {
      isAllowed: (host) => isDomainOrSubdomain(host, 'linkedin.com'),
      message: 'Use a linkedin.com address, e.g. https://www.linkedin.com/in/your-name.',
    },
  },
  x: {
    httpsOnly: true,
    host: {
      isAllowed: (host) =>
        isDomainOrSubdomain(host, 'x.com') || isDomainOrSubdomain(host, 'twitter.com'),
      message: 'Use an x.com or twitter.com address, e.g. https://x.com/your-name.',
    },
  },
  website: { httpsOnly: true },
};

/** One social link: "" or null removes it (undefined in the output), anything else must be valid. */
function socialLinkSchema(key: SocialLinkKey) {
  return z
    .string({ error: 'Enter a web address, or leave the field empty.' })
    .nullable()
    .optional()
    .transform((value, ctx) => {
      const trimmed = value?.trim() ?? '';
      if (trimmed === '') return undefined;
      const result = normalizeUrl(trimmed, SOCIAL_LINK_RULES[key]);
      if (!result.ok) {
        ctx.issues.push({ code: 'custom', message: result.message, input: value });
        return z.NEVER;
      }
      return result.href;
    });
}

/** The stored shape: only the links that are set. */
export type SocialLinks = Partial<Record<SocialLinkKey, string>>;

/** All four links, replacing the stored object. Unknown keys are refused (the database agrees). */
export const socialLinksSchema = z
  .strictObject({
    github: socialLinkSchema('github'),
    linkedin: socialLinkSchema('linkedin'),
    x: socialLinkSchema('x'),
    website: socialLinkSchema('website'),
  })
  .transform((links): SocialLinks => {
    const set: SocialLinks = {};
    for (const key of SOCIAL_LINK_KEYS) {
      const href = links[key];
      if (href !== undefined) set[key] = href;
    }
    return set;
  });

// ---------------------------------------------------------------------------------------------
// Experience and education
// ---------------------------------------------------------------------------------------------

/** A month, 'YYYY-MM', that has started (see dates.ts for which clock). */
const yearMonthSchema = z
  .string({ error: 'Choose a month.' })
  .regex(YEAR_MONTH_PATTERN, { error: 'Use the format YYYY-MM, e.g. 2024-03.', abort: true })
  .refine((value) => yearOf(value) >= EARLIEST_YEAR, {
    error: `Use a year from ${EARLIEST_YEAR} on.`,
    abort: true,
  })
  .refine((value) => value <= latestMonth(), { error: "This month hasn't started yet." });

export const experienceEntrySchema = z
  .strictObject({
    title: requiredText(EXPERIENCE_TITLE_MAX_LENGTH),
    company: requiredText(EXPERIENCE_COMPANY_MAX_LENGTH),
    startDate: yearMonthSchema,
    /** null = current role. */
    endDate: yearMonthSchema.nullable(),
    /** Optional. Left out of the stored entry when empty. */
    description: nullableText(EXPERIENCE_DESCRIPTION_MAX_LENGTH, { multiline: true })
      .optional()
      .transform((value) => value ?? undefined),
  })
  // 'YYYY-MM' strings sort like the months they name, so a string comparison is enough.
  .check((ctx) => {
    const { startDate, endDate } = ctx.value;
    if (endDate !== null && endDate < startDate) {
      ctx.issues.push({
        code: 'custom',
        message: "The end can't be before the start.",
        path: ['endDate'],
        input: endDate,
      });
    }
  });

/**
 * An entry as stored in profiles.experience (JSONB) and returned by the API. Written out rather
 * than inferred, because the schema's output type spells the optional description as
 * `description: string | undefined`, while stored entries simply leave the key out.
 */
export type ExperienceEntry = {
  title: string;
  company: string;
  /** 'YYYY-MM' */
  startDate: string;
  /** 'YYYY-MM'; null = current role */
  endDate: string | null;
  description?: string;
};

const yearSchema = z
  .number({ error: 'Enter a year.' })
  .int({ error: 'Enter a whole year, e.g. 2024.' })
  .min(EARLIEST_YEAR, { error: `Use a year from ${EARLIEST_YEAR} on.` });

export const educationEntrySchema = z
  .strictObject({
    school: requiredText(SCHOOL_MAX_LENGTH),
    degree: requiredText(DEGREE_MAX_LENGTH),
    startYear: yearSchema.refine((year) => year <= latestYear(), {
      error: "This year hasn't started yet.",
    }),
    /** null = still studying, with no expected end given. */
    endYear: yearSchema.nullable(),
  })
  .check((ctx) => {
    const { startYear, endYear } = ctx.value;
    if (endYear === null) return;
    const latest = latestYear() + EDUCATION_MAX_YEARS_AHEAD;
    const problem =
      endYear < startYear
        ? "The end can't be before the start."
        : endYear > latest
          ? `Use an expected end year up to ${latest}.`
          : undefined;
    if (problem) {
      ctx.issues.push({ code: 'custom', message: problem, path: ['endYear'], input: endYear });
    }
  });

export type EducationEntry = z.output<typeof educationEntrySchema>;

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

/**
 * Every editable profile field, as a plain object schema without refinements of its own, so the
 * editor's sections can `.pick()` the fields they show (Zod refuses .pick() on a refined object).
 */
export const profileFieldsSchema = z.strictObject({
  name: nameSchema,
  headline: nullableText(HEADLINE_MAX_LENGTH),
  location: nullableText(LOCATION_MAX_LENGTH),
  bio: nullableText(BIO_MAX_LENGTH, { multiline: true }),
  portfolioUrl: portfolioUrlSchema,
  socialLinks: socialLinksSchema,
  experience: z.array(experienceEntrySchema).max(MAX_EXPERIENCE_ENTRIES, {
    error: `Add at most ${MAX_EXPERIENCE_ENTRIES} positions.`,
  }),
  education: z.array(educationEntrySchema).max(MAX_EDUCATION_ENTRIES, {
    error: `Add at most ${MAX_EDUCATION_ENTRIES} entries.`,
  }),
});

/**
 * Body of PATCH /users/me/profile. Partial: an omitted field stays as it is, null clears a
 * nullable field, and an object or array replaces the stored one. Unknown keys are refused, which
 * catches typos ("socialLink") that would otherwise be silently ignored.
 */
export const profileUpdateSchema = profileFieldsSchema
  .partial()
  .refine((update) => Object.keys(update).length > 0, { error: 'Send at least one field.' });

export type ProfileUpdate = z.output<typeof profileUpdateSchema>;
export type ProfileUpdateInput = z.input<typeof profileUpdateSchema>;

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

export const skillSchema = z.object({ name: z.string(), slug: z.string() });

export type Skill = z.infer<typeof skillSchema>;

/**
 * A profile as anyone may see it: GET /users/:username (and /users/me/profile, for the editor).
 * Deliberately no email, no password hash, no avatar public id, and no user id: nothing needs the
 * id yet, and adding a field later is easy while taking one away breaks clients.
 */
export const publicProfileSchema = z.object({
  username: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  /** The day the account was created, 'YYYY-MM-DD' (UTC). */
  joinedAt: z.string(),
  headline: z.string().nullable(),
  bio: z.string().nullable(),
  location: z.string().nullable(),
  portfolioUrl: z.string().nullable(),
  socialLinks: z.object({
    github: z.string().optional(),
    linkedin: z.string().optional(),
    x: z.string().optional(),
    website: z.string().optional(),
  }),
  experience: z.array(
    z.object({
      title: z.string(),
      company: z.string(),
      startDate: z.string(),
      endDate: z.string().nullable(),
      description: z.string().optional(),
    }),
  ),
  education: z.array(
    z.object({
      school: z.string(),
      degree: z.string(),
      startYear: z.number(),
      endYear: z.number().nullable(),
    }),
  ),
  /** In the order the owner chose. */
  skills: z.array(skillSchema),
  /**
   * The linked GitHub account ("Verified via GitHub"), or null. The API always sends this key; the
   * default only matters while a release rolls out, when the new web app can briefly meet the
   * previous API, which doesn't send it yet (docs/deployment.md, Phase 5 release).
   */
  github: publicGithubSchema.nullable().default(null),
  /**
   * Kept exact by triggers (ADR 0010). The API always sends them; optional only while a release
   * rolls out, like `github` above. The page hides a missing count: a 0 would be a false statement.
   */
  followerCount: z.number().optional(),
  followingCount: z.number().optional(),
  postCount: z.number().optional(),
});

export type PublicProfile = z.infer<typeof publicProfileSchema>;

/** The caller's own profile (/users/me/profile): the public one, and what only its owner needs. */
export const ownProfileSchema = publicProfileSchema.extend({
  /** Whether avatarUrl is a photo they uploaded, which they can remove, or their GitHub photo. */
  hasOwnAvatar: z.boolean().default(false),
});

export type OwnProfile = z.infer<typeof ownProfileSchema>;
