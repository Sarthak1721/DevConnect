import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type StorageListener = (event: { key: string | null }) => void;

let stored: Map<string, string>;
let dataset: Record<string, string>;
let otherTab: StorageListener | undefined;

/** A fresh module each time: it remembers a choice that couldn't be stored. */
const load = () => import('./theme');

beforeEach(() => {
  vi.resetModules();
  stored = new Map();
  dataset = {};
  otherTab = undefined;
  vi.stubGlobal('document', { documentElement: { dataset } });
  vi.stubGlobal('window', {
    addEventListener: (_type: string, listener: StorageListener) => (otherTab = listener),
    removeEventListener: () => (otherTab = undefined),
  });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('the theme', () => {
  it('is stored, applied and forgotten again', async () => {
    const theme = await load();
    expect(theme.readTheme()).toBe('auto');

    theme.chooseTheme('dark');
    expect(theme.readTheme()).toBe('dark');
    expect(stored.get(theme.THEME_KEY)).toBe('dark');
    expect(dataset).toEqual({ theme: 'dark' });

    theme.chooseTheme('auto');
    expect(theme.readTheme()).toBe('auto');
    expect(stored.size).toBe(0);
    expect(dataset).toEqual({});
  });

  it('ignores a stored value it does not know', async () => {
    const theme = await load();
    stored.set(theme.THEME_KEY, 'purple');
    theme.applyTheme();
    expect(theme.readTheme()).toBe('auto');
    expect(dataset).toEqual({});
  });

  it('follows another tab, as long as somebody listens', async () => {
    const theme = await load();
    const listener = vi.fn();
    const stop = theme.subscribeToTheme(listener);

    stored.set(theme.THEME_KEY, 'light');
    otherTab?.({ key: 'something else' });
    expect(listener).not.toHaveBeenCalled();
    otherTab?.({ key: theme.THEME_KEY });
    expect(listener).toHaveBeenCalledOnce();
    expect(dataset).toEqual({ theme: 'light' });

    stop();
    expect(otherTab).toBeUndefined();
  });

  it('notices a choice made before anybody listened', async () => {
    const theme = await load();
    theme.applyTheme(); // what the script in <head> did
    stored.set(theme.THEME_KEY, 'dark'); // another tab: its message reaches nobody here
    theme.subscribeToTheme(() => undefined);
    expect(dataset).toEqual({ theme: 'dark' });
  });

  it('still works for this page when storage is forbidden', async () => {
    const forbidden = () => {
      throw new Error('SecurityError');
    };
    vi.stubGlobal('localStorage', {
      getItem: forbidden,
      setItem: forbidden,
      removeItem: forbidden,
    });
    const theme = await load();
    expect(theme.readTheme()).toBe('auto');
    theme.chooseTheme('dark');
    expect(theme.readTheme()).toBe('dark');
    expect(dataset).toEqual({ theme: 'dark' });
  });
});
