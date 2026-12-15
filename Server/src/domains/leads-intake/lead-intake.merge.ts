import { logger } from "../../config/logger.js";
import type { Queryable } from "../../config/pg.js";
import { mergeLastMessages } from "./last-messages.js";
import { readIntakeLead, usernameKey, type IntakeLead } from "./lead-intake.repository.js";
import { nameRank } from "./lead-intake.text.js";

/**
 * One person, one lead (2026-12-15). Her first Instagram message had no number, so she got a lead with only her
 * Instagram id. When the number she sends later is on exactly one other live lead, that lead is hers: her Instagram
 * lead joins it, in the intake's transaction, after its locks.
 */

/**
 * Whether her Instagram-only lead joins the lead with her number: that lead has no Instagram id, the same one, or the
 * stand-in of her username (added by hand with it). Another Instagram id is someone else's: her number stays an extra
 * number. A lead with a board row is the copy's to keep in step, so it never joins.
 */
export function joinsLeadWithHerNumber(instagramLead: IntakeLead, withNumber: IntakeLead, username: string | null): boolean {
  if (instagramLead.phone !== null || instagramLead.monday_item_id !== null) return false;
  if (withNumber.instagram_id === null || withNumber.instagram_id === instagramLead.instagram_id) return true;
  const hers = username ?? instagramLead.instagram_username;
  return hers !== null && withNumber.instagram_id === usernameKey(hers);
}

/**
 * Moves everything of `from` onto `into`, then hides `from`. Nothing is deleted, so nothing cascades. Every table that
 * refers to a lead is moved (lead-intake.merge.test.ts lists the foreign keys): her notes (their tags follow them),
 * her messages, the hand-picked audiences, and the audit rows that name her lead (status changes, groups). `into` takes
 * her Instagram id and username when it has none, fields it lacks, her customer card (her group memberships hang on it)
 * and her last messages; its status stays unless hers was changed later. Returns `into` as it is now.
 *
 * `from` keeps its Instagram id: a lead needs a phone or an Instagram id, and the unique index on the id counts only
 * live leads, so once `from` is hidden `into` can take it. Every lookup by Instagram id skips hidden leads.
 */
export async function joinInstagramLead(tx: Queryable, from: IntakeLead, into: IntakeLead): Promise<IntakeLead> {
  await tx.query("UPDATE leads SET removed_at = now(), updated_at = now() WHERE id = $1", [from.id]);
  await tx.query("UPDATE lead_notes SET lead_id = $2 WHERE lead_id = $1", [from.id, into.id]);
  await tx.query("UPDATE messages SET lead_id = $2 WHERE lead_id = $1", [from.id, into.id]);
  await tx.query(
    `UPDATE campaigns SET audience_lead_ids =
       CASE WHEN $2::uuid = ANY (audience_lead_ids) THEN array_remove(audience_lead_ids, $1::uuid)
            ELSE array_replace(audience_lead_ids, $1::uuid, $2::uuid) END
     WHERE $1::uuid = ANY (audience_lead_ids)`,
    [from.id, into.id],
  );
  await tx.query("UPDATE audit_log SET details = jsonb_set(details, '{leadId}', to_jsonb($2::text)) WHERE details->>'leadId' = $1::text", [
    from.id,
    into.id,
  ]);

  const username = into.instagram_username ?? from.instagram_username;
  const name = nameRank(from.name, username) > nameRank(into.name, username) ? from.name : into.name;
  // Hers changed later (in the CRM) when her lead's change is newer than any change of the other.
  const hersIsNewer = "a.status_changed_at IS NOT NULL AND (b.status_changed_at IS NULL OR a.status_changed_at > b.status_changed_at)";
  await tx.query(
    `UPDATE leads b SET
       name = $3,
       last_message = $4,
       email = coalesce(b.email, a.email),
       service = coalesce(b.service, a.service),
       instagram_id = CASE WHEN b.instagram_id IS NULL OR (b.instagram_id LIKE '@%' AND a.instagram_id NOT LIKE '@%')
                           THEN a.instagram_id ELSE b.instagram_id END,
       instagram_username = coalesce(b.instagram_username, a.instagram_username),
       customer_id = coalesce(b.customer_id, a.customer_id),
       earlier_monday_item_ids = b.earlier_monday_item_ids || a.earlier_monday_item_ids,
       calls = b.calls + a.calls,
       last_call_on = GREATEST(b.last_call_on, a.last_call_on),
       status = CASE WHEN ${hersIsNewer} THEN a.status ELSE b.status END,
       status_changed_at = CASE WHEN ${hersIsNewer} THEN a.status_changed_at ELSE b.status_changed_at END,
       status_changed_by = CASE WHEN ${hersIsNewer} THEN a.status_changed_by ELSE b.status_changed_by END,
       updated_at = now()
     FROM leads a
     WHERE b.id = $1 AND a.id = $2`,
    [into.id, from.id, name, mergeLastMessages(from.last_message, into.last_message)],
  );
  logger.info({ from: from.id, into: into.id }, "Her Instagram lead joined the lead with her number");
  return readIntakeLead(tx, into.id);
}
