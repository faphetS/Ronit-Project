import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import express, { type Request, type Response, type Router } from "express";
import rateLimit from "express-rate-limit";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db, Queryable } from "../../config/pg.js";
import { crmDatabase } from "../../db/startup.js";

/**
 * A custom message's one file: a picture, a video or a PDF. Stored on the server's disk under its
 * id, and served to anyone with its link, which WhatsApp fetches for the review and for each send.
 * These are files made to be sent to hundreds of people, so an unguessable link is enough.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 3.
 */

export type MediaKind = "image" | "video" | "document";
export type MediaType = "image/jpeg" | "image/png" | "video/mp4" | "application/pdf";

const MB = 1024 * 1024;

export const MEDIA_TYPES: Record<MediaType, { kind: MediaKind; maxBytes: number }> = {
  "image/jpeg": { kind: "image", maxBytes: 5 * MB },
  "image/png": { kind: "image", maxBytes: 5 * MB },
  "video/mp4": { kind: "video", maxBytes: 16 * MB },
  "application/pdf": { kind: "document", maxBytes: 16 * MB },
};

/** The largest file of any type: the upload's body limit. */
export const MEDIA_MAX_BYTES = 16 * MB;

export function isMediaType(value: unknown): value is MediaType {
  return typeof value === "string" && Object.hasOwn(MEDIA_TYPES, value);
}

export type FileProblem = "unsupported-type" | "empty" | "too-large" | "not-what-it-says";

export class MediaError extends Error {
  constructor(readonly problem: FileProblem) {
    super(problem);
    this.name = "MediaError";
  }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Whether the first bytes are the type's own: a file's name or stated type proves nothing. */
function looksLike(bytes: Buffer, type: MediaType): boolean {
  switch (type) {
    case "image/jpeg":
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/png":
      return bytes.subarray(0, 8).equals(PNG_SIGNATURE);
    case "video/mp4":
      return bytes.subarray(4, 8).toString("latin1") === "ftyp";
    case "application/pdf":
      return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  }
}

export function fileProblem(bytes: Buffer, type: string): FileProblem | null {
  if (!isMediaType(type)) return "unsupported-type";
  if (bytes.length === 0) return "empty";
  if (bytes.length > MEDIA_TYPES[type].maxBytes) return "too-large";
  return looksLike(bytes, type) ? null : "not-what-it-says";
}

const DEFAULT_NAMES: Record<MediaType, string> = {
  "image/jpeg": "picture.jpg",
  "image/png": "picture.png",
  "video/mp4": "video.mp4",
  "application/pdf": "file.pdf",
};

/** The name a PDF shows: no folders or control characters, at most 120 characters. */
export function safeFileName(name: string | undefined, type: MediaType): string {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120);
  return clean || DEFAULT_NAMES[type];
}

/** 32 random bytes as base64url: a link nobody can guess. */
export function newMediaToken(): string {
  return randomBytes(32).toString("base64url");
}

export interface MediaRow {
  id: string;
  token: string;
  kind: MediaKind;
  mime_type: MediaType;
  file_name: string;
  size_bytes: number;
}

export const MEDIA_COLUMNS = "id, token, kind, mime_type, file_name, size_bytes";

/** Checks a file and stores it. A file that fails a check throws a MediaError, and nothing is stored. */
export async function storeMedia(
  db: Queryable,
  dir: string,
  input: { bytes: Buffer; type: string; fileName?: string; createdBy: string | null; now: Date },
): Promise<MediaRow> {
  if (!isMediaType(input.type)) throw new MediaError("unsupported-type");
  const problem = fileProblem(input.bytes, input.type);
  if (problem) throw new MediaError(problem);
  const { rows } = await db.query<MediaRow>(
    `INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${MEDIA_COLUMNS}`,
    [newMediaToken(), MEDIA_TYPES[input.type].kind, input.type, safeFileName(input.fileName, input.type), input.bytes.length, input.createdBy, input.now],
  );
  const media = rows[0]!;
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, media.id), input.bytes, { flag: "wx" });
  } catch (err) {
    try {
      await db.query("DELETE FROM message_media WHERE id = $1", [media.id]);
    } catch {
      // The write's own error is the one worth reporting.
    }
    throw err;
  }
  return media;
}

