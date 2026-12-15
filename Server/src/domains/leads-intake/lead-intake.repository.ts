import type { Db, Queryable } from "../../config/pg.js";
import { israelDay } from "../../lib/israel-time.js";
import { normalizePhone } from "../monday-copy/monday-copy.mapping.js";
import { clipNote } from "./lead-intake.text.js";
import type { IntakeService, IntakeSource } from "./lead-intake.types.js";

/** The intake's SQL on the CRM's leads and notes (spec 2026-12-14, part 2). */

/**
 * Each intake transaction waits at most 5 s for a lock and 15 s for a statement, so a busy or hanging CRM database can't
 * hold the pool's few connections. A timeout fails the save, which then goes on the retry list like any other failure.
 * SET LOCAL: the limits end with the transaction, so the connection goes back to the pool without them.
 */
export const INTAKE_TIME_LIMITS = "SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '15s'";

/** db.transaction with the intake's time limits set first. */
export function intakeTransaction<T>(db: Db, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec(INTAKE_TIME_LIMITS);
    return fn(tx);
  });
}

export interface NewLeadRow {
  source: IntakeSource; name: string; phone: string | null; email: string | null; service: IntakeService | null;
  instagramId: string | null; instagramUsername: string | null; lastMessage: string | null; arrivedAt: Date;
}

/** What the intake reads of a live lead before changing it. */
export interface IntakeLead {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  service: IntakeService | null;
  instagram_id: string | null;
  instagram_username: string | null;
  last_message: string | null;
  archived: boolean;
  monday_item_id: string | null;
  created_at: Date;
}

const INTAKE_LEAD_COLS =
  "id, name, phone, email, service, instagram_id, instagram_username, last_message, archived, monday_item_id, created_at";

/**
 * A lead added by hand with an Instagram username (with or without a phone) has no Instagram id yet. The username stands
 * in for it, as "@" and the username in lowercase, until a message from her brings the real id (receiveLead swaps it in).
 */
export function usernameKey(username: string): string {
  return `@${username.replace(/^@/, "").toLowerCase()}`;
}

/** Adds a lead with status "new" that arrived at row.arrivedAt. Returns its id. */
export async function insertLead(tx: Queryable, row: NewLeadRow): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO leads (name, phone, email, service, status, source, instagram_id, instagram_username, last_message,
                        inquiry_on, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'new', $5, $6, $7, $8, $9, $10, $10)
     RETURNING id`,
    [
      row.name,
      row.phone,
      row.email,
      row.service,
      row.source,
      row.instagramId,
      row.instagramUsername,
      row.lastMessage,
      israelDay(row.arrivedAt),
      row.arrivedAt,
    ],
  );
  return rows[0].id;
}

/** Her live lead (archived ones count): by Instagram id first, then by phone in any format. */
export async function findLiveLeadId(db: Queryable, contact: { phone?: string | null; instagramId?: string | null }): Promise<string | null> {
  if (contact.instagramId) {
    const { rows } = await db.query<{ id: string }>("SELECT id FROM leads WHERE instagram_id = $1 AND removed_at IS NULL", [
      contact.instagramId,
    ]);
    if (rows.length > 0) return rows[0].id;
  }
  const phone = contact.phone ? normalizePhone(contact.phone) : null;
  if (!phone) return null;
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM leads WHERE phone = $1 AND removed_at IS NULL ORDER BY archived, updated_at DESC LIMIT 1",
    [phone],
  );
  return rows[0]?.id ?? null;
}

/** The lock key of a phone as stored (972501234567). The Monday copy takes it too before it joins a row to a lead. */
export function phoneLockKey(phone: string): string {
  return `lead-phone:${phone}`;
}

/**
 * One lock per identity key (her phone, her Instagram id, her username) until the transaction ends. The keys are taken
 * in sorted order, so two arrivals for the same person make one lead, and no two arrivals wait on each other in a circle.
 */
export async function lockIntakeKeys(tx: Queryable, keys: string[]): Promise<void> {
  for (const key of [...new Set(keys)].sort()) {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
  }
}

export async function lockLiveLeadByInstagramId(tx: Queryable, instagramId: string): Promise<IntakeLead | null> {
  const { rows } = await tx.query<IntakeLead>(
    `SELECT ${INTAKE_LEAD_COLS} FROM leads WHERE instagram_id = $1 AND removed_at IS NULL FOR UPDATE`,
    [instagramId],
  );
  return rows[0] ?? null;
}

/** With two live leads on one number, the one not archived and most recently touched. */
export async function lockLiveLeadByPhone(tx: Queryable, phone: string): Promise<IntakeLead | null> {
  const { rows } = await tx.query<IntakeLead>(
    `SELECT ${INTAKE_LEAD_COLS} FROM leads WHERE phone = $1 AND removed_at IS NULL
     ORDER BY archived, updated_at DESC LIMIT 1 FOR UPDATE`,
    [phone],
  );
  return rows[0] ?? null;
}

/** Every live lead on this number, in lockLiveLeadByPhone's order: the first is the one it picks. */
export async function lockLiveLeadsByPhone(tx: Queryable, phone: string): Promise<IntakeLead[]> {
  const { rows } = await tx.query<IntakeLead>(
    `SELECT ${INTAKE_LEAD_COLS} FROM leads WHERE phone = $1 AND removed_at IS NULL
     ORDER BY archived, updated_at DESC FOR UPDATE`,
    [phone],
  );
  return rows;
}

/** A lead as the intake reads it, by id (one this transaction already holds). */
export async function readIntakeLead(tx: Queryable, id: string): Promise<IntakeLead> {
  const { rows } = await tx.query<IntakeLead>(`SELECT ${INTAKE_LEAD_COLS} FROM leads WHERE id = $1`, [id]);
  return rows[0];
}

/**
 * An automatic or call note. It has no author, so nobody can edit or delete it. clock_timestamp() keeps several notes
 * from one save in order. A call id that already has its note adds nothing.
 */
export async function addAutoNote(
  tx: Queryable,
  leadId: string,
  text: string,
  category: "auto" | "call" = "auto",
  callId: string | null = null,
): Promise<void> {
  await tx.query(
    `INSERT INTO lead_notes (lead_id, by_user_id, at, text, category, call_id)
     VALUES ($1, NULL, clock_timestamp(), $2, $3, $4)
     ON CONFLICT (call_id) WHERE call_id IS NOT NULL DO NOTHING`,
    [leadId, clipNote(text), category, callId],
  );
}

/** The call's own note at the call's time. False when this call already has its note. */
export async function addCallNote(tx: Queryable, leadId: string, callId: string, text: string, at: Date): Promise<boolean> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO lead_notes (lead_id, by_user_id, at, text, category, call_id)
     VALUES ($1, NULL, $2, $3, 'call', $4)
     ON CONFLICT (call_id) WHERE call_id IS NOT NULL DO NOTHING
     RETURNING id`,
    [leadId, at, clipNote(text), callId],
  );
  return rows.length > 0;
}

/**
 * Her live lead (archived ones count) by Instagram username, in any case, with or without "@": the username she came
 * with, or the stand-in of a lead added by hand with it.
 */
export async function findLiveLeadIdByUsername(db: Queryable, username: string): Promise<string | null> {
  const bare = username.replace(/^@/, "");
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM leads WHERE removed_at IS NULL AND (lower(instagram_username) = lower($1) OR instagram_id = $2)
     ORDER BY archived, updated_at DESC LIMIT 1`,
    [bare, usernameKey(bare)],
  );
  return rows[0]?.id ?? null;
}
