import type { GreenApiHistoryMessage } from "./greenapi-client.js";
import { MESSAGE_ID, PRIVATE_CHAT, isPhotoMessage, type GreenApiPhoto } from "./greenapi-photos.js";

/**
 * Photos already in a chat's history, for the one-off import of passports sent before the intake was
 * linked: the photos the live intake reads (a customer's image, or a photo sent as a file, in a private
 * chat), sent inside the window.
 * Spec: docs/superpowers/specs/2026-12-10-passport-whatsapp-backfill-design.md
 */

export interface HistoryWindow {
  since: Date;
  /** Not included: photos from then on are the live intake's. */
  until: Date;
}

/** The chat's photos to read, oldest first; none outside a private chat. */
export function photosFromHistory(chatId: string, messages: readonly GreenApiHistoryMessage[], window: HistoryWindow): GreenApiPhoto[] {
  const phone = PRIVATE_CHAT.exec(chatId)?.[1];
  if (!phone) return [];
  const photos: GreenApiPhoto[] = [];
  for (const message of messages) {
    // Only what the customer sent: never Ronit's side of the chat.
    if (message.type !== "incoming") continue;
    // A photo the customer deleted is no longer theirs to give.
    if (message.isDeleted === true) continue;
    if (typeof message.chatId === "string" && message.chatId !== chatId) continue;
    const mimeType = typeof message.mimeType === "string" && message.mimeType ? message.mimeType.toLowerCase() : null;
    if (!isPhotoMessage(message.typeMessage, mimeType)) continue;
    if (typeof message.idMessage !== "string" || !MESSAGE_ID.test(message.idMessage)) continue;
    if (typeof message.timestamp !== "number" || !Number.isFinite(message.timestamp)) continue;
    const sentAt = new Date(message.timestamp * 1000);
    if (sentAt < window.since || sentAt >= window.until) continue;
    const senderName = typeof message.senderName === "string" ? message.senderName.trim().slice(0, 100) : "";
    photos.push({
      messageKey: `greenapi:${message.idMessage}`,
      messageId: message.idMessage,
      chatId,
      senderPhone: phone,
      senderName: senderName || null,
      downloadUrl: typeof message.downloadUrl === "string" ? message.downloadUrl : "",
      mimeType,
      sentAt,
    });
  }
  return photos.sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
}
