/** <div id="content"> in app/layout.tsx: the page, without the header and the footer. */
const CONTENT_ID = 'content';

/**
 * Gives the page the focus, for as long as it stays there. Returns whether it did.
 *
 * Only for this moment: with a permanent tabIndex, every click on the page would give it the focus. Safari
 * doesn't focus a clicked button, but the nearest parent that can have it. An open panel (ui/panel.tsx) would
 * then close before the click on its entry arrives.
 */
export function focusContent(options?: FocusOptions): boolean {
  const content = document.getElementById(CONTENT_ID);
  if (!content) return false;
  content.tabIndex = -1;
  content.addEventListener('blur', () => content.removeAttribute('tabindex'), { once: true });
  content.focus(options);
  return true;
}

/**
 * After a change of page: the next Tab goes into the new page, if nothing has the focus. Browsers remember where
 * the focus was, also when that is gone: the form of /login, for example, or a button of the page before. Firefox
 * goes on from there, which is behind the new page, and so Tab reached the footer and never the page.
 */
export function startTabbingInContent(): void {
  const focused = document.activeElement;
  // A page that was left is only hidden: what had the focus in it may still be the active element.
  const lost =
    focused === null || focused === document.body || focused.getClientRects().length === 0;
  if (lost && focusContent({ preventScroll: true })) document.getElementById(CONTENT_ID)?.blur();
}
