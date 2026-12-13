import express, { type NextFunction, type Request, type Response } from "express";
import { AppError } from "../../lib/errors.js";
import { MEDIA_MAX_BYTES, MEDIA_TYPES } from "../greetings/message-media.js";
import { fileError } from "./messages.service.js";

/**
 * A custom message's file arrives as the request's raw body: its type in Content-Type, its name
 * URI-encoded in X-File-Name (headers carry ASCII only). Pictures, videos and PDFs only, up to 16 MB
 * here; each type's own limit and the first-byte check run when it's stored.
 */
const parseRaw = express.raw({ type: Object.keys(MEDIA_TYPES), limit: MEDIA_MAX_BYTES });

export function rawFile(req: Request, res: Response, next: NextFunction): void {
  parseRaw(req, res, (err?: unknown) => {
    if (!err) return next();
    const status = (err as { status?: unknown }).status;
    next(status === 413 ? fileError("too-large") : new AppError(400, "The file didn't arrive whole; try again", "BAD_UPLOAD"));
  });
}

export interface UploadedFile {
  bytes: Buffer;
  /** Content-Type without its parameters, in lower case. */
  type: string;
  fileName: string | undefined;
}

export function uploadedFile(req: Request): UploadedFile {
  let fileName: string | undefined;
  const header = req.get("X-File-Name");
  if (header) {
    try {
      fileName = decodeURIComponent(header);
    } catch {
      fileName = undefined;
    }
  }
  return {
    // A type the parser doesn't take leaves no body: the type check then refuses it.
    bytes: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
    type: (req.get("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase(),
    fileName,
  };
}
