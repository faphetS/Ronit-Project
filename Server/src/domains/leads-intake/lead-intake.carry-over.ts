import { getDb, getSetting, setSetting } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import type { Db, Queryable } from "../../config/pg.js";
import { addCallNote } from "./lead-intake.repository.js";

/**
 * The one-time carry-over at the switch (spec 2026-12-14, part 5). The server's Instagram memory (known_senders,
 * pending_clarifications) and its waiting recordings pointed at the old board's row ids; from now on they point at CRM
 * leads. A lead copied from the board kept its row id, so each row finds its lead by it. Recorded in settings, so it runs
 * once; running it again anyway is safe. Logs counts only.
 *
 * It imports neither the intake service nor the calls service: db/startup.ts runs it, and both of those import startup.
 */

export const CARRY_OVER_KEY = "crm_leads_carry_over_done";

/** The note a waiting recording's summary goes under. The call came before the switch, so the CRM has no note for it yet. */
const OLD_CALL_NOTE = "שיחה";

const INSTAGRAM = "instagram";

export interface CarryOverCounts {
  /** It was recorded as done before: nothing was looked at. */
  alreadyDone: boolean;
  /** linked: rows now on a lead. unmatched: rows without a live lead, kept and treated as new next time. conflicts: Instagram ids not given. */
  knownSenders: { linked: number; unmatched: number; conflicts: number };
  clarifications: { linked: number; deleted: number };
  recordings: { linked: number; dropped: number };
}

interface SenderRow {
  id: number;
  platform: string;
  sender_id: string;
  sender_username: string | null;
  monday_item_id: string;
}

interface ClarificationRow {
  id: number;
  monday_item_id: string;
}

interface RecordingRow {
  id: number;
  call_id: string;
  item_id: string;
  call_time: string;
}

function noCounts(alreadyDone: boolean): CarryOverCounts {
  return {
    alreadyDone,
    knownSenders: { linked: 0, unmatched: 0, conflicts: 0 },
    clarifications: { linked: 0, deleted: 0 },
    recordings: { linked: 0, dropped: 0 },
  };
}

/** A recording's call time as Salestrail sent it: epoch seconds or milliseconds, or a date text (calls.service's toEpochMs). */
function callMoment(callTime: string, fallback: Date): Date {
  const text = callTime.trim();
  if (/^\d+$/.test(text)) return new Date(text.length <= 10 ? Number(text) * 1000 : Number(text));
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? fallback : new Date(parsed);
}

/** The live lead (archived ones count) of each old board row id. */
async function liveLeadsByItem(db: Queryable, itemIds: string[]): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map();
  const { rows } = await db.query<{ id: string; monday_item_id: string }>(
    "SELECT id, monday_item_id FROM leads WHERE monday_item_id = ANY($1::text[]) AND removed_at IS NULL",
    [itemIds],
  );
  return new Map(rows.map((row) => [row.monday_item_id, row.id]));
}

/**
 * Gives each lead the Instagram id and username of her first row. An id that's on another live lead, or a lead that
 * already has a different id, is a conflict: it changes nothing and is counted. Returns the number of conflicts.
 */
async function giveInstagramIds(tx: Queryable, senders: SenderRow[], leadByItem: Map<string, string>): Promise<number> {
  const offers = senders.flatMap((row) => {
    const leadId = leadByItem.get(row.monday_item_id);
    if (row.platform !== INSTAGRAM || !leadId) return [];
    return [{ leadId, instagramId: row.sender_id, username: row.sender_username?.replace(/^@/, "") || null }];
  });
  if (offers.length === 0) return 0;
  const { rows } = await tx.query<{ id: string; instagram_id: string | null }>(
    "SELECT id, instagram_id FROM leads WHERE removed_at IS NULL AND (id = ANY($1::uuid[]) OR instagram_id = ANY($2::text[])) FOR UPDATE",
    [[...new Set(offers.map((offer) => offer.leadId))], [...new Set(offers.map((offer) => offer.instagramId))]],
  );
  const idOfLead = new Map(rows.map((row) => [row.id, row.instagram_id]));
  const leadOfId = new Map(rows.flatMap((row) => (row.instagram_id ? [[row.instagram_id, row.id] as const] : [])));
  const given: Array<{ id: string; instagram_id: string; instagram_username: string | null }> = [];
  let conflicts = 0;
  for (const offer of offers) {
    const current = idOfLead.get(offer.leadId) ?? null;
    if (current === offer.instagramId) continue;
    const holder = leadOfId.get(offer.instagramId);
    if (current !== null || (holder !== undefined && holder !== offer.leadId)) {
      conflicts++;
      continue;
    }
    idOfLead.set(offer.leadId, offer.instagramId);
    leadOfId.set(offer.instagramId, offer.leadId);
    given.push({ id: offer.leadId, instagram_id: offer.instagramId, instagram_username: offer.username });
  }
  if (given.length > 0) {
    await tx.query(
      `UPDATE leads l SET instagram_id = g.instagram_id, instagram_username = coalesce(l.instagram_username, g.instagram_username)
       FROM jsonb_to_recordset($1::text::jsonb) AS g(id uuid, instagram_id text, instagram_username text)
       WHERE l.id = g.id AND l.instagram_id IS NULL`,
      [JSON.stringify(given)],
    );
  }
  return conflicts;
}

