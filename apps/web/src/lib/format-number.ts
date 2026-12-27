const FORMAT = new Intl.NumberFormat('en-US');

/** 1234 → "1,234". Always in English, like every other word here: the same text on the server and in the browser. */
export function formatNumber(value: number): string {
  return FORMAT.format(value);
}
