/**
 * What makes a file a photo the passport intake reads, whichever channel brought it: a JPEG, PNG
 * or WebP of at most 10 MB, told by its bytes, never by its label.
 */

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

/** WhatsApp's own limit for images is 5 MB; a photo sent as a file can be bigger. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export function isPhotoType(value: string | null | undefined): value is PhotoType {
  return typeof value === "string" && (PHOTO_TYPES as readonly string[]).includes(value);
}

/** The photo type a file's first bytes show, or null when it isn't a JPEG, PNG or WebP. */
export function photoTypeOf(bytes: Buffer): PhotoType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}
