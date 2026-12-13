import type { Queryable } from "../../config/pg.js";
import { numberOf } from "./numbers.js";

/**
 * Numbers that get no messages of any kind: custom messages, holiday greetings or birthday greetings.
 * A number is opted out when it's on the list, or belongs to a customer whose old greetings switch
 * is off. Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2.
 */

export type OptOutReason = "whatsapp-block" | "replied-stop" | "office";

/*
 * A reply asks to stop when, with greetings, "please" and "thanks" set aside, that's all it says:
 * a word like "הסר" or "stop", maybe after "I'd like to" and before "me" or "from the list"; "take
 * me off"; "don't send me"; or "not interested in getting messages". A reply with anything else in
 * it ("תסירו אותי מהטיסה", "אל תסירו אותי", "לא מעוניין") is left to a person.
 */

/** Greetings, please and thanks: set aside wherever they are. */
const FILLER = new Set(["בבקשה", "נא", "תודה", "ותודה", "רבה", "שלום", "היי", "הי", "אפשר", "please", "pls", "plz", "kindly", "thanks", "thank", "you", "thx", "hi", "hello", "hey", "ok", "okay"]);
/** Words that can lead up to the request: "I'd like to", "אשמח ש". */
const LEAD_IN = new Set(["אני", "אנחנו", "רוצה", "רוצים", "רציתי", "מבקש", "מבקשת", "מבקשים", "אבקש", "אשמח", "נשמח", "אודה", "i", "we", "want", "would", "like", "d", "wish", "to", "can", "could", "will", "just"]);
/** A request on its own: remove, stop, unsubscribe. */
const STOP = new Set([
  "הסר", "הסרה", "להסרה", "להסיר", "הסירו", "הסירי", "תסיר", "תסירו", "תסירי", "שתסיר", "שתסירו", "שתסירי",
  "תפסיק", "תפסיקו", "תפסיקי", "הפסיקו", "הפסיקי", "להפסיק", "שתפסיק", "שתפסיקו", "שתפסיקי",
  "stop", "unsubscribe", "unsub", "remove", "optout",
]);
/** "Take off" and "take out": only with "me" right after. */
const TAKE_OFF = new Set([
  "תוריד", "תורידו", "תורידי", "הורידו", "הורידי", "להוריד", "שתוריד", "שתורידו", "שתורידי",
  "תוציא", "תוציאו", "תוציאי", "הוציאו", "הוציאי", "להוציא", "שתוציא", "שתוציאו", "שתוציאי", "take",
]);
const ME = new Set(["אותי", "אותנו", "me", "us"]);
/** "Don't send" and "not interested in getting": only right after a "not". */
const NOT = new Set(["אל", "לא", "dont", "never"]);
const SEND = new Set(["תשלח", "תשלחו", "תשלחי", "לשלוח", "send", "message", "text", "contact", "write", "email"]);
const WANT = new Set(["מעוניין", "מעוניינת", "מעוניינים", "מעוניינות", "רוצה", "רוצים", "want"]);
const GET = new Set(["לקבל", "בקבלת", "receive", "get"]);
const MESSAGES = new Set(["הודעות", "בהודעות", "ההודעות", "פרסומות", "בפרסומות", "messages", "texts", "ads"]);
/** What may follow the request: whom, from what, and "any more". */
const TAIL = new Set([
  ...MESSAGES,
  "אותי", "אותנו", "את", "המספר", "מספר", "שלי", "שלנו", "עצמי", "מהרשימה", "מרשימה", "מהרשימות", "מרשימת", "התפוצה", "הדיוור",
  "מהתפוצה", "מהדיוור", "מההודעות", "מהקבוצה", "מהוואטסאפ", "מהווטסאפ", "מהפרסומות", "שלכם", "לי", "לנו", "אליי", "אלי",
  "יותר", "עוד", "שוב", "כאלה", "כאלו", "לשלוח", "לקבל", "מכם", "ממכם", "עם",
  "me", "us", "from", "the", "your", "this", "these", "those", "list", "mailing", "group", "message", "sending", "messaging",
  "texting", "receiving", "getting", "it", "that", "now", "anymore", "any", "more", "all", "off", "again", "of", "them",
]);

/** The reply's words, in lower case, with Hebrew points and the filler set aside. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/\b(?:do\s+not|don['’]?t)\b/g, " dont ")
    .replace(/\bopt[\s-]*out\b/g, " optout ")
    .split(/[^\p{L}]+/u)
    .filter((word) => word !== "" && !FILLER.has(word));
}

/** The request that starts at `at`: where it ends, and whether the words after it must name messages. */
function requestAt(words: readonly string[], at: number): { end: number; namesMessages: boolean } | null {
  const word = words[at] ?? "";
  if (STOP.has(word)) return { end: at + 1, namesMessages: false };
  if (TAKE_OFF.has(word)) return ME.has(words[at + 1] ?? "") ? { end: at + 2, namesMessages: false } : null;
  if (!NOT.has(word)) return null;
  if (SEND.has(words[at + 1] ?? "")) return { end: at + 2, namesMessages: false };
  if (!WANT.has(words[at + 1] ?? "")) return null;
  let end = at + 2;
  if (words[end] === "to") end += 1;
  // "Not interested in getting" is a request; "not interested" alone may be about one trip.
  if (GET.has(words[end] ?? "")) return { end: end + 1, namesMessages: false };
  return { end, namesMessages: true };
}

/** Whether a reply asks to get no more messages: "הסר", "תסירו אותי בבקשה", "אל תשלחו לי יותר", "stop". */
export function asksToStop(text: string | null | undefined): boolean {
  if (!text) return false;
  const words = wordsOf(text);
  let at = 0;
  while (at < words.length && LEAD_IN.has(words[at] ?? "")) at += 1;
  const request = requestAt(words, at);
  if (!request) return false;
  const rest = words.slice(request.end);
  if (!rest.every((word) => TAIL.has(word) || STOP.has(word))) return false;
  return !request.namesMessages || rest.some((word) => MESSAGES.has(word));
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
