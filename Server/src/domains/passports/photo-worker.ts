import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import type { PassportReading } from "../../lib/passport-reader.js";
import { ZernioError } from "../greetings/zernio.client.js";
import { intakeDepsFromEnv, receivePassportPhoto, shownName, type IntakeDeps, type IntakeReply } from "./passport.intake.service.js";
import { verifyReading } from "./passport.verify.js";
import { REPLY_WINDOW_MS, photoIntakeFromEnv } from "./whatsapp-photos.js";
import { permanentDownloadFailure, zernioInboxFromEnv, type ZernioInbox } from "./zernio-inbox.js";

/**
 * Reads the passport photos that customers send on WhatsApp: downloads each one from Zernio, files
 * it through the passport intake, and answers in the customer's conversation.
 * Spec: docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md, sections 5 and 6.
 */

/** A failed download is tried again after 1, 5, 15 and 60 minutes; Meta keeps incoming media only for a while. */
export const RETRY_MINUTES = [1, 5, 15, 60];
/** A photo being read is held this long, so a run that dies leaves it to a later one. */
const LEASE_MS = 10 * 60_000;
/** At most one request for a clearer photo per conversation per hour. */
const CLEARER_PHOTO_GAP_MS = 3_600_000;

export interface ReplyTexts {
  /** {שם} becomes the name on the passport. */
  received: string;
  unreadable: string;
}

export interface PhotoWorkerDeps {
  intake: IntakeDeps;
  inbox: ZernioInbox;
  texts: ReplyTexts;
}

interface PhotoRow {
  id: string;
  message_key: string;
  chat_id: string;
  message_id: string;
  sender_phone: string | null;
  sender_name: string | null;
  media_ref: string;
  sent_at: Date;
  attempts: number;
}

/** Downloads and files the photos that are due, oldest first. Returns how many it took. */
export async function processDuePhotos(deps: PhotoWorkerDeps, limit = 10): Promise<number> {
  const { db, now } = deps.intake;
  let taken = 0;
  while (taken < limit) {
    const at = now();
    const { rows } = await db.query<PhotoRow>(
      `UPDATE whatsapp_photos SET attempts = attempts + 1, next_try_at = $2, last_error = NULL, updated_at = $1
       WHERE id = (
         SELECT id FROM whatsapp_photos WHERE status = 'pending' AND next_try_at <= $1
         ORDER BY next_try_at, created_at LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       RETURNING id, message_key, chat_id, message_id, sender_phone, sender_name, media_ref, sent_at, attempts`,
      [at, new Date(at.getTime() + LEASE_MS)],
    );
    const photo = rows[0];
    if (!photo) break;
    taken += 1;
    await processPhoto(deps, photo);
  }
  return taken;
}

async function processPhoto(deps: PhotoWorkerDeps, photo: PhotoRow): Promise<void> {
  const { db, now } = deps.intake;
  try {
    const download = await deps.inbox.downloadPhoto(photo.media_ref);
    // A reading that fails is recorded on the intake and retried there; the photo is done either way.
    const outcome = await receivePassportPhoto(deps.intake, {
      source: "whatsapp",
      externalId: photo.message_key,
      senderPhone: photo.sender_phone,
      senderName: photo.sender_name,
      receivedAt: photo.sent_at,
      image: download.bytes,
      mimeType: download.mimeType,
    });
    await db.query("UPDATE whatsapp_photos SET status = 'done', intake_id = $2, last_error = NULL, updated_at = $3 WHERE id = $1", [
      photo.id,
      outcome.intakeId,
      now(),
    ]);
  } catch (err) {
    const delay = RETRY_MINUTES[photo.attempts - 1];
    const giveUp = permanentDownloadFailure(err) || delay === undefined;
    const lastError = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    const nextTry = giveUp ? now() : new Date(now().getTime() + (delay ?? 0) * 60_000);
    await db.query("UPDATE whatsapp_photos SET status = $2, next_try_at = $3, last_error = $4, updated_at = $5 WHERE id = $1", [
      photo.id,
      giveUp ? "failed" : "pending",
      nextTry,
      lastError,
      now(),
    ]);
    const code =
      err instanceof ZernioError
        ? err.code
        : typeof (err as { code?: unknown })?.code === "string"
          ? (err as { code: string }).code
          : err instanceof Error
            ? err.name
            : "unknown";
    if (giveUp) logger.warn({ photoId: photo.id, attempts: photo.attempts, code }, "WhatsApp photo given up — no reply");
    else logger.warn({ photoId: photo.id, attempts: photo.attempts, code, retryInMinutes: delay }, "WhatsApp photo not filed yet — will retry");
  }
}

interface ReplyRow {
  id: string;
  reply: IntakeReply;
  extracted: { reading?: PassportReading } | null;
  chat_id: string;
  sent_at: Date;
}

/**
 * The reply's text. {שם} becomes the name on the passport: its Hebrew name, or its Latin name in
 * title case.
 */
