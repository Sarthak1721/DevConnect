/** The length of a PNG's signature, which its first chunk follows. */
const PNG_SIGNATURE_BYTES = 8;

/**
 * Whether a PNG is animated (APNG): it then has an "acTL" chunk before its first "IDAT". sharp
 * reads only the still picture inside and doesn't say so, and the person would lose their animation
 * without a word.
 *
 * A PNG is its signature followed by chunks: length (4 bytes), type (4), data, checksum (4).
 */
export function isAnimatedPng(file: Buffer): boolean {
  let offset = PNG_SIGNATURE_BYTES;
  while (offset + 8 <= file.length) {
    const type = file.toString('latin1', offset + 4, offset + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT') return false;
    offset += 12 + file.readUInt32BE(offset);
  }
  return false;
}
