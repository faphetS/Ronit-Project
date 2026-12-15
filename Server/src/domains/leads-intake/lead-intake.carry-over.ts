import { getDb, getSetting, setSetting } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import type { Db, Queryable } from "../../config/pg.js";
import { isMessageProcessed, markMessageProcessed } from "../../lib/dedup.js";
import { intakeTransaction } from "./lead-intake.repository.js";
import type { IntakeService, ReceiveLeadInput } from "./lead-intake.types.js";

/**
 * The one-time carry-over when every source starts writing its leads into the CRM beside Monday (2026-12-15). The
 * server's Instagram memory stays as it is, keyed by Monday row ids, for main's own flows. From it the CRM takes:
 *
 * - the Instagram id and username of each sender whose Monday row the CRM already copied, so a returning Instagram
 *   person matches her CRM lead;
 * - the people main holds without a phone (held_leads), who are on no Monday row, as quiet CRM leads without a phone.
 *
 * Recorded in settings, so it runs once. Each held lead is saved in one transaction, all her messages or none, so one
 * that fails is tried again whole at the next start and the ones saved are never saved twice. Logs counts only.
 *
 * db/startup.ts runs it, and the intake service imports startup, so the service is loaded only when a held lead needs it.
 */

export const CARRY_OVER_KEY = "crm_leads_carry_over_done";

/** The mark a held lead gets once she is in the CRM, so a second start never saves her twice. */
export const HELD_LEAD_MARK = "crm_carry_over_held_lead";

const INSTAGRAM = "instagram";

/** The names main gives a held lead it knows nothing about. In the CRM she is named by the intake instead. */
const MAIN_PLACEHOLDER_NAMES = new Set(["Unknown IG lead", "IG commenter"]);

export interface CarryOverCounts {
  /** It was recorded as done before: nothing was looked at. */
  alreadyDone: boolean;
  /** given: leads that got an id. conflicts: ids not given (on another lead, or her lead has another). unmatched: rows without a live lead. */
  instagramIds: { given: number; conflicts: number; unmatched: number };
  /** added: new CRM leads. found: people the CRM already had. failed: tried again at the next start. */
  heldLeads: { added: number; found: number; failed: number };
}

interface SenderRow {
  sender_id: string;
  sender_username: string | null;
  monday_item_id: string;
}

interface HeldRow {
  sender_id: string;
  sender_username: string | null;
  display_name: string;
  service: IntakeService | null;
  messages: string;
  first_contact_at: string;
}

function noCounts(alreadyDone: boolean): CarryOverCounts {
  return {
    alreadyDone,
    instagramIds: { given: 0, conflicts: 0, unmatched: 0 },
    heldLeads: { added: 0, found: 0, failed: 0 },
  };
}

/** The live lead (archived ones count) of each Monday row id. */
async function liveLeadsByItem(db: Queryable, itemIds: string[]): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map();
  const { rows } = await db.query<{ id: string; monday_item_id: string }>(
    "SELECT id, monday_item_id FROM leads WHERE monday_item_id = ANY($1::text[]) AND removed_at IS NULL",
    [itemIds],
  );
  return new Map(rows.map((row) => [row.monday_item_id, row.id]));
}

/**
 * Gives each lead the Instagram id and username of her first sender row. An id that's on another live lead (the unique
 * index allows one), or a lead that already has a different id, is a conflict: it changes nothing and is counted.
 */