export async function carryOverInstagramMemory(db: Db): Promise<CarryOverCounts> {
  if (getSetting(CARRY_OVER_KEY)) return noCounts(true);
  const now = new Date();
  const sqlite = getDb();
  // The rows the old code wrote: a board row id and no lead yet. Rows the new code wrote ('' for the board) stay as they are.
  const senders = sqlite
    .prepare(
      "SELECT id, platform, sender_id, sender_username, monday_item_id FROM known_senders WHERE (lead_id IS NULL OR lead_id = '') AND monday_item_id <> '' ORDER BY id",
    )
    .all() as SenderRow[];
  const clarifications = sqlite
    .prepare("SELECT id, monday_item_id FROM pending_clarifications WHERE (lead_id IS NULL OR lead_id = '') AND monday_item_id <> '' ORDER BY id")
    .all() as ClarificationRow[];
  const recordings = sqlite
    .prepare("SELECT id, call_id, item_id, call_time FROM pending_recordings WHERE (lead_id IS NULL OR lead_id = '') AND item_id <> '' ORDER BY id")
    .all() as RecordingRow[];
  const leadByItem = await liveLeadsByItem(db, [
    ...new Set([...senders.map((row) => row.monday_item_id), ...clarifications.map((row) => row.monday_item_id), ...recordings.map((row) => row.item_id)]),
  ]);
  const counts = noCounts(false);

  // The CRM first: the leads' Instagram ids, and a note for each waiting recording. Both are safe to repeat.
  await db.transaction(async (tx) => {
    counts.knownSenders.conflicts = await giveInstagramIds(tx, senders, leadByItem);
    for (const row of recordings) {
      const leadId = leadByItem.get(row.item_id);
      if (leadId) await addCallNote(tx, leadId, row.call_id, OLD_CALL_NOTE, callMoment(row.call_time, now));
    }
  });

  // Then the server's own memory, and the mark that it's done, in one SQLite transaction.
  sqlite.transaction(() => {
    const linkSender = sqlite.prepare("UPDATE known_senders SET lead_id = ? WHERE id = ?");
    for (const row of senders) {
      const leadId = leadByItem.get(row.monday_item_id);
      if (leadId) {
        linkSender.run(leadId, row.id);
        counts.knownSenders.linked++;
      } else {
        counts.knownSenders.unmatched++;
      }
    }
    const linkClarification = sqlite.prepare("UPDATE pending_clarifications SET lead_id = ? WHERE id = ?");
    const deleteClarification = sqlite.prepare("DELETE FROM pending_clarifications WHERE id = ?");
    for (const row of clarifications) {
      const leadId = leadByItem.get(row.monday_item_id);
      if (leadId) {
        linkClarification.run(leadId, row.id);
        counts.clarifications.linked++;
      } else {
        deleteClarification.run(row.id);
        counts.clarifications.deleted++;
      }
    }
    const linkRecording = sqlite.prepare("UPDATE pending_recordings SET lead_id = ? WHERE id = ?");
    const dropRecording = sqlite.prepare("DELETE FROM pending_recordings WHERE id = ?");
    for (const row of recordings) {
      const leadId = leadByItem.get(row.item_id);
      if (leadId) {
        linkRecording.run(leadId, row.id);
        counts.recordings.linked++;
      } else {
        dropRecording.run(row.id);
        counts.recordings.dropped++;
      }
    }
    setSetting(CARRY_OVER_KEY, now.toISOString());
  })();

  logger.info({ knownSenders: counts.knownSenders, clarifications: counts.clarifications, recordings: counts.recordings }, "CRM leads carry-over done");
  return counts;
}