/**
 * Deletes a file nothing uses: no message went out with it, and no campaign or template holds it.
 * A sent message keeps its file, so its page can still show it.
 */
export async function removeMediaIfUnused(db: Queryable, dir: string, mediaId: string | null): Promise<boolean> {
  if (!mediaId) return false;
  const { rows } = await db.query<{ id: string }>(
    `DELETE FROM message_media m WHERE m.id = $1
       AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.media_id = m.id)
       AND NOT EXISTS (SELECT 1 FROM messages x WHERE x.media_id = m.id)
       AND NOT EXISTS (SELECT 1 FROM whatsapp_templates t WHERE t.header_media_id = m.id)
     RETURNING m.id`,
    [mediaId],
  );
  if (rows.length === 0) return false;
  await rm(path.join(dir, rows[0]!.id), { force: true });
  return true;
}

/** The public link WhatsApp fetches a file from; null without MEDIA_PUBLIC_URL. */
export function mediaLink(baseUrl: string | undefined, token: string): string | null {
  return baseUrl ? `${baseUrl.replace(/\/+$/, "")}/${token}` : null;
}

/** RFC 5987, for a file name in Content-Disposition. */
function encodeFileName(name: string): string {
  return encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function notFound(res: Response): void {
  res.status(404).json({ status: "error", code: "NOT_FOUND", message: "Not found" });
}

/** Sends a stored file with its own type and length, and a PDF's name. Range requests work, for videos. */
export function sendMediaFile(res: Response, dir: string, media: MediaRow, cacheControl: string): void {
  // The headers go through sendFile, so they apply only once the file is open: a missing file's 404 carries none of them.
  const headers: Record<string, string> = {
    "Content-Type": media.mime_type,
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
  };
  if (media.kind === "document") headers["Content-Disposition"] = `inline; filename*=UTF-8''${encodeFileName(media.file_name)}`;
  res.sendFile(media.id, { root: dir, cacheControl: false, headers }, (err) => {
    if (!err || res.headersSent) return;
    if ((err as NodeJS.ErrnoException).code !== "ECONNABORTED") {
      logger.warn({ mediaId: media.id, code: (err as NodeJS.ErrnoException).code }, "Message file could not be sent");
    }
    notFound(res);
  });
}

/** A token as made: 43 base64url characters. Anything else is never looked up. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface MediaRouteDeps {
  db: () => Promise<Db | null>;
  dir: () => string;
}

/** WhatsApp fetches a file about once per send; this is far above that. */
export const MEDIA_REQUESTS_PER_MINUTE = 600;

/** GET /api/media/:token: a custom message's file, for anyone with its link. There is no listing. */
export function createMediaRouter(
  deps: MediaRouteDeps = { db: crmDatabase, dir: () => env.MESSAGE_MEDIA_DIR },
  requestsPerMinute = MEDIA_REQUESTS_PER_MINUTE,
): Router {
  const router = express.Router();
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: requestsPerMinute,
      standardHeaders: true,
      legacyHeaders: false,
      message: { status: "error", code: "RATE_LIMITED", message: "Too many requests" },
    }),
  );
  router.get("/:token", async (req: Request, res: Response) => {
    const token = String(req.params.token);
    const db = TOKEN_PATTERN.test(token) ? await deps.db() : null;
    if (!db) return notFound(res);
    const { rows } = await db.query<MediaRow>(`SELECT ${MEDIA_COLUMNS} FROM message_media WHERE token = $1`, [token]);
    if (!rows[0]) return notFound(res);
    sendMediaFile(res, deps.dir(), rows[0], "public, max-age=86400");
  });
  return router;
}

export default createMediaRouter();
