import { getDb } from "../config/db.js";

export function isMessageProcessed(source: string, externalId: string): boolean {
  const row = getDb()
    .prepare("SELECT id FROM processed_webhooks WHERE source = ? AND external_id = ?")
    .get(source, externalId);
  return row !== undefined;
}

export function markMessageProcessed(source: string, externalId: string): void {
  getDb()
    .prepare(
      "INSERT OR IGNORE INTO processed_webhooks (source, external_id) VALUES (?, ?)",
    )
    .run(source, externalId);
}

/** Whether the mark was set in the last `days` days (a mark set again with markMessageProcessedNow counts from then). */
export function isMessageProcessedWithin(source: string, externalId: string, days: number): boolean {
  const row = getDb()
    .prepare("SELECT id FROM processed_webhooks WHERE source = ? AND external_id = ? AND processed_at >= datetime('now', ?)")
    .get(source, externalId, `-${days} days`);
  return row !== undefined;
}

/** Sets the mark with the time now, also when it was set before. */
export function markMessageProcessedNow(source: string, externalId: string): void {
  getDb()
    .prepare(
      `INSERT INTO processed_webhooks (source, external_id) VALUES (?, ?)
       ON CONFLICT(source, external_id) DO UPDATE SET processed_at = datetime('now')`,
    )
    .run(source, externalId);
}

export function unmarkMessageProcessed(source: string, externalId: string): void {
  getDb()
    .prepare("DELETE FROM processed_webhooks WHERE source = ? AND external_id = ?")
    .run(source, externalId);
}

export interface KnownSender {
  monday_item_id: string;
  phone: string | null;
}

export function findKnownSender(
  platform: string,
  senderId: string,
): KnownSender | null {
  const row = getDb()
    .prepare(
      "SELECT monday_item_id, phone FROM known_senders WHERE platform = ? AND sender_id = ?",
    )
    .get(platform, senderId) as KnownSender | undefined;
  return row ?? null;
}

export function upsertKnownSender(input: {
  platform: string;
  senderId: string;
  senderUsername?: string;
  mondayItemId: string;
  phone?: string | null;
}): void {
  const db = getDb();
  // Whoever has a Monday row is no longer held. Every path that saves a lead ends here, so the
  // two records of one person can never both exist.
  db.prepare("DELETE FROM held_leads WHERE platform = ? AND sender_id = ?").run(input.platform, input.senderId);
  // The question she was asked while held has no item yet ("" in a NOT NULL column). Another path
  // (the website form) saving her must not leave it behind, or her next DM would create a second row.
  db.prepare(
    "UPDATE pending_clarifications SET monday_item_id = ? WHERE platform = ? AND sender_id = ? AND monday_item_id = ''",
  ).run(input.mondayItemId, input.platform, input.senderId);
  db
    .prepare(
      `INSERT INTO known_senders (platform, sender_id, sender_username, monday_item_id, phone, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(platform, sender_id) DO UPDATE SET
         sender_username = excluded.sender_username,
         monday_item_id = excluded.monday_item_id,
         phone = excluded.phone,
         updated_at = datetime('now')`,
    )
    .run(
      input.platform,
      input.senderId,
      input.senderUsername ?? null,
      input.mondayItemId,
      input.phone ?? null,
    );
}

export function deleteKnownSenderByItemId(mondayItemId: string): void {
  getDb()
    .prepare("DELETE FROM known_senders WHERE monday_item_id = ?")
    .run(mondayItemId);
}

export function updateSenderPhone(
  platform: string,
  senderId: string,
  phone: string,
): string | null {
  const row = getDb()
    .prepare(
      `UPDATE known_senders SET phone = ?, updated_at = datetime('now')
       WHERE platform = ? AND sender_id = ?
       RETURNING monday_item_id`,
    )
    .get(phone, platform, senderId) as { monday_item_id: string } | undefined;
  return row?.monday_item_id ?? null;
}
