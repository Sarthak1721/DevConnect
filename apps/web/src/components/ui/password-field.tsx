'use client';

import { type ComponentProps, useState } from 'react';
import { actionClass } from './button';
import type { FieldTexts } from './field';
import { TextField } from './text-field';

/**
 * A password input with a "Show" toggle inside its frame. Long passwords (15+ characters) are easy to mistype
 * when hidden, and NIST SP 800-63B recommends offering this. Pasting is allowed (it's what
 * password managers do).
 */
export function PasswordField(props: Omit<ComponentProps<'input'>, 'type'> & FieldTexts) {
  const [visible, setVisible] = useState(false);

  return (
    <TextField
      {...props}
      type={visible ? 'text' : 'password'}
      // Keeps keyboards from "correcting" a visible password.
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      trailing={
        <button
          type="button"
          onClick={() => setVisible((shown) => !shown)}
          aria-pressed={visible}
          className={`${actionClass} mr-1 min-h-9.5 shrink-0`}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      }
    />
  );
}
