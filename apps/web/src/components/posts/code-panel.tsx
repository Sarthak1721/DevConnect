'use client';

import type { RefObject } from 'react';
import { Icon } from '@/components/ui/icons';
import { Panel, PanelDivider, panelItemClass } from '@/components/ui/panel';
import { CODE_LANGUAGES, type CodeInsertion, insertBlock, insertInline } from '@/lib/insert-code';
import { toolClass, toolNameClass } from './tool';

/**
 * execCommand is deprecated, and still the only way to change a field's text so that Ctrl+Z takes back just this
 * change; React's onChange hears it too. After setRangeText, Ctrl+Z doubles the whole text, so that is only for
 * a browser that refuses the first.
 */
function carryOut(field: HTMLTextAreaElement, { from, to, insert, selection }: CodeInsertion) {
  field.focus();
  field.setSelectionRange(from, to);
  if (!document.execCommand('insertText', false, insert)) {
    field.setRangeText(insert);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  field.setSelectionRange(...selection);
}

/** "Code": puts the selected lines into a code block, or an empty block at the cursor. */
export function CodePanel({
  fieldRef,
  disabled,
}: {
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean;
}) {
  function run(
    close: () => void,
    change: (text: string, start: number, end: number) => CodeInsertion,
  ) {
    close(); // gives the focus to the button; carryOut takes it to the field
    const field = fieldRef.current;
    if (field) carryOut(field, change(field.value, field.selectionStart, field.selectionEnd));
  }

  return (
    <Panel
      button={
        <>
          <Icon name="code" size={18} />
          <span className={toolNameClass}>Code</span>
        </>
      }
      buttonClassName={toolClass}
      panelClassName="top-12 left-0 w-82.5 max-w-[100cqw]!"
      disabled={disabled}
    >
      {(close) => (
        <div role="group" aria-label="Insert code">
          <button type="button" onClick={() => run(close, insertInline)} className={panelItemClass}>
            <span>
              In the text, like{' '}
              <code className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[0.88em]">
                this
              </code>
            </span>
          </button>
          <PanelDivider />
          <div className="grid grid-cols-2">
            {CODE_LANGUAGES.map(({ name, tag }) => (
              <button
                key={name}
                type="button"
                onClick={() => run(close, (text, start, end) => insertBlock(text, start, end, tag))}
                className={panelItemClass}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}
