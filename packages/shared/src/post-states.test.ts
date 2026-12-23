import { describe, expect, it } from 'vitest';
import { POST_STATES_MAX_IDS, postStatesQuerySchema } from './post-states';

function id(n: number): string {
  return `01953f2a-7c1e-7b40-9a11-${n.toString(16).padStart(12, '0')}`;
}

describe('postStatesQuerySchema', () => {
  it('splits 1 to 50 comma-separated ids', () => {
    expect(postStatesQuerySchema.parse({ ids: id(1) })).toEqual({ ids: [id(1)] });
    const fifty = Array.from({ length: POST_STATES_MAX_IDS }, (_, n) => id(n));
    expect(postStatesQuerySchema.parse({ ids: fifty.join(',') }).ids).toHaveLength(50);
  });

  it.each([
    ['missing', {}],
    ['empty', { ids: '' }],
    ['51 ids', { ids: Array.from({ length: 51 }, (_, n) => id(n)).join(',') }],
    ['a malformed id', { ids: `${id(1)},nope` }],
    ['an upper-case id', { ids: id(1).toUpperCase() }],
    ['a trailing comma', { ids: `${id(1)},` }],
    ['a space', { ids: `${id(1)}, ${id(2)}` }],
    ['a duplicate', { ids: `${id(1)},${id(1)}` }],
    ['a repeated parameter', { ids: [id(1), id(2)] }],
  ])('refuses %s', (_label, query) => {
    expect(postStatesQuerySchema.safeParse(query).success).toBe(false);
  });
});
