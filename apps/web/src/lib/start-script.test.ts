import { runInNewContext } from 'node:vm';
import { SESSION_HINT_COOKIE_NAME } from '@devconnect/shared';
import { describe, expect, it } from 'vitest';
import { START_SCRIPT } from './start-script';

/** What the script leaves on <html>. `theme` 'forbidden': a browser without storage. */
function run(theme: string | null, cookie = ''): Record<string, string> {
  const dataset: Record<string, string> = {};
  const getItem = (key: string) => {
    if (theme === 'forbidden') throw new Error('SecurityError');
    return key === 'theme' ? theme : null;
  };
  runInNewContext(START_SCRIPT, {
    document: { cookie, documentElement: { dataset } },
    localStorage: { getItem },
  });
  return { ...dataset };
}

describe('the script before the first paint', () => {
  it('has nothing that React would have to escape', () => {
    expect(START_SCRIPT).not.toMatch(/[<>&]/);
  });

  it.each([
    ['light', { theme: 'light' }],
    ['dark', { theme: 'dark' }],
    ['purple', {}],
    [null, {}],
    ['forbidden', {}],
  ])('stored theme %s: %j', (theme, expected) => {
    expect(run(theme)).toEqual(expected);
  });

  it('knows from the hint cookie that somebody is signed in', () => {
    const hint = `${SESSION_HINT_COOKIE_NAME}=1`;
    expect(run(null, hint)).toEqual({ session: 'in' });
    expect(run('forbidden', `a=b; ${hint}; c=d`)).toEqual({ session: 'in' });
    expect(run(null, `${SESSION_HINT_COOKIE_NAME}=10`)).toEqual({});
    expect(run(null, `x${hint}`)).toEqual({});
  });
});
