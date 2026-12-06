import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Queryable } from "../../config/pg.js";
import { toMsisdn } from "../whatsapp/whatsapp.gateway.js";
import { passportFilesKeyFromEnv } from "./passport.intake.service.js";
import { MEDIA_PATH, isPhotoType } from "./zernio-inbox.js";

/** WhatsApp lets a business answer freely for 24 hours after the customer wrote; older photos are never read. */
export const REPLY_WINDOW_MS = 24 * 3_600_000;
/** Caps what a flood of photos from one conversation can cost. */
export const PHOTOS_PER_CONVERSATION_PER_HOUR = 20;

/** RONIT_WA_ALLOWED_NUMBERS as numbers with the country code. "all", which opens the Uman flows to everyone, opens nothing here. */
export function testList(value: string): Set<string> {
  return new Set(
    value
      .split(",")
      .map((number) => toMsisdn(number.trim()))
      .filter((number) => number.length > 0),
  );
}

export interface PhotoIntakeSettings {
  /** Ronit's WhatsApp account in Zernio; other accounts' events are ignored. */
  accountId: string;
  /** In test mode, the only senders read and answered (digits with the country code); null in live mode: everyone. */
  allowedNumbers: ReadonlySet<string> | null;
}

/** The parts of Zernio's message.received event the intake reads (docs.zernio.com/webhooks/inbox#messagereceived). */
export interface IncomingMessageEvent {
  account?: { accountId?: string };
  message?: {
    conversationId?: string;
    platform?: string;
    platformMessageId?: string;
    direction?: string;
    sentAt?: string;
    sender?: { name?: string | null; phoneNumber?: string | null } | null;
    attachments?: Array<{ type?: string; mimeType?: string | null; url?: string }> | null;
  };
}

export interface PhotoIntakeConfig {
  passportsEnabled: boolean;
  mode: "off" | "test" | "live";
  filesKey: Buffer | null;
  zernioApiKey: string | undefined;
  accountId: string | undefined;
  /** RONIT_WA_ALLOWED_NUMBERS as written: numbers separated by commas. */
  allowedNumbers: string;
}

/** On only with passports enabled, test or live, the files key, and Zernio's key and account. Test mode reads only the numbers listed; "all", which opens the Uman flows to everyone, opens nothing here. */
export function photoIntakeSettings(config: PhotoIntakeConfig): PhotoIntakeSettings | null {
  if (!config.passportsEnabled || config.mode === "off") return null;
  if (!config.zernioApiKey || !config.accountId || !config.filesKey) return null;
  const allowedNumbers = config.mode === "live" ? null : testList(config.allowedNumbers);
  return { accountId: config.accountId, allowedNumbers };
}

/** The intake's settings from the environment, or null while it's off. */
export function photoIntakeFromEnv(): PhotoIntakeSettings | null {
  return photoIntakeSettings({
    passportsEnabled: env.PASSPORTS_ENABLED,
    mode: env.PASSPORTS_WHATSAPP,
    filesKey: passportFilesKeyFromEnv(),
    zernioApiKey: env.ZERNIO_API_KEY,
    accountId: env.ZERNIO_WHATSAPP_ACCOUNT_ID,
    allowedNumbers: env.RONIT_WA_ALLOWED_NUMBERS,
  });
}

function isPhoto(attachment: { type?: string; mimeType?: string | null; url?: string }): boolean {
  if (typeof attachment.url !== "string" || !MEDIA_PATH.test(attachment.url)) return false;
  const mimeType = attachment.mimeType?.toLowerCase() ?? null;
  // Zernio gives the type only "when it knows it": an image of unknown type is checked on download.
  if (attachment.type === "image") return mimeType === null || isPhotoType(mimeType);
  // People send photos as files to keep them sharp; a PDF or anything else is left alone.
  if (attachment.type === "file") return isPhotoType(mimeType);
  return false;
}

/**
 * Stores the photos of one message.received event that are to be read: Ronit's account, WhatsApp,
 * incoming, sent within the last 24 hours, from a number on the list in test mode, and at most 20 per
 * conversation per hour. Each image is a photo of its own. Returns how many new photos it stored; an
 * event delivered again stores none.
 */
export async function storeIncomingPhotos(
  db: Queryable,
  event: IncomingMessageEvent,
  settings: PhotoIntakeSettings | null,
  now: Date,
): Promise<number> {
  const message = event.message;
  if (!settings || !message) return 0;
  const attachments = message.attachments ?? [];
  // Only a message with attachments is worth a line in the log; the reason never names anyone.
  const skip = (reason: string): 0 => {
    if (attachments.length > 0) {
      logger.info({ reason, attachments: attachments.map((attachment) => attachment.type ?? "unknown") }, "WhatsApp photo not read");
    }
    return 0;
  };
  if (event.account?.accountId !== settings.accountId) return skip("other-account");
  if (message.platform !== "whatsapp" || message.direction !== "incoming") return skip("not-incoming-whatsapp");
  const { conversationId, platformMessageId } = message;
  if (!conversationId || !platformMessageId) return skip("not-incoming-whatsapp");

  const sentAt = new Date(message.sentAt ?? "");
  if (Number.isNaN(sentAt.getTime()) || now.getTime() - sentAt.getTime() > REPLY_WINDOW_MS) return skip("too-old");

  const phone = message.sender?.phoneNumber ? toMsisdn(message.sender.phoneNumber) : null;
  if (settings.allowedNumbers && (phone === null || !settings.allowedNumbers.has(phone))) return skip("not-on-test-list");

  const photos = attachments.map((attachment, index) => ({ attachment, index })).filter(({ attachment }) => isPhoto(attachment));
  if (photos.length === 0) return skip("no-photo-attachment");

  const { rows } = await db.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM whatsapp_photos WHERE chat_id = $1 AND created_at > $2",
    [conversationId, new Date(now.getTime() - 3_600_000)],
  );
  const room = Math.max(PHOTOS_PER_CONVERSATION_PER_HOUR - (rows[0]?.count ?? 0), 0);
  if (room < photos.length) logger.warn({ conversationId, photos: photos.length, room }, "WhatsApp photos over the hourly cap — the rest are ignored");
  if (room === 0) return skip("hourly-cap");

  let stored = 0;
  for (const { attachment, index } of photos.slice(0, room)) {
    const inserted = await db.query(
      `INSERT INTO whatsapp_photos (message_key, channel, chat_id, message_id, sender_phone, sender_name, media_ref, mime_type, sent_at, next_try_at, created_at, updated_at)
       VALUES ($1, 'zernio', $2, $3, $4, $5, $6, $7, $8, $9, $9, $9)
       ON CONFLICT (message_key) DO NOTHING
       RETURNING id`,
      [
        `${platformMessageId}#${index}`,
        conversationId,
        platformMessageId,
        phone,
        message.sender?.name?.trim() || null,
        attachment.url,
        attachment.mimeType ?? null,
        sentAt,
        now,
      ],
    );
    stored += inserted.rows.length;
  }
  return stored;
}
