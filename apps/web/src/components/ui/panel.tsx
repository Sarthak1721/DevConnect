'use client';

import {
  type FocusEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { onPageChange } from './page-changes';

/**
 * A button and what it opens: appearance, the account, inserting code. No role="menu": inside are ordinary
 * links and buttons, reached with Tab. No Popover API: Safari 16.4 doesn't have it.
 *
 * It closes with Escape, with a click or the focus outside, after a choice (`close`), and when the page changes:
 * the header stays while pages come and go.
 */
export function Panel({
  label,
  button,
  buttonClassName,
  panelClassName = '',
  disabled = false,
  children,
}: {
  /** The button's name; without it, its content is the name. */
  label?: string;
  button: ReactNode;
  buttonClassName: string;
  /** Where the panel stands, and how wide it is. */
  panelClassName?: string;
  disabled?: boolean;
  /** `close` after a choice gives the focus back to the button. */
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const around = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const hide = useCallback(() => setOpen(false), []);

  function close() {
    hide();
    opener.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    // pointerdown, not the focus, notices a click outside: Safari doesn't give a clicked button the focus.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !around.current?.contains(event.target)) hide();
    };
    // On the document: after a click in Safari the focus isn't in here.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      hide();
      opener.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    const stopWatching = onPageChange(hide);
    return () => {
      stopWatching();
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, hide]);

  // Next.js keeps a page that was left and only hides it, which runs this: it comes back with the panel closed.
  useLayoutEffect(() => hide, [hide]);

  /**
   * Only when the focus went to something outside. null means "to nothing", and that is no reason to close: a
   * click on an entry looks like that in Safari, and the panel would be gone before the click arrives.
   */
  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget)) hide();
  }

  return (
    <div ref={around} onBlur={onBlur} className="relative">
      <button
        ref={opener}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => setOpen((before) => !before)}
        className={buttonClassName}
      >
        {button}
      </button>
      {open && (
        <div
          id={id}
          className={`absolute z-30 max-w-[calc(100vw-2rem)] rounded-[18px] border-2 border-ink bg-canvas p-2 ${panelClassName}`}
        >
          <Content close={close}>{children}</Content>
        </div>
      )}
    </div>
  );
}

function Content({
  close,
  children,
}: {
  close: () => void;
  children: (close: () => void) => ReactNode;
}) {
  return children(close);
}

/** One line of a panel, for a link, a button or a label. */
export const panelItemClass =
  'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3.5 text-left leading-tight font-medium hover:bg-surface disabled:cursor-default disabled:opacity-50';

export function PanelDivider() {
  return <hr className="mx-1.5 my-2 border-t-2 border-surface" />;
}
