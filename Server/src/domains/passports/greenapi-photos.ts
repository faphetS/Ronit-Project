import { env } from "../../config/env.js";
import type { Queryable } from "../../config/pg.js";
import { GreenApiError, type GreenApiClient } from "./greenapi-client.js";
import { passportFilesKeyFromEnv } from "./passport.intake.service.js";
import { MAX_PHOTO_BYTES, isPhotoType, photoTypeOf, type PhotoType } from "./photo-file.js";
import type { PhotoSource, StoredPhoto } from "./photo-worker.js";
import { PHOTOS_PER_CONVERSATION_PER_HOUR, REPLY_WINDOW_MS, testList } from "./whatsapp-photos.js";

/**
 * Passport photos from GreenAPI's queue: which notifications are kept, the row each kept one
 * becomes, and the photo's download, with one fresh link when the stored one has expired.
 * Spec: docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md ("How it works").
 */

export interface GreenApiPhotoSettings {
  /** In test mode, the only senders read (digits with the country code); null in live mode: everyone. */
  allowedNumbers: ReadonlySet<string> | null;
}

export interface GreenApiIntakeConfig {
  passportsEnabled: boolean;
  mode: "off" | "test" | "live";
  filesKey: Buffer | null;
  apiUrl: string | undefined;
  instanceId: string | undefined;
  apiToken: string | undefined;
  /** RONIT_WA_ALLOWED_NUMBERS as written: numbers separated by commas. */
  allowedNumbers: string;
}

/** On only with passports enabled, test or live, the files key, and GreenAPI's three settings. */
export function greenApiPhotoSettings(config: GreenApiIntakeConfig): GreenApiPhotoSettings | null {
  if (!config.passportsEnabled || config.mode === "off") return null;
  if (!config.filesKey || !config.apiUrl || !config.instanceId || !config.apiToken) return null;
  return { allowedNumbers: config.mode === "live" ? null : testList(config.allowedNumbers) };
}

/** The intake's settings from the environment, or null while it's off. */
export function greenApiPhotoSettingsFromEnv(): GreenApiPhotoSettings | null {
  return greenApiPhotoSettings({
    passportsEnabled: env.PASSPORTS_ENABLED,
    mode: env.PASSPORTS_WHATSAPP,
    filesKey: passportFilesKeyFromEnv(),
    apiUrl: env.GREENAPI_API_URL,
    instanceId: env.GREENAPI_INSTANCE_ID,
    apiToken: env.GREENAPI_API_TOKEN,
    allowedNumbers: env.RONIT_WA_ALLOWED_NUMBERS,
  });
}

/** Why a notification wasn't stored. The log counts these and never names anyone or shows content. */
export type PassReason = "not-incoming" | "not-private" | "not-a-photo" | "too-old" | "not-on-test-list" | "malformed";

/** A photo to store, from one notification. */
export interface GreenApiPhoto {
  /** greenapi:<idMessage> */
  messageKey: string;
  messageId: string;
  /** 9725…@c.us */
  chatId: string;
  /** The chat id's digits: the number with its country code. */
  senderPhone: string;
  senderName: string | null;
  /** GreenAPI's file link; empty when it gave none, and the download asks for one. */
  downloadUrl: string;
  mimeType: string | null;
  sentAt: Date;
}

/** The parts of an incoming message notification the intake reads. */
interface IncomingNotification {
  typeWebhook?: unknown;
  timestamp?: unknown;
  idMessage?: unknown;
  senderData?: { chatId?: unknown; senderName?: unknown } | null;
  messageData?: { typeMessage?: unknown; fileMessageData?: { downloadUrl?: unknown; mimeType?: unknown } | null } | null;
}

/** A private chat's id; its digits are the number with its country code. */
export const PRIVATE_CHAT = /^(\d{6,15})@c\.us$/;
/** A WhatsApp message id the intake accepts. */
export const MESSAGE_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** A photo to read: an image (of a photo type, or with no type given: its bytes decide), or a photo sent as a file. */
export function isPhotoMessage(typeMessage: unknown, mimeType: string | null): boolean {
  return (typeMessage === "imageMessage" && (mimeType === null || isPhotoType(mimeType))) || (typeMessage === "documentMessage" && isPhotoType(mimeType));
}

/**
 * Whether a notification is a photo to read: a customer's incoming message in a private chat, an
 * image or a photo sent as a file, sent within the last 24 hours, and from a number on the list in
 * test mode. Anything else is passed over, with the reason.
 */
export function photoFromNotification(body: unknown, settings: GreenApiPhotoSettings, now: Date): { photo: GreenApiPhoto } | { passed: PassReason } {
  const notification = (body ?? {}) as IncomingNotification;
  if (notification.typeWebhook !== "incomingMessageReceived") return { passed: "not-incoming" };
  const chatId = typeof notification.senderData?.chatId === "string" ? notification.senderData.chatId : "";
  const phone = PRIVATE_CHAT.exec(chatId)?.[1];
  // Groups (@g.us), statuses (status@broadcast) and anything else are left alone.
  if (!phone) return { passed: "not-private" };

  const type = notification.messageData?.typeMessage;
  const file = notification.messageData?.fileMessageData ?? null;
  const mimeType = typeof file?.mimeType === "string" ? file.mimeType.toLowerCase() : null;
  // An image of unknown type is checked on download; a photo sent as a file must say it's one.
  if (!isPhotoMessage(type, mimeType)) return { passed: "not-a-photo" };

  if (typeof notification.idMessage !== "string" || !MESSAGE_ID.test(notification.idMessage)) return { passed: "malformed" };
  if (typeof notification.timestamp !== "number" || !Number.isFinite(notification.timestamp)) return { passed: "malformed" };
  const sentAt = new Date(notification.timestamp * 1000);
  if (now.getTime() - sentAt.getTime() > REPLY_WINDOW_MS) return { passed: "too-old" };

  if (settings.allowedNumbers && !settings.allowedNumbers.has(phone)) return { passed: "not-on-test-list" };

  const senderName = typeof notification.senderData?.senderName === "string" ? notification.senderData.senderName.trim().slice(0, 100) : "";
  return {
    photo: {
      messageKey: `greenapi:${notification.idMessage}`,
      messageId: notification.idMessage,
      chatId,
      senderPhone: phone,
      senderName: senderName || null,
      downloadUrl: typeof file?.downloadUrl === "string" ? file.downloadUrl : "",
      mimeType,
      sentAt,
    },
  };
}

