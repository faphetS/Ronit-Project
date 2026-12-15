import { logger } from "../../config/logger.js";
import type { Db, Queryable } from "../../config/pg.js";
import { AppError, NotFoundError, ValidationError } from "../../lib/errors.js";
import { findLiveLeadId, findLiveLeadIdByUsername, insertLead, lockIntakeKeys, usernameKey } from "../leads-intake/lead-intake.repository.js";
import type { IntakeService, IntakeSource } from "../leads-intake/lead-intake.types.js";
import { welcomeLater } from "../leads-intake/lead-intake.welcome.js";
import { normalizePhone } from "../monday-copy/monday-copy.mapping.js";

/**
 * Add lead and Add phone, for people who phone or walk in (spec 2026-12-14, part 4). The lead goes in through the
 * intake's own insert and its locks, so it looks like any other new lead, and the welcome check runs as for one.
 */

export interface NewLeadInput {
  name: string;
  phone?: string;
  instagramUsername?: string;
  service?: IntakeService;
  source: IntakeSource;
  note?: string;
}

/** 409 with the lead that already has these details, so the screen can open it. */
function leadExists(leadId: string): AppError {
  return new AppError(409, "A lead with these details already exists", "LEAD_EXISTS", true, { leadId });
}

async function audit(tx: Queryable, at: Date, byUserId: string, action: "lead-added" | "lead-phone-added", details: Record<string, string>): Promise<void> {
  await tx.query("INSERT INTO audit_log (at, by_user_id, action, details) VALUES ($1, $2, $3, $4::text::jsonb)", [
    at,
    byUserId,
    action,
    JSON.stringify(details),
  ]);
}

/**
 * Adds her, or refuses with LEAD_EXISTS when her phone or username is already on a live lead (archived ones count),
 * changing nothing. A username stands in as her Instagram id until she writes from Instagram. Returns the new lead's id.
 */
export async function addLead(db: Db, input: NewLeadInput, byUserId: string, now: Date): Promise<string> {
  const phone = input.phone ? normalizePhone(input.phone) : null;
  const username = input.instagramUsername?.replace(/^@/, "") || null;
  if (!phone && !username) throw new ValidationError("Add a phone or an Instagram username");
  const leadId = await db.transaction(async (tx) => {
    const keys: string[] = [];
    if (phone) keys.push(`lead-phone:${phone}`);
    if (username) keys.push(`lead-ig:${usernameKey(username)}`);
    await lockIntakeKeys(tx, keys);
    const samePhone = phone ? await findLiveLeadId(tx, { phone }) : null;
    if (samePhone) throw leadExists(samePhone);
    const sameUsername = username ? await findLiveLeadIdByUsername(tx, username) : null;
    if (sameUsername) throw leadExists(sameUsername);
    const id = await insertLead(tx, {
      source: input.source,
      name: input.name.trim(),
      phone,
      email: null,
      service: input.service ?? null,
      instagramId: username ? usernameKey(username) : null,
      instagramUsername: username,
      lastMessage: null,
      arrivedAt: now,
    });
    const note = input.note?.trim();
    if (note) {
      await tx.query("INSERT INTO lead_notes (lead_id, by_user_id, at, text, category) VALUES ($1, $2, $3, $4, 'note')", [id, byUserId, now, note]);
    }
    await audit(tx, now, byUserId, "lead-added", { leadId: id, source: input.source });
    return id;
  });
  logger.info({ source: input.source, leadId, created: true }, "Lead received");
  if (phone && input.service === "uman") welcomeLater({ leadId, phone, mondayItemId: null });
  return leadId;
}

/**
 * Gives a lead without a phone her number. Refuses with HAS_PHONE when she has one, and with LEAD_EXISTS when another
 * live lead has this number. As in the intake, a Uman lead that now has a phone gets the welcome check after the save.
 */
export async function addLeadPhone(db: Db, leadId: string, rawPhone: string, byUserId: string, now: Date): Promise<void> {
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new ValidationError("Expected a phone number with at least 7 digits");
  const saved = await db.transaction(async (tx) => {
    await lockIntakeKeys(tx, [`lead-phone:${phone}`]);
    const { rows } = await tx.query<{ phone: string | null; service: string | null; monday_item_id: string | null }>(
      "SELECT phone, service, monday_item_id FROM leads WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
      [leadId],
    );
    if (!rows[0]) throw new NotFoundError("Lead");
    if (rows[0].phone) throw new AppError(409, "This lead already has a phone", "HAS_PHONE");
    const other = await findLiveLeadId(tx, { phone });
    if (other) throw leadExists(other);
    await tx.query("UPDATE leads SET phone = $2, updated_at = $3 WHERE id = $1", [leadId, phone, now]);
    await audit(tx, now, byUserId, "lead-phone-added", { leadId });
    return rows[0];
  });
  if (saved.service === "uman") welcomeLater({ leadId, phone, mondayItemId: saved.monday_item_id });
}
