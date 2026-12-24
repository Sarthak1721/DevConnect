/**
 * What an uploaded file really is, read from its first bytes. The Content-Type header is only what
 * the sender claims, so it decides nothing here: a JPEG labelled as PNG is a JPEG.
 */
export type ImageType = 'jpeg' | 'png' | 'webp';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function detectImageType(file: Buffer): ImageType | null {
  // JPEG: SOI marker (FF D8), then the start of the next marker (FF).
  if (file.length >= 3 && file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff) return 'jpeg';
  if (file.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  // WebP: a RIFF container ("RIFF", four bytes of length, "WEBP").
  if (file.toString('latin1', 0, 4) === 'RIFF' && file.toString('latin1', 8, 12) === 'WEBP') {
    return 'webp';
  }
  return null;
}

/**
 * Whether a PNG is animated (APNG): it then has an "acTL" chunk before its first "IDAT". sharp
 * reads only the still picture inside and doesn't say so, and the person would lose their animation
 * without a word.
 *
 * A PNG is its signature followed by chunks: length (4 bytes), type (4), data, checksum (4).
 */
export function isAnimatedPng(file: Buffer): boolean {
  let offset = PNG_SIGNATURE.length;
  while (offset + 8 <= file.length) {
    const type = file.toString('latin1', offset + 4, offset + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT') return false;
    offset += 12 + file.readUInt32BE(offset);
  }
  return false;
}