async function giveInstagramIds(tx: Queryable, senders: SenderRow[], leadByItem: Map<string, string>): Promise<CarryOverCounts["instagramIds"]> {
  const counts = { given: 0, conflicts: 0, unmatched: 0 };
  const offers = senders.flatMap((row) => {
    const leadId = leadByItem.get(row.monday_item_id);
    if (!leadId) {
      counts.unmatched++;
      return [];
    }
    return [{ leadId, instagramId: row.sender_id, username: row.sender_username?.replace(/^@/, "") || null }];
  });
  if (offers.length === 0) return counts;
  const { rows } = await tx.query<{ id: string; instagram_id: string | null }>(
    "SELECT id, instagram_id FROM leads WHERE removed_at IS NULL AND (id = ANY($1::uuid[]) OR instagram_id = ANY($2::text[])) FOR UPDATE",
    [[...new Set(offers.map((offer) => offer.leadId))], [...new Set(offers.map((offer) => offer.instagramId))]],
  );
  const idOfLead = new Map(rows.map((row) => [row.id, row.instagram_id]));
  const leadOfId = new Map(rows.flatMap((row) => (row.instagram_id ? [[row.instagram_id, row.id] as const] : [])));
  const given: Array<{ id: string; instagram_id: string; instagram_username: string | null }> = [];
  for (const offer of offers) {
    const current = idOfLead.get(offer.leadId) ?? null;
    if (current === offer.instagramId) continue;
    const holder = leadOfId.get(offer.instagramId);
    if (current !== null || (holder !== undefined && holder !== offer.leadId)) {
      counts.conflicts++;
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
  counts.given = given.length;
  return counts;
}

/** SQLite's datetime('now') text (UTC, no zone) as a time. */
function sqliteMoment(text: string): Date {
  return new Date(`${text.replace(" ", "T")}Z`);
}

/** What the intake gets for a held lead: her first message as the inquiry, then each later one, oldest first. */
function heldLeadInputs(row: HeldRow): ReceiveLeadInput[] {
  const username = row.sender_username?.replace(/^@/, "") || null;
  const instagram = { id: row.sender_id, username };
  const messages = (JSON.parse(row.messages) as unknown[]).filter((message): message is string => typeof message === "string");
  const [first, ...later] = messages;
  return [
    {
      source: "instagram",
      name: MAIN_PLACEHOLDER_NAMES.has(row.display_name.trim()) ? null : row.display_name,
      instagram,
      service: row.service,
      message: first ?? null,
      arrivedAt: sqliteMoment(row.first_contact_at),
      inquiry: true,
      quiet: true,
    },
    ...later.map((message): ReceiveLeadInput => ({ source: "instagram", instagram, message, quiet: true })),
  ];
}

async function carryOverHeldLeads(db: Db): Promise<CarryOverCounts["heldLeads"]> {
  const counts = { added: 0, found: 0, failed: 0 };
  const rows = getDb()
    .prepare(
      `SELECT sender_id, sender_username, display_name, service, messages, first_contact_at
       FROM held_leads WHERE platform = ? ORDER BY first_contact_at, id`,
    )
    .all(INSTAGRAM) as HeldRow[];
  const waiting = rows.filter((row) => !isMessageProcessed(HELD_LEAD_MARK, row.sender_id));
  if (waiting.length === 0) return counts;
  const { saveReceivedLeadsTogether } = await import("./lead-intake.service.js");
  for (const row of waiting) {
    try {
      const { created } = await saveReceivedLeadsTogether(db, heldLeadInputs(row));
      markMessageProcessed(HELD_LEAD_MARK, row.sender_id);
      if (created) counts.added++;
      else counts.found++;
    } catch (err) {
      counts.failed++;
      logger.warn({ err }, "CRM leads carry-over: a held Instagram lead couldn't be saved; it's tried again at the next start");
    }
  }
  return counts;
}

export async function carryOverInstagramMemory(db: Db): Promise<CarryOverCounts> {
  if (getSetting(CARRY_OVER_KEY)) return noCounts(true);
  const counts = noCounts(false);

  const senders = getDb()
    .prepare("SELECT sender_id, sender_username, monday_item_id FROM known_senders WHERE platform = ? AND monday_item_id <> '' ORDER BY id")
    .all(INSTAGRAM) as SenderRow[];
  const leadByItem = await liveLeadsByItem(db, [...new Set(senders.map((row) => row.monday_item_id))]);
  counts.instagramIds = await intakeTransaction(db, (tx) => giveInstagramIds(tx, senders, leadByItem));

  counts.heldLeads = await carryOverHeldLeads(db);
  if (counts.heldLeads.failed === 0) setSetting(CARRY_OVER_KEY, new Date().toISOString());

  logger.info({ instagramIds: counts.instagramIds, heldLeads: counts.heldLeads }, "CRM leads carry-over done");
  return counts;
}
