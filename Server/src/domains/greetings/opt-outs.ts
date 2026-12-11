import type { Queryable } from "../../config/pg.js";
import { numberOf } from "./numbers.js";

/**
 * Numbers that get no messages of any kind: custom messages, holiday greetings or birthday greetings.
 * A number is opted out when it's on the list, or belongs to a customer whose old greetings switch
 * is off. Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2.
 */

export type OptOutReason = "whatsapp-block" | "replied-stop" | "office";

const STOP_WORDS = new Set(["הסר", "הסרה", "להסרה", "stop", "unsubscribe"]);

/** A reply that is only a stop word: any case, with punctuation, spaces and emoji aside. */
export function isStopWord(text: string | null | undefined): boolean {
  if (!text) return false;
  return STOP_WORDS.has(text.toLowerCase().replace(/[^\p{L}]/gu, ""));
}

export async function optedOutNumbers(db: Queryable): Promise<Set<string>> {
  const { rows } = await db.query<{ phone: string }>(
    "SELECT phone FROM message_opt_outs UNION SELECT phone FROM customers WHERE greetings_opt_out AND phone IS NOT NULL",
  );
  const numbers = new Set<string>();
  for (const row of rows) {
    const number = numberOf(row.phone);
    if (number) numbers.add(number);
  }
  return numbers;
}

export async function isOptedOut(db: Queryable, phone: string | null): Promise<boolean> {
  const number = numberOf(phone);
  return number !== null && (await optedOutNumbers(db)).has(number);
}

/** The customer cards with this number. Cards write numbers several ways, so they're compared as numbers. */
async function customersWithNumber(db: Queryable, number: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string; phone: string }>("SELECT id, phone FROM customers WHERE phone IS NOT NULL");
  return rows.filter((row) => numberOf(row.phone) === number).map((row) => row.id);
}

/**
 * Puts a number on the list; one already there keeps its first reason. Customers with the number
 * get the old switch too, so the holiday screens' counts leave them out.
 */
export async function optOut(db: Queryable, phone: string, reason: OptOutReason, byUserId: string | null, at: Date): Promise<void> {
  const number = numberOf(phone);
  if (!number) return;
  await db.query("INSERT INTO message_opt_outs (phone, reason, by_user_id, at) VALUES ($1, $2, $3, $4) ON CONFLICT (phone) DO NOTHING", [
    number,
    reason,
    byUserId,
    at,
  ]);
  const ids = await customersWithNumber(db, number);
  if (ids.length > 0) await db.query("UPDATE customers SET greetings_opt_out = true, updated_at = $2 WHERE id = ANY($1::uuid[])", [ids, at]);
}

/** Takes a number off the list, whatever put it there, and turns the old switch back on for its customers. */
export async function optIn(db: Queryable, phone: string, at: Date): Promise<void> {
  const number = numberOf(phone);
  if (!number) return;
  await db.query("DELETE FROM message_opt_outs WHERE phone = $1", [number]);
  const ids = await customersWithNumber(db, number);
  if (ids.length > 0) await db.query("UPDATE customers SET greetings_opt_out = false, updated_at = $2 WHERE id = ANY($1::uuid[])", [ids, at]);
}
