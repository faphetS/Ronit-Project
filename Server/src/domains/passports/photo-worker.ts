import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import type { PassportReading } from "../../lib/passport-reader.js";
import { intakeDepsFromEnv, receivePassportPhoto, shownName, type IntakeDeps, type IntakeReply } from "./passport.intake.service.js";
import { verifyReading } from "./passport.verify.js";
import { REPLY_WINDOW_MS } from "./whatsapp-photos.js";
import { greenApiFromEnv } from "./greenapi-client.js";
import { createGreenApiPhotoSource, greenApiPhotoSettingsFromEnv } from "./greenapi-photos.js";
import type { PhotoType } from "./photo-file.js";

/**
 * Reads the passport photos that customers send on WhatsApp: downloads each one from its source and
 * files it through the passport intake. With a sender, it also answers in the customer's chat.
 * Phase 1 has no sender, so no reply is recorded and nothing is sent.
 * Specs: docs/superpowers/specs/2026-11-05-passport-whatsapp-design.md (sections 5 and 6) and
 * docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md.
 */

/** A failed download is tried again after 1, 5, 15 and 60 minutes. */
export const RETRY_MINUTES = [1, 5, 15, 60];
/** A photo being read is held this long, so a run that dies leaves it to a later one. */
const LEASE_MS = 10 * 60_000;
/** At most one request for a clearer photo per chat per hour. */
const CLEARER_PHOTO_GAP_MS = 3_600_000;

export interface ReplyTexts {
  /** {שם} becomes the name on the passport. */
  received: string;
  unreadable: string;
}

/** What the queue keeps about a photo, for its download. */
export interface StoredPhoto {
  /** GreenAPI's file link, or Zernio's media path. */
  mediaRef: string;
  chatId: string;
  messageId: string;
}

/** Where a stored photo's bytes come from. */
export interface PhotoSource {
  /** The photo's bytes, and the type they show. */
  downloadPhoto(photo: StoredPhoto): Promise<{ bytes: Buffer; mimeType: PhotoType }>;
  /** A failure a retry won't change: the photo is given up at once. */
  isPermanent(err: unknown): boolean;
}

/** Sends a reply in a customer's chat. */
export interface ReplySender {
  sendReply(chatId: string, text: string): Promise<{ messageId: string | null }>;
}

export interface PhotoWorkerDeps {
  intake: IntakeDeps;
  source: PhotoSource;
  /** Null while WhatsApp is read-only (phase 1): no reply is recorded, and none is sent. */
  sender: ReplySender | null;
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

/** An error's code for the log: the provider's code, or the error's name. */
function errorCode(err: unknown, fallback: string): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === "string") return code;
  return err instanceof Error ? err.name : fallback;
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
    const download = await deps.source.downloadPhoto({ mediaRef: photo.media_ref, chatId: photo.chat_id, messageId: photo.message_id });
    // A reading that fails is recorded on the intake and retried there; the photo is done either way.
    // A reply is recorded only when there's a sender to send it.
    const outcome = await receivePassportPhoto(
      { ...deps.intake, recordReplies: deps.sender !== null },
      {
        source: "whatsapp",
        externalId: photo.message_key,
        senderPhone: photo.sender_phone,
        senderName: photo.sender_name,
        receivedAt: photo.sent_at,
        image: download.bytes,
        mimeType: download.mimeType,
      },
    );
    // The link to the file isn't kept once the photo is filed.
    await db.query("UPDATE whatsapp_photos SET status = 'done', intake_id = $2, media_ref = '', last_error = NULL, updated_at = $3 WHERE id = $1", [
      photo.id,
      outcome.intakeId,
      now(),
    ]);
  } catch (err) {
    const delay = RETRY_MINUTES[photo.attempts - 1];
    const giveUp = deps.source.isPermanent(err) || delay === undefined;
    const lastError = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    const nextTry = giveUp ? now() : new Date(now().getTime() + (delay ?? 0) * 60_000);
    await db.query(
      "UPDATE whatsapp_photos SET status = $2, next_try_at = $3, last_error = $4, updated_at = $5, media_ref = $6 WHERE id = $1",
      [photo.id, giveUp ? "failed" : "pending", nextTry, lastError, now(), giveUp ? "" : photo.media_ref],
    );
    const code = errorCode(err, "unknown");
    if (giveUp) logger.warn({ photoId: photo.id, attempts: photo.attempts, code }, "WhatsApp photo given up");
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
 * Sends the replies that are due, when there's a sender; read-only, it sends nothing. Each reply is
 * claimed before it's sent, so it goes out at most once: one cut off mid-send isn't sent again, since
 * a missing thank-you is harmless and a doubled one is noise.
 */
export async function sendPendingReplies(deps: PhotoWorkerDeps, limit = 20): Promise<number> {
  const sender = deps.sender;
  if (!sender) return 0;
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
      const { messageId } = await sender.sendReply(row.chat_id, replyText(deps.texts, row, at));
      await db.query("UPDATE passport_intakes SET reply_sent_at = $2, reply_message_id = $3 WHERE id = $1", [row.id, now(), messageId]);
      sent += 1;
    } catch (err) {
      const failure = errorCode(err, "send-failed");
      await db.query("UPDATE passport_intakes SET reply_failure = $2 WHERE id = $1", [row.id, failure.slice(0, 100)]);
      logger.warn({ intakeId: row.id, code: failure }, "Passport reply not sent");
    }
  }
  return sent;
}

export interface PhotoWorker {
  /** Reads the photos that are due and sends any replies; a call during a run makes it run once more after it. */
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

/** The worker's dependencies from the environment, or null while the WhatsApp intake is off. Phase 1 reads through GreenAPI and sends nothing. */
export function photoWorkerDepsFromEnv(db: Db): PhotoWorkerDeps | null {
  if (!greenApiPhotoSettingsFromEnv()) return null;
  const client = greenApiFromEnv();
  if (!client) return null;
  return {
    intake: intakeDepsFromEnv(db),
    source: createGreenApiPhotoSource(client, { allowLocalHttp: sandboxLinks() }),
    // Read-only: no reply is recorded, and none is sent.
    sender: null,
    texts: { received: env.PASSPORT_MSG_RECEIVED, unreadable: env.PASSPORT_MSG_UNREADABLE },
  };
}

/** Only the sandbox's stand-in serves files over http, on this computer, and never in production. */
function sandboxLinks(): boolean {
  return env.NODE_ENV !== "production" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(env.GREENAPI_API_URL ?? "");
}