export function replyText(texts: ReplyTexts, row: { reply: IntakeReply; extracted: { reading?: PassportReading } | null }, today: Date): string {
  if (row.reply === "unreadable") return texts.unreadable;
  const reading = row.extracted?.reading;
  const verification = reading ? verifyReading(reading, today, 0) : null;
  const name = verification?.kind === "verified" ? shownName(verification.passport) : null;
  return texts.received.replaceAll("{שם}", () => (name ? `${name.first} ${name.last}` : "")).replace(/ {2,}/g, " ");
}

async function skipReason(deps: PhotoWorkerDeps, row: ReplyRow, at: Date): Promise<string | null> {
  if (at.getTime() - row.sent_at.getTime() > REPLY_WINDOW_MS) return "window-closed";
  if (row.reply !== "unreadable") return null;
  const { rows } = await deps.intake.db.query(
    `SELECT 1 FROM passport_intakes i JOIN whatsapp_photos w ON w.intake_id = i.id
     WHERE w.chat_id = $1 AND i.id <> $2 AND i.reply = 'unreadable' AND i.reply_failure IS NULL AND i.reply_claimed_at > $3
     LIMIT 1`,
    [row.chat_id, row.id, new Date(at.getTime() - CLEARER_PHOTO_GAP_MS)],
  );
  return rows.length > 0 ? "asked-recently" : null;
}

/**
 * Sends the replies that are due. Each is claimed before it's sent, so it goes out at most once:
 * one cut off mid-send isn't sent again, since a missing thank-you is harmless and a doubled one is noise.
 */
export async function sendPendingReplies(deps: PhotoWorkerDeps, limit = 20): Promise<number> {
  const { db, now } = deps.intake;
  const { rows } = await db.query<ReplyRow>(
    `SELECT i.id, i.reply, i.extracted, w.chat_id, w.sent_at
     FROM passport_intakes i JOIN whatsapp_photos w ON w.intake_id = i.id
     WHERE i.reply IS NOT NULL AND i.reply_claimed_at IS NULL
     ORDER BY i.updated_at
     LIMIT $1`,
    [limit],
  );
  let sent = 0;
  for (const row of rows) {
    const at = now();
    const claimed = await db.query("UPDATE passport_intakes SET reply_claimed_at = $2 WHERE id = $1 AND reply_claimed_at IS NULL RETURNING id", [row.id, at]);
    if (claimed.rows.length === 0) continue;
    const skip = await skipReason(deps, row, at);
    if (skip) {
      await db.query("UPDATE passport_intakes SET reply_failure = $2 WHERE id = $1", [row.id, skip]);
      continue;
    }
    try {
      const { messageId } = await deps.inbox.sendReply(row.chat_id, replyText(deps.texts, row, at));
      await db.query("UPDATE passport_intakes SET reply_sent_at = $2, reply_message_id = $3 WHERE id = $1", [row.id, now(), messageId]);
      sent += 1;
    } catch (err) {
      const failure = err instanceof ZernioError ? err.code : "send-failed";
      await db.query("UPDATE passport_intakes SET reply_failure = $2 WHERE id = $1", [row.id, failure.slice(0, 100)]);
      logger.warn({ intakeId: row.id, code: failure }, "Passport reply not sent");
    }
  }
  return sent;
}

export interface PhotoWorker {
  /** Reads the photos that are due and sends the replies; a call during a run makes it run once more after it. */
  run(): Promise<void>;
}

export function createPhotoWorker(deps: PhotoWorkerDeps): PhotoWorker {
  let running: Promise<void> | null = null;
  let again = false;
  async function drain(): Promise<void> {
    do {
      again = false;
      await processDuePhotos(deps);
      await sendPendingReplies(deps);
    } while (again);
  }
  return {
    run() {
      if (running) {
        again = true;
        return running;
      }
      running = drain().finally(() => {
        running = null;
      });
      return running;
    },
  };
}

let registered: PhotoWorker | null = null;

/** The server's worker, set when the passport crons start, for kickPhotoWorker. */
export function registerPhotoWorker(worker: PhotoWorker | null): void {
  registered = worker;
}

/** Runs the worker now, when the WhatsApp intake is on, without waiting for it; a failure is logged. */
export function kickPhotoWorker(): void {
  registered?.run().catch((err: unknown) => logger.error({ err }, "Passport photo worker failed"));
}

/** The worker's dependencies from the environment, or null while the WhatsApp intake is off. */
export function photoWorkerDepsFromEnv(db: Db): PhotoWorkerDeps | null {
  if (!photoIntakeFromEnv()) return null;
  const inbox = zernioInboxFromEnv();
  if (!inbox) return null;
  return {
    intake: intakeDepsFromEnv(db),
    inbox,
    texts: { received: env.PASSPORT_MSG_RECEIVED, unreadable: env.PASSPORT_MSG_UNREADABLE },
  };
}
