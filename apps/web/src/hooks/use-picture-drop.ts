'use client';

import { type ClipboardEvent, type DragEvent, useEffect, useState } from 'react';

const hasFiles = (data: DataTransfer | null) => data?.types.includes('Files') ?? false;

/**
 * Pictures by paste and by dropping a file on the editor. `choose` is missing where there are no pictures (comments)
 * or while they can't change.
 *
 * Every editor also guards the page around it: a file dropped beside it would open in the tab, and the
 * draft would be lost.
 */
export function usePictureDrop(choose: ((file: Blob) => void) | undefined) {
  const [hovering, setHovering] = useState(false);

  useEffect(() => {
    const refuse = (event: globalThis.DragEvent) => {
      if (event.defaultPrevented || !hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', refuse);
    window.addEventListener('drop', refuse);
    return () => {
      window.removeEventListener('dragover', refuse);
      window.removeEventListener('drop', refuse);
    };
  }, []);

  if (!choose) return { hovering: false, zone: {}, onPaste: undefined };

  const zone = {
    onDragOver(event: DragEvent) {
      if (!hasFiles(event.dataTransfer)) return; // dragged text goes into the field, as always
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setHovering(true);
    },
    onDragLeave(event: DragEvent) {
      const to = event.relatedTarget;
      if (!(to instanceof Node && event.currentTarget.contains(to))) setHovering(false);
    },
    onDrop(event: DragEvent) {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      setHovering(false);
      const [file] = event.dataTransfer.files;
      if (file) choose(file);
    },
  };

  /** Word and Excel put a picture of the text beside the text: then the text is meant. */
  function onPaste(event: ClipboardEvent) {
    if (event.clipboardData.types.includes('text/plain')) return;
    const picture = [...event.clipboardData.files].find(({ type }) => type.startsWith('image/'));
    if (!picture) return;
    event.preventDefault();
    choose?.(picture);
  }

  return { hovering, zone, onPaste };
}
