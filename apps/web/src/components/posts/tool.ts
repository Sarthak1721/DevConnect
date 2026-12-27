import { buttonClass } from '@/components/ui/button';

/**
 * The buttons under a text field: Code, Picture, Preview. Their names are only shown when the field (the nearest
 * @container, post-text-field.tsx) is at least 500 px wide; screen readers always hear them.
 */
export const toolClass = `${buttonClass({ size: 'small' })} size-11 px-0! aria-pressed:bg-ink! aria-pressed:text-canvas @min-[500px]:h-auto @min-[500px]:w-auto @min-[500px]:px-4!`;

export const toolNameClass = 'sr-only @min-[500px]:not-sr-only';
