import { describe, expect, it } from 'vitest';
import { initialsOf } from './initials';

describe('initialsOf', () => {
  it.each([
    ['Ada Lovelace', 'AL'],
    ['Ada King Lovelace', 'AL'],
    ['ada', 'A'],
    ['  Grace   Hopper ', 'GH'],
    ['émile zola', 'ÉZ'],
    ['e\u0301mile', 'E\u0301'],
    ['👩‍💻 Dev', '👩‍💻D'],
    ['山田 太郎', '山太'],
    ['Мария Кюри', 'МК'],
    ['محمد علي', 'مع'],
    ['', ''],
  ])('%j → %j', (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });
});
