import { env } from "../../config/env.js";
import { ZernioError, type ZernioConfig } from "../greetings/zernio.client.js";
import type { PhotoSource } from "./photo-worker.js";

/**
 * Zernio's inbox, for passport photos: a photo a customer sent, and the reply in their
 * conversation. Docs: https://docs.zernio.com/webhooks/inbox#messagereceived (the attachment's
 * url is an authenticated GET /v1/whatsapp/media/<id>) and /messages/send-inbox-message.
 */

/** Where Zernio hands out a WhatsApp message's media. Nothing else in an event is ever fetched. */
export const MEDIA_PATH = /^\/v1\/whatsapp\/media\/(?!\.{1,2}$)[A-Za-z0-9._:=-]{1,200}$/;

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

export interface ZernioInbox {
  /** A photo's bytes and type; only a path of the form /v1/whatsapp/media/<id> is fetched. */
  downloadPhoto(mediaPath: string): Promise<{ bytes: Buffer; mimeType: PhotoType }>;
  /** A free-form reply in a conversation the customer has just written in (WhatsApp's 24-hour window). */
  sendReply(conversationId: string, text: string): Promise<{ messageId: string | null }>;
}

export function createZernioInbox(config: ZernioConfig): ZernioInbox {
  // https://zernio.com/api/v1, and the media path's root, https://zernio.com/api
  const api = config.baseUrl.replace(/\/+$/, "");
  const root = api.replace(/\/v1$/, "");
  const send: typeof fetch = config.fetch ?? ((input, init) => fetch(input, init));

  async function request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await send(url, { ...init, signal: AbortSignal.timeout(config.timeoutMs ?? 20_000) });
    } catch (err) {
      throw new ZernioError(0, "NETWORK_ERROR", err instanceof Error ? err.message : String(err));
    }
  }

  return {
    async downloadPhoto(mediaPath) {
      if (!MEDIA_PATH.test(mediaPath)) throw new ZernioError(400, "BAD_MEDIA_PATH", "Not a WhatsApp media path");
      const response = await request(`${root}${mediaPath}`, { method: "GET", headers: { Authorization: `Bearer ${config.apiKey}` } });
      if (!response.ok) throw new ZernioError(response.status, `HTTP_${response.status}`, response.statusText || "Download failed");
      if (Number(response.headers.get("content-length") ?? "0") > MAX_PHOTO_BYTES) {
        throw new ZernioError(413, "TOO_LARGE", "The photo is over 10 MB");
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > MAX_PHOTO_BYTES) throw new ZernioError(413, "TOO_LARGE", "The photo is over 10 MB");
      if (bytes.length === 0) throw new ZernioError(422, "EMPTY", "The photo is empty");
      // The bytes decide, not the label: Zernio may serve a photo as application/octet-stream.
      const mimeType = photoTypeOf(bytes);
      if (!mimeType) throw new ZernioError(415, "NOT_A_PHOTO", "Not a JPEG, PNG or WebP photo");
      return { bytes, mimeType };
    },

    async sendReply(conversationId, text) {
      const response = await request(`${api}/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiKey}`, Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: config.accountId, message: text }),
      });
      const data: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const error = (data ?? {}) as { error?: string; code?: string };
        throw new ZernioError(response.status, error.code ?? `HTTP_${response.status}`, error.error ?? response.statusText);
      }
      const messageId = (data as { data?: { messageId?: unknown } } | null)?.data?.messageId;
      return { messageId: typeof messageId === "string" ? messageId : null };
    },
  };
}

/** The inbox when ZERNIO_API_KEY and ZERNIO_WHATSAPP_ACCOUNT_ID are set; null otherwise. */
export function zernioInboxFromEnv(): ZernioInbox | null {
  if (!env.ZERNIO_API_KEY || !env.ZERNIO_WHATSAPP_ACCOUNT_ID) return null;
  return createZernioInbox({ apiKey: env.ZERNIO_API_KEY, accountId: env.ZERNIO_WHATSAPP_ACCOUNT_ID, baseUrl: env.ZERNIO_API_URL });
}

/** A failure a retry won't change: Meta dropped the media (400), it isn't there, or it isn't a photo we take. */
export function permanentDownloadFailure(err: unknown): boolean {
  return err instanceof ZernioError && [400, 403, 404, 410, 413, 415, 422].includes(err.status);
}

/** Zernio's inbox as the worker's photo source: the stored media path is what it downloads. */
export function zernioPhotoSource(inbox: ZernioInbox): PhotoSource {
  return { downloadPhoto: (photo) => inbox.downloadPhoto(photo.mediaRef), isPermanent: permanentDownloadFailure };
}
