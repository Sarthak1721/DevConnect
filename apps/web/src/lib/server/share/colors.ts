import type { Hue } from '@/lib/hues';

/**
 * The light theme's colours (app/tokens.css) for the share pictures, which know no CSS variables.
 * app/tokens.test.ts compares the two.
 */
export const INK = '#0b0b0c';
export const CANVAS = '#ffffff';
export const MUTED = '#54565d';
export const SURFACE = '#f3f3f5';

export const HUE_COLORS: Record<Hue, { hue: string; on: string }> = {
  blue: { hue: '#2060ff', on: CANVAS },
  coral: { hue: '#ff4b3a', on: INK },
  green: { hue: '#0fa35c', on: INK },
  violet: { hue: '#7446ff', on: CANVAS },
  amber: { hue: '#f5a100', on: INK },
  teal: { hue: '#0797a6', on: INK },
  pink: { hue: '#e23c96', on: INK },
};
