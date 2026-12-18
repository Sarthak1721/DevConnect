import { describe, expect, it } from 'vitest';
import { matchApiDetails } from './form-errors';

const isEntryField = (path: string): path is `experience.${number}.title` =>
  /^experience\.\d+\.title$/.test(path);

describe('matchApiDetails', () => {
  it('keeps the details whose path is a field of the form, in order', () => {
    const details = [
      { path: 'experience.2.title', message: 'Fill in this field.' },
      { path: 'socialLinks.github', message: 'Use a github.com address.' },
      { path: 'experience.0.title', message: 'Remove the invalid characters.' },
    ];

    expect(matchApiDetails(details, isEntryField)).toEqual([
      { path: 'experience.2.title', message: 'Fill in this field.' },
      { path: 'experience.0.title', message: 'Remove the invalid characters.' },
    ]);
  });

  it('ignores anything that is not a { path, message } detail', () => {
    const details = [null, 'text', { path: 3, message: 'x' }, { path: 'experience.0.title' }];

    expect(matchApiDetails(details, isEntryField)).toEqual([]);
    expect(matchApiDetails(undefined, isEntryField)).toEqual([]);
    expect(matchApiDetails({ path: 'experience.0.title', message: 'x' }, isEntryField)).toEqual([]);
  });
});
