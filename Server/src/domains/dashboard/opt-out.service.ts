import type { Db } from "../../config/pg.js";
import { AppError, NotFoundError } from "../../lib/errors.js";
import { numberOf } from "../greetings/numbers.js";
import { optIn, optOut } from "../greetings/opt-outs.js";
import { recordMessageAudit } from "./messages.service.js";

/**
 * The cards' "Don't send messages" switch. Opting out is by number, so a lead and a customer with
 * one number share one switch: no custom messages and no holiday or birthday greetings go to it.
 * Turning it off takes the number off the list, whatever put it there. The security log records both.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2.
 */

export interface OptOutChange {
  optedOut: boolean;
  byUserId: string;
  at: Date;
}

export async function setLeadOptOut(db: Db, leadId: string, change: OptOutChange): Promise<void> {
  await db.transaction(async (tx) => {
    const { rows } = await tx.query<{ name: string; phone: string | null }>("SELECT name, phone FROM leads WHERE id = $1 AND removed_at IS NULL", [
      leadId,
    ]);
    const lead = rows[0];
    if (!lead) throw new NotFoundError("Lead");
    // A lead known only on Instagram has no number to switch off.
    const phone = lead.phone;
    if (!phone || !numberOf(phone)) throw new AppError(400, "This lead's number can't get messages anyway", "NO_NUMBER");
    if (change.optedOut) await optOut(tx, phone, "office", change.byUserId, change.at);
    else await optIn(tx, phone, change.at);
    await recordMessageAudit(tx, change.at, "message-opt-out", change.byUserId, null, { name: lead.name, optedOut: change.optedOut, leadId });
  });
}

export async function setCustomerOptOut(db: Db, customerId: string, change: OptOutChange): Promise<void> {
  await db.transaction(async (tx) => {
    const { rows } = await tx.query<{ name: string; phone: string | null }>(
      "SELECT trim(first_name || ' ' || last_name) AS name, phone FROM customers WHERE id = $1",
      [customerId],
    );
    const customer = rows[0];
    if (!customer) throw new NotFoundError("Customer");
    // The card keeps the office's wish even without a number messages can go to.
    await tx.query("UPDATE customers SET greetings_opt_out = $2, updated_at = $3 WHERE id = $1", [customerId, change.optedOut, change.at]);
    if (customer.phone) {
      if (change.optedOut) await optOut(tx, customer.phone, "office", change.byUserId, change.at);
      else await optIn(tx, customer.phone, change.at);
    }
    await recordMessageAudit(tx, change.at, "message-opt-out", change.byUserId, null, {
      name: customer.name,
      optedOut: change.optedOut,
      customerId,
    });
  });
}
