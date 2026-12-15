import { getDb } from "../config/db.js";
import { israelDay } from "./israel-time.js";
import { appendLeadMessages } from "./ig-lead-payload.js";

/**
 * An interested Instagram sender whose phone number we do not have. She is not in Monday yet:
 * she is saved there once she sends a number, and until then this row is the bot's memory of her.
 */
export interface HeldLead {
  sender_id: string;
  sender_username: string | null;
  display_name: string;
  service: "uman" | "challah" | null;
  /** Oldest first, at most the three Monday's column shows. */
  messages: string[];
  /** SQLite datetime('now'): UTC "YYYY-MM-DD HH:MM:SS" of her first message. */
  first_contact_at: string;
}

interface HeldLeadRow extends Omit<HeldLead, "messages"> {
  messages: string;
}

const COLS = "sender_id, sender_username, display_name, service, messages, first_contact_at";

function toHeldLead(row: HeldLeadRow): HeldLead {
  return { ...row, messages: JSON.parse(row.messages) as string[] };
}

export function findHeldLead(platform: string, senderId: string): HeldLead | null {
  const row = getDb()
    .prepare(`SELECT ${COLS} FROM held_leads WHERE platform = ? AND sender_id = ?`)
    .get(platform, senderId) as HeldLeadRow | undefined;
  return row ? toHeldLead(row) : null;
}

/**
 * Remember her, or add to what is remembered: the messages are appended, the service is filled in
 * only when it is still empty, and the time she first wrote never changes. `firstContactAt` is for
 * a lead that was waiting somewhere else first (an old queue row) and counts only for a new one.
 */
export function holdLead(input: {
  platform: string;
  senderId: string;
  senderUsername?: string | null;
  displayName: string;
  service: "uman" | "challah" | null;
  messages: string[];
  firstContactAt?: string;
}): HeldLead {
  const before = findHeldLead(input.platform, input.senderId);
  let saved: HeldLeadRow;
  if (!before) {
    saved = getDb()
      .prepare(
        `INSERT INTO held_leads (platform, sender_id, sender_username, display_name, service, messages, first_contact_at)
         VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
         RETURNING ${COLS}`,
      )
      .get(
        input.platform,
        input.senderId,
        input.senderUsername ?? null,
        input.displayName,
        input.service,
        JSON.stringify(appendLeadMessages([], input.messages)),
        input.firstContactAt ?? null,
      ) as HeldLeadRow;
  } else {
    saved = getDb()
      .prepare(
        `UPDATE held_leads
         SET sender_username = COALESCE(sender_username, ?),
             service = COALESCE(service, ?),
             messages = ?,
             updated_at = datetime('now')
         WHERE platform = ? AND sender_id = ?
         RETURNING ${COLS}`,
      )
      .get(
        input.senderUsername ?? null,
        input.service,
        JSON.stringify(appendLeadMessages(before.messages, input.messages)),
        input.platform,
        input.senderId,
      ) as HeldLeadRow;
  }
  return toHeldLead(saved);
}

export function deleteHeldLead(platform: string, senderId: string): void {
  getDb().prepare("DELETE FROM held_leads WHERE platform = ? AND sender_id = ?").run(platform, senderId);
}

/** The day she first wrote, as Monday's inquiry-date column wants it. */
export function inquiryDateOf(firstContactAt: string): string {
  return israelDay(new Date(`${firstContactAt.replace(" ", "T")}Z`));
}
