import type { MouseEvent } from 'react';

/**
 * For the <form> of fields that are checked when they lose the focus (mode: 'onTouched'): pressing the
 * mouse on a button or link leaves the focus in the field.
 *
 * Otherwise the press takes the focus away, the field's error line appears and pushes the button down, and
 * the release lands next to it: the browser sees no click, and "Create account" does nothing.
 */
export function keepFieldFocus(event: MouseEvent<HTMLFormElement>): void {
  if (!(event.target instanceof Element) || !event.target.closest('button, a')) return;
  // The skills field closes its suggestions when it loses the focus, and shows no error then.
  if (document.activeElement?.getAttribute('role') === 'combobox') return;
  event.preventDefault();
}
