import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for passport photos at rest, under PASSPORT_FILES_KEY (32 bytes, base64). The key
 * lives only in Server/.env and the team's password manager: a lost key means lost photos. The
 * context (the intake's id) is authenticated with the photo, so a file copied onto another intake
 * doesn't open.
 *
 * Format: "PBX1" (4 bytes), IV (12), tag (16), ciphertext.
 */
const MAGIC = Buffer.from("PBX1");
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The key from its base64 form; throws unless it is exactly 32 bytes. */
export function fileKeyFromBase64(base64: string): Buffer {
  const key = Buffer.from(base64.trim(), "base64");
  if (key.length !== 32) throw new Error("PASSPORT_FILES_KEY must be 32 bytes, base64");
  return key;
}

export function sealFile(plain: Buffer, key: Buffer, context: string): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

/** Throws when the file was changed, or sealed under another key or context. */
export function openFile(sealed: Buffer, key: Buffer, context: string): Buffer {
  const head = MAGIC.length + IV_BYTES + TAG_BYTES;
  if (sealed.length < head || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Not a sealed passport file");
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(MAGIC.length, MAGIC.length + IV_BYTES));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(sealed.subarray(MAGIC.length + IV_BYTES, head));
  return Buffer.concat([decipher.update(sealed.subarray(head)), decipher.final()]);
}
