import { z } from 'zod';
import { countCharacters } from './password-policy';

/**
 * Building blocks for the free-text fields people fill in (profile, skills). Every field follows
 * the same rules, so "120 characters" means the same thing in the form, the API and the CHECK
 * constraint:
 *
 *  - Lengths are counted in Unicode code points, like Postgres's char_length ("😀" counts once).
 *  - Text must be well-formed UTF-16. A "lone surrogate" (half of an emoji, e.g. "\ud800") is
 *    valid in a JavaScript string but not in JSON text stored by Postgres: jsonb refuses it, which
 *    would turn a typo-level problem into a 500. JSON.stringify also writes it as a 6-byte
 *    "\ud800" escape, which would break the worst-case size estimate of a profile.
 *  - Single-line fields refuse control characters (line breaks, tabs, NUL...); multi-line fields
 *    accept line breaks and tabs only, with Windows line endings (\r\n) turned into \n.
 */

/**
 * True when every surrogate code unit is part of a pair. String.prototype.isWellFormed() does
 * this, but it's ES2024 and this package targets ES2023 (older browsers lack it).
 */
export function isWellFormedUtf16(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      // A high surrogate must be followed by a low one.
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i += 1; // skip the low half of the pair
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return false; // a low surrogate without a high one before it
    }
  }
  return true;
}

export const INVALID_CHARACTERS_MESSAGE = 'Remove the invalid characters.';

export type TextRules = {
  /** Minimum length in code points (default 0). */
  min?: number;
  /** Maximum length in code points. */
  max: number;
  /** Allow line breaks and tabs (default false). */
  multiline?: boolean;
};

// Control characters other than line feed and tab (\p{Cc} is Unicode's "control" category).
const CONTROL_EXCEPT_NEWLINE_AND_TAB = /(?![\n\t])\p{Cc}/u;
const ANY_CONTROL = /\p{Cc}/u;

/** What's wrong with a piece of (already trimmed) text, or undefined if it's fine. */
export function findTextProblem(value: string, rules: TextRules): string | undefined {
  if (!isWellFormedUtf16(value)) return INVALID_CHARACTERS_MESSAGE;
  if (rules.multiline ? CONTROL_EXCEPT_NEWLINE_AND_TAB.test(value) : ANY_CONTROL.test(value)) {
    return rules.multiline
      ? 'Remove control characters.'
      : 'Remove line breaks and control characters.';
  }
  const length = countCharacters(value);
  const min = rules.min ?? 0;
  if (length < min) return min === 1 ? 'Fill in this field.' : `Use at least ${min} characters.`;
  if (length > rules.max) return `Use at most ${rules.max} characters.`;
  return undefined;
}

/**
 * Cuts `text` to at most `max` code points. With an ellipsis, a cut text ends in "…" and the "…"
 * counts towards `max`.
 *
 * Code points, not UTF-16 units: `"…😀…".slice()` can cut an emoji in half and leave a lone
 * surrogate, which Postgres can't store in jsonb and JSON.stringify writes as "\ud83d". Array.from
 * splits a string into code points, so a cut always falls between whole characters. Lengths then
 * agree with Postgres's char_length, which the CHECKs use.
 */
export function truncateCodePoints(text: string, max: number, ellipsis = false): string {
  const codePoints = Array.from(text);
  if (codePoints.length <= max) return text;
  return ellipsis ? `${codePoints.slice(0, max - 1).join('')}…` : codePoints.slice(0, max).join('');
}

/** Trims, and for multi-line text turns \r\n (and lone \r) into \n. */
export function normalizeText(value: string, multiline = false): string {
  const unified = multiline ? value.replace(/\r\n?/g, '\n') : value;
  return unified.trim();
}

/** A required text field: trimmed, at least one character. */
export function requiredText(max: number, options: { multiline?: boolean } = {}) {
  return z
    .string({ error: 'Fill in this field.' })
    .overwrite((value) => normalizeText(value, options.multiline))
    .check((ctx) => {
      const problem = findTextProblem(ctx.value, { min: 1, max, ...options });
      if (problem) ctx.issues.push({ code: 'custom', message: problem, input: ctx.value });
    });
}

/**
 * An optional text field that can be cleared: null and "" (after trimming) both become null,
 * so the database never stores empty strings.
 */
export function nullableText(max: number, options: { multiline?: boolean } = {}) {
  return z
    .string({ error: 'Enter text, or leave the field empty.' })
    .nullable()
    .transform((value, ctx) => {
      if (value === null) return null;
      const normalized = normalizeText(value, options.multiline);
      if (normalized === '') return null;
      const problem = findTextProblem(normalized, { max, ...options });
      if (problem) {
        ctx.issues.push({ code: 'custom', message: problem, input: value });
        return z.NEVER;
      }
      return normalized;
    });
}