/** Stores a photo for the worker, unless its chat has sent 20 this hour. A photo stored already isn't stored again. */
export async function storeGreenApiPhoto(db: Queryable, photo: GreenApiPhoto, now: Date): Promise<"stored" | "duplicate" | "hourly-cap"> {
  const { rows } = await db.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM whatsapp_photos WHERE chat_id = $1 AND created_at > $2",
    [photo.chatId, new Date(now.getTime() - 3_600_000)],
  );
  if ((rows[0]?.count ?? 0) >= PHOTOS_PER_CONVERSATION_PER_HOUR) return "hourly-cap";
  const inserted = await db.query(
    `INSERT INTO whatsapp_photos (message_key, channel, chat_id, message_id, sender_phone, sender_name, media_ref, mime_type, sent_at, next_try_at, created_at, updated_at)
     VALUES ($1, 'greenapi', $2, $3, $4, $5, $6, $7, $8, $9, $9, $9)
     ON CONFLICT (message_key) DO NOTHING
     RETURNING id`,
    [photo.messageKey, photo.chatId, photo.messageId, photo.senderPhone, photo.senderName, photo.downloadUrl, photo.mimeType, photo.sentAt, now],
  );
  return inserted.rows.length > 0 ? "stored" : "duplicate";
}

/** Whether a file link may be fetched: https only. The sandbox's stand-in (http, on this computer) only when allowed. */
export function linkAllowed(url: string, allowLocalHttp: boolean): boolean {
  if (/^https:\/\/[^/]/i.test(url)) return true;
  return allowLocalHttp && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url);
}

/** Answers to a stored link after which a fresh link is worth asking for. */
const EXPIRED = [403, 404, 410];
/** File failures a retry won't change. */
const PERMANENT_FILE = [400, 403, 404, 410, 413, 415, 422];

export interface GreenApiSourceOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Only the sandbox: its stand-in serves files over http on this computer. */
  allowLocalHttp?: boolean;
}

/** GreenAPI as the worker's photo source. A file is fetched with no token, and its bytes decide its type. */
export function createGreenApiPhotoSource(client: Pick<GreenApiClient, "downloadFile">, options: GreenApiSourceOptions = {}): PhotoSource {
  const send: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));

  async function fetchPhoto(url: string): Promise<{ bytes: Buffer; mimeType: PhotoType }> {
    if (!linkAllowed(url, options.allowLocalHttp === true)) throw new GreenApiError(404, "NO_LINK", "No https link to the photo");
    let response: Response;
    try {
      response = await send(url, { method: "GET", signal: AbortSignal.timeout(options.timeoutMs ?? 20_000) });
    } catch {
      throw new GreenApiError(0, "FILE_NETWORK_ERROR", "The photo's link didn't answer");
    }
    if (!response.ok) throw new GreenApiError(response.status, `FILE_HTTP_${response.status}`, `The photo's link answered ${response.status}`);
    if (Number(response.headers.get("content-length") ?? "0") > MAX_PHOTO_BYTES) throw new GreenApiError(413, "TOO_LARGE", "The photo is over 10 MB");
    const bytes = await readCapped(response);
    if (bytes.length === 0) throw new GreenApiError(422, "EMPTY", "The photo is empty");
    // The bytes decide, not the label.
    const mimeType = photoTypeOf(bytes);
    if (!mimeType) throw new GreenApiError(415, "NOT_A_PHOTO", "Not a JPEG, PNG or WebP photo");
    return { bytes, mimeType };
  }

  return {
    async downloadPhoto(photo: StoredPhoto) {
      try {
        return await fetchPhoto(photo.mediaRef);
      } catch (err) {
        if (!(err instanceof GreenApiError) || !EXPIRED.includes(err.status)) throw err;
        // The stored link has expired, or there was none: GreenAPI hands out a fresh one, once.
        return fetchPhoto(await client.downloadFile(photo.chatId, photo.messageId));
      }
    },
    isPermanent(err) {
      if (!(err instanceof GreenApiError)) return false;
      // A refusal from GreenAPI itself: only 400 and 404 mean the message is gone.
      if (err.code.startsWith("HTTP_")) return err.status === 400 || err.status === 404;
      return PERMANENT_FILE.includes(err.status);
    },
  };
}

/** The body, stopping at 10 MB even when the size isn't announced. */
async function readCapped(response: Response): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PHOTO_BYTES) {
      await reader.cancel();
      throw new GreenApiError(413, "TOO_LARGE", "The photo is over 10 MB");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}
