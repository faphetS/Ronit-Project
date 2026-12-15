import type { Db, Queryable } from "../../config/pg.js";
import { NotFoundError } from "../../lib/errors.js";
import type { LeadStatus } from "../monday-copy/monday-copy.mapping.js";

/**
 * A lead's status, changed in the CRM. The CRM owns its leads: the change is saved here and goes nowhere else.
 * Specs: docs/superpowers/specs/2026-11-24-lead-status-crm-first-design.md, 2026-12-14-leads-direct-design.md
 */

/** The statuses a person can give a lead. "details-sent" stays an old lead's own, shown under In progress. */
export const SETTABLE_STATUSES = ["new", "talking", "no-answer", "registered", "not-relevant"] as const;
export type SettableStatus = (typeof SETTABLE_STATUSES)[number];

export interface StatusChange {
  leadId: string;
  status: SettableStatus;
  byUserId: string;
}

/** The change itself, inside a transaction the caller owns: locks the lead, saves, logs. "unchanged" writes nothing. */
export async function applyStatusChange(tx: Queryable, change: StatusChange, now: Date): Promise<"changed" | "unchanged"> {
  const { rows } = await tx.query<{ status: LeadStatus }>("SELECT status FROM leads WHERE id = $1 AND removed_at IS NULL FOR UPDATE", [
    change.leadId,
  ]);
  const lead = rows[0];
  if (!lead) throw new NotFoundError("Lead");
  if (lead.status === change.status) return "unchanged";
  await tx.query("UPDATE leads SET status = $2, status_changed_at = $3, status_changed_by = $4 WHERE id = $1", [
    change.leadId,
    change.status,
    now,
    change.byUserId,
  ]);
  await tx.query("INSERT INTO audit_log (at, by_user_id, action, details) VALUES ($1, $2, 'lead-status-changed', $3::text::jsonb)", [
    now,
    change.byUserId,
    JSON.stringify({ leadId: change.leadId, from: lead.status, to: change.status }),
  ]);
  return "changed";
}

/** Saves the change and logs who made it. "unchanged" when the lead already has that status: nothing is written. */
export function setLeadStatus(db: Db, change: StatusChange, now: Date): Promise<"changed" | "unchanged"> {
  return db.transaction((tx) => applyStatusChange(tx, change, now));
}
