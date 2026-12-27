/**
 * Light or dark (docs/adr/0038): what the person chose, else what the device says. Kept in localStorage, and
 * applied as data-theme on <html>, which app/tokens.css reads. START_SCRIPT (lib/start-script.ts) does the
 * same before the first paint.
 */
export type Theme = 'auto' | 'light' | 'dark';

export const THEME_KEY = 'theme';

const listeners = new Set<() => void>();
/** The choice in a browser that forbids storage: it lasts until the page is reloaded. */
let unsaved: Theme | null = null;

export function readTheme(): Theme {
  if (unsaved !== null) return unsaved;
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'auto';
  } catch {
    return 'auto';
  }
}

/** The server can't know the choice; the script in <head> has painted the right colours anyway. */
export const themeOnServer = (): Theme => 'auto';

export function applyTheme(): void {
  const theme = readTheme();
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function chooseTheme(theme: Theme): void {
  try {
    if (theme === 'auto') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
    unsaved = null;
  } catch {
    unsaved = theme;
  }
  changed();
}

function changed(): void {
  applyTheme();
  for (const listener of listeners) listener();
}

/** Another tab chose. The key is null when it emptied the whole storage. */
function onStorage(event: StorageEvent): void {
  if (event.key === THEME_KEY || event.key === null) changed();
}

/** For useSyncExternalStore. */
export function subscribeToTheme(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener('storage', onStorage);
    // Another tab may have chosen after the script in <head> read the storage and before anyone listened.
    applyTheme();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('storage', onStorage);
  };
}
