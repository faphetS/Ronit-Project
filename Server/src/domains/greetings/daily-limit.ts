import type { Queryable } from "../../config/pg.js";

const DAY_MS = 86_400_000;

/**
 * The numbers messaged in the 24 hours before `now`, and those being sent right now. Meta counts
 * each number once in any 24 hours, whatever kind of message it got. A message that went out and
 * failed later counts too: Meta saw it. One refused before it went (no WhatsApp id) doesn't.
 */
export async function numbersInWindow(db: Queryable, now: Date): Promise<Set<string>> {
  const { rows } = await db.query<{ to_phone: string }>(
    `SELECT DISTINCT to_phone FROM messages
     WHERE status = 'sending'
        OR (sent_at > $1 AND (status IN ('sent', 'delivered', 'read') OR (status = 'failed' AND provider_message_id IS NOT NULL)))`,
    [new Date(now.getTime() - DAY_MS)],
  );
  return new Set(rows.map((row) => row.to_phone));
}
