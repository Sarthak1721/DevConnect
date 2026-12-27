'use client';

import { useLayoutEffect, useSyncExternalStore } from 'react';
import {
  applyTheme,
  chooseTheme,
  readTheme,
  subscribeToTheme,
  type Theme,
  themeOnServer,
} from '@/lib/theme';
import { buttonClass } from './button';
import { Icon, type IconName } from './icons';
import { Panel, panelItemClass } from './panel';

const CHOICES: { theme: Theme; label: string; icon: IconName }[] = [
  { theme: 'auto', label: 'Automatic', icon: 'automatic' },
  { theme: 'light', label: 'Light', icon: 'light' },
  { theme: 'dark', label: 'Dark', icon: 'dark' },
];

/** Light or dark, or as the device says (lib/theme.ts). The icon shows the choice. */
export function Appearance() {
  const chosen = useSyncExternalStore(subscribeToTheme, readTheme, themeOnServer);

  // Only `next dev` needs this: React's Strict Mode mounts everything twice there and takes away what the script
  // in <head> has written on <html>.
  useLayoutEffect(applyTheme, []);

  return (
    <Panel
      label="Appearance"
      button={
        <Icon
          name={CHOICES.find((choice) => choice.theme === chosen)?.icon ?? 'automatic'}
          size={22}
        />
      }
      buttonClassName={`${buttonClass({ variant: 'quiet' })} w-11.5 px-0!`}
      panelClassName="top-13 right-0 w-52"
    >
      {(close) => (
        <fieldset>
          <legend className="sr-only">Appearance</legend>
          {CHOICES.map(({ theme, label, icon }) => (
            <label
              key={theme}
              className={`${panelItemClass} has-checked:bg-surface has-focus-visible:outline-3 has-focus-visible:outline-focus`}
              onClick={(event) => {
                // The mouse has chosen: done. The arrow keys also "click" (with detail 0) at every step, and
                // there the panel stays open.
                if (event.detail === 0) return;
                event.preventDefault();
                chooseTheme(theme);
                close();
              }}
            >
              <input
                type="radio"
                name="theme"
                value={theme}
                checked={chosen === theme}
                onChange={() => chooseTheme(theme)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') close();
                }}
                className="sr-only"
              />
              <Icon name={icon} />
              {label}
              {chosen === theme && <Icon name="check" className="ml-auto" />}
            </label>
          ))}
        </fieldset>
      )}
    </Panel>
  );
}
