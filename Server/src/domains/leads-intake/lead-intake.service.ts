import type { Db, Queryable } from "../../config/pg.js";
import { logger } from "../../config/logger.js";
import { crmDatabase } from "../../db/startup.js";
import { ValidationError } from "../../lib/errors.js";
import { israelDay } from "../../lib/israel-time.js";
import { normalizePhone } from "../monday-copy/monday-copy.mapping.js";
import { addLastMessage } from "./last-messages.js";
import { joinInstagramLead, joinsLeadWithHerNumber } from "./lead-intake.merge.js";
import {
  addAutoNote,
  addCallNote,
  insertLead,
  intakeTransaction,
  lockIntakeKeys,
  lockLiveLeadByInstagramId,
  lockLiveLeadByPhone,
  lockLiveLeadsByPhone,
  usernameKey,
  type IntakeLead,
} from "./lead-intake.repository.js";
import { queueIntake } from "./lead-intake.retry-list.js";
import {
  callHeader,
  clipNote,
  extraPhoneNote,
  nameRank,
  NO_SUMMARY,
  PLACEHOLDER_NAME,
  readablePhone,
  returningNote,
} from "./lead-intake.text.js";
import type {
  CallInput,
  IntakeService,
  IntakeSource,
  ReceiveLeadInput,
  ReceiveLeadResult,
  RecordCallResult,
} from "./lead-intake.types.js";
import { welcomeLater } from "./lead-intake.welcome.js";

/**
 * The one way into the CRM's leads (spec 2026-12-14, part 2). Every source finds or adds the person here, and nothing
 * here calls the outside board. If the database fails, the arrival goes on the retry list and the caller carries on.
 */

/** An arrival, cleaned: trimmed texts, the phone as stored, the username without "@". */
interface Arrival {
  source: IntakeSource;
  name: string | null;
  phone: string | null;
  email: string | null;
  service: IntakeService | null;
  instagramId: string | null;
  username: string | null;
  message: string | null;
  note: string | null;
  arrivedAt: Date;
  inquiry: boolean;
  quiet: boolean;
}

interface Saved {
  leadId: string;
  created: boolean;
  /** Set when the Uman welcome should be checked once the save is committed. */
  welcome: { phone: string; mondayItemId: string | null } | null;
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toArrival(input: ReceiveLeadInput): Arrival {
  const phone = input.phone ? normalizePhone(input.phone) : null;
  const instagramId = cleanText(input.instagram?.id);
  if (!phone && !instagramId) throw new ValidationError("A lead needs a phone or an Instagram id");
  return {
    source: input.source,
    name: cleanText(input.name),
    phone,
    email: cleanText(input.email),
    service: input.service ?? null,
    instagramId,
    username: cleanText(cleanText(input.instagram?.username)?.replace(/^@/, "")),
    message: cleanText(input.message),
    note: cleanText(input.note),
    arrivedAt: input.arrivedAt ?? new Date(),
    inquiry: input.inquiry ?? false,
    quiet: input.quiet ?? false,
  };
}

/** Finds or adds her. A database failure saves the arrival for the retry worker and answers { queued: true }. */
export async function receiveLead(input: ReceiveLeadInput, opts?: { db?: Db }): Promise<ReceiveLeadResult> {
  const arrival = toArrival(input);
  const payload: ReceiveLeadInput = { ...input, arrivedAt: arrival.arrivedAt };
  const db = opts?.db ?? (await crmDatabase());
  if (!db) {
    queueIntake("receive", payload, "CRM database unreachable");
    return { queued: true };
  }
  try {
    const { leadId, created } = await saveArrival(db, arrival);
    return { queued: false, leadId, created };
  } catch (error) {
    queueIntake("receive", payload, errorText(error));
    return { queued: true };
  }
}

/** The same save for the retry worker. It throws instead of queueing. */
export async function saveReceivedLead(db: Db, input: ReceiveLeadInput): Promise<{ leadId: string; created: boolean }> {
  return saveArrival(db, toArrival(input));
}

/**
 * Several arrivals of one person, oldest first, saved in one transaction: all of them or none (the carry-over's held
 * lead, her first message and then each later one). Answers for the first. It throws instead of queueing.
 */
export async function saveReceivedLeadsTogether(db: Db, inputs: ReceiveLeadInput[]): Promise<{ leadId: string; created: boolean }> {
  const arrivals = inputs.map(toArrival);
  if (arrivals.length === 0) throw new ValidationError("Nothing to save");
  return (await saveArrivals(db, arrivals))[0];
}

async function saveArrival(db: Db, arrival: Arrival): Promise<{ leadId: string; created: boolean }> {
  return (await saveArrivals(db, [arrival]))[0];
}

async function saveArrivals(db: Db, arrivals: Arrival[]): Promise<Array<{ leadId: string; created: boolean }>> {
  const saved = await intakeTransaction(db, async (tx) => {
    const each: Saved[] = [];
    for (const arrival of arrivals) each.push(await findOrAdd(tx, arrival));
    return each;
  });
  return saved.map((one, i) => {
    const arrival = arrivals[i];
    logger.info({ source: arrival.source, leadId: one.leadId, created: one.created }, "Lead received");
    if (one.welcome && !arrival.quiet) welcomeLater({ leadId: one.leadId, ...one.welcome });
    return { leadId: one.leadId, created: one.created };
  });
}

function lockKeys(arrival: Arrival): string[] {
  const keys: string[] = [];
  if (arrival.instagramId) keys.push(`lead-ig:${arrival.instagramId}`);
  if (arrival.username) keys.push(`lead-ig:${usernameKey(arrival.username)}`);
  if (arrival.phone) keys.push(`lead-phone:${arrival.phone}`);
  return keys;
}

async function findOrAdd(tx: Queryable, arrival: Arrival): Promise<Saved> {
  await lockIntakeKeys(tx, lockKeys(arrival));
  const byInstagram = await findByInstagram(tx, arrival);
  const onHerPhone = arrival.phone ? await lockLiveLeadsByPhone(tx, arrival.phone) : [];
  const byPhone = onHerPhone[0] ?? null;
  if (byInstagram) {
    // Her number is on exactly one other lead: one person, one lead (lead-intake.merge.ts).
    const others = onHerPhone.filter((lead) => lead.id !== byInstagram.id);
    if (others.length === 1 && joinsLeadWithHerNumber(byInstagram, others[0], arrival.username)) {
      return updateFound(tx, await joinInstagramLead(tx, byInstagram, others[0]), arrival, false);
    }
  }
  const lead = byInstagram ?? byPhone;
  if (!lead) return addNew(tx, arrival);
  return updateFound(tx, lead, arrival, byPhone !== null && byPhone.id !== lead.id);
}

/** By her Instagram id, else by the stand-in of a lead added by hand with her username. */
async function findByInstagram(tx: Queryable, arrival: Arrival): Promise<IntakeLead | null> {
  if (!arrival.instagramId) return null;
  const byId = await lockLiveLeadByInstagramId(tx, arrival.instagramId);
  if (byId || !arrival.username) return byId;
  return lockLiveLeadByInstagramId(tx, usernameKey(arrival.username));
}

async function addNew(tx: Queryable, arrival: Arrival): Promise<Saved> {
  const leadId = await insertLead(tx, {
    source: arrival.source,
    name: arrival.name ?? arrival.username ?? (arrival.phone ? readablePhone(arrival.phone) : PLACEHOLDER_NAME),
    phone: arrival.phone,
    email: arrival.email,
    service: arrival.service,
    instagramId: arrival.instagramId,
    instagramUsername: arrival.username,
    lastMessage: arrival.message ? addLastMessage(null, arrival.message) : null,
    arrivedAt: arrival.arrivedAt,
  });
  if (arrival.note) await addAutoNote(tx, leadId, arrival.note);
  const welcome = arrival.service === "uman" && arrival.phone ? { phone: arrival.phone, mondayItemId: null } : null;
  return { leadId, created: true, welcome };
}

/**
 * An inquiry that arrives less than an hour after her lead was made, or before it (a retry, a late forms-sheet row), is
 * the same first inquiry coming in by another way, such as a DM and then the form: no "פנתה שוב" for it.
 */
const SAME_INQUIRY_MS = 60 * 60_000;

function comesBack(lead: IntakeLead, arrival: Arrival): boolean {
  return arrival.inquiry && arrival.arrivedAt.getTime() - lead.created_at.getTime() >= SAME_INQUIRY_MS;
}

/**
 * Fills only her empty fields. Her status never changes, and she comes out of the archive. A different number is noted
 * as an extra one, including a number that belongs to another lead.
 */
async function updateFound(tx: Queryable, lead: IntakeLead, arrival: Arrival, phoneOnAnotherLead: boolean): Promise<Saved> {
  const username = lead.instagram_username ?? arrival.username;
  const offeredName = arrival.name ?? arrival.username;
  const name = offeredName && nameRank(offeredName, username) > nameRank(lead.name, username) ? offeredName : lead.name;
  const gainsPhone = lead.phone === null && arrival.phone !== null && !phoneOnAnotherLead;
  const phone = gainsPhone ? arrival.phone : lead.phone;
  const gainsService = lead.service === null && arrival.service !== null;
  const service = lead.service ?? arrival.service;
  const takesInstagramId =
    arrival.instagramId !== null &&
    (lead.instagram_id === null || (arrival.username !== null && lead.instagram_id === usernameKey(arrival.username)));
  await tx.query(
    `UPDATE leads SET name = $2, phone = $3, email = $4, service = $5, instagram_id = $6, instagram_username = $7,
            last_message = $8, archived = false, updated_at = now()
     WHERE id = $1`,
    [
      lead.id,
      name,
      phone,
      lead.email ?? arrival.email,
      service,
      takesInstagramId ? arrival.instagramId : lead.instagram_id,
      username,
      arrival.message ? addLastMessage(lead.last_message, arrival.message) : lead.last_message,
    ],
  );
  if (arrival.phone && arrival.phone !== phone) await addAutoNote(tx, lead.id, extraPhoneNote(arrival.phone));
  if (arrival.note) await addAutoNote(tx, lead.id, arrival.note);
  if (comesBack(lead, arrival)) await addAutoNote(tx, lead.id, returningNote(arrival.source));
  const welcome = service === "uman" && phone && (gainsPhone || gainsService) ? { phone, mondayItemId: lead.monday_item_id } : null;
  return { leadId: lead.id, created: false, welcome };
}

/**
 * Counts her call: calls + 1, the last call's Israel day, and she moves to the top. An answered call also gets its own
 * note. A call already noted is not counted again, so replaying a call is safe. Unknown numbers give null.
 */
export async function saveCall(db: Db, call: CallInput): Promise<string | null> {
  const phone = normalizePhone(call.phone);
  if (!phone) return null;
  const leadId = await intakeTransaction(db, async (tx) => {
    await lockIntakeKeys(tx, [`lead-phone:${phone}`]);
    const lead = await lockLiveLeadByPhone(tx, phone);
    if (!lead) return null;
    if (call.answered && !(await addCallNote(tx, lead.id, call.callId, callHeader(call), call.at))) return lead.id;
    await tx.query(
      "UPDATE leads SET calls = calls + 1, last_call_on = GREATEST(last_call_on, $2::date), updated_at = now() WHERE id = $1",
      [lead.id, israelDay(call.at)],
    );
    return lead.id;
  });
  if (leadId) logger.info({ callId: call.callId, leadId }, "Call recorded");
  return leadId;
}

/** Records a call on her lead. A database failure saves the call for the retry worker and answers { queued: true }. */
export async function recordCall(call: CallInput, opts?: { db?: Db }): Promise<RecordCallResult> {
  const db = opts?.db ?? (await crmDatabase());
  if (!db) {
    queueIntake("call", call, "CRM database unreachable");
    return { queued: true };
  }
  try {
    return { queued: false, leadId: await saveCall(db, call) };
  } catch (error) {
    queueIntake("call", call, errorText(error));
    return { queued: true };
  }
}

async function requireDb(opts?: { db?: Db }): Promise<Db> {
  const db = opts?.db ?? (await crmDatabase());
  if (!db) throw new Error("CRM database unreachable");
  return db;
}

/** The AI summary under the call's header line, after a blank line, cut to the notes' limit. No note: nothing. */
export async function addCallSummary(callId: string, summary: string, opts?: { db?: Db }): Promise<void> {
  const body = summary.trim();
  if (!body) return;
  const db = await requireDb(opts);
  await intakeTransaction(db, async (tx) => {
    const { rows } = await tx.query<{ id: string; text: string }>("SELECT id, text FROM lead_notes WHERE call_id = $1 FOR UPDATE", [
      callId,
    ]);
    const note = rows[0];
    if (!note) return;
    const header = note.text.split("\n")[0];
    await tx.query("UPDATE lead_notes SET text = $2 WHERE id = $1", [note.id, clipNote(`${header}\n\n${body}`)]);
  });
}

/** After 7 days without a summary: "(ללא סיכום)" under the header. A note that already has a summary is left alone. */
export async function markCallSummaryMissing(callId: string, opts?: { db?: Db }): Promise<void> {
  const db = await requireDb(opts);
  await intakeTransaction(db, (tx) =>
    tx.query("UPDATE lead_notes SET text = text || $2 WHERE call_id = $1 AND strpos(text, $3) = 0", [
      callId,
      `\n\n${NO_SUMMARY}`,
      "\n\n",
    ]),
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether her lead still exists (archived counts). An id that isn't a lead id is not one. null: the CRM can't be reached. */
export async function leadIsLive(leadId: string, opts?: { db?: Db }): Promise<boolean | null> {
  if (!UUID.test(leadId)) return false;
  try {
    const db = opts?.db ?? (await crmDatabase());
    if (!db) return null;
    const { rows } = await db.query("SELECT 1 FROM leads WHERE id = $1 AND removed_at IS NULL", [leadId]);
    return rows.length > 0;
  } catch (err) {
    logger.warn({ err }, "Lead check failed — the CRM couldn't be reached");
    return null;
  }
}

/**
 * Whether a lead with this Instagram id is in the leads: not removed and not archived. null: the CRM can't be reached.
 * (An Instagram comment inside the 7 days goes onto her lead only when it is active: meta.comment.crm.ts.)
 */
export async function instagramLeadIsActive(instagramId: string, opts?: { db?: Db }): Promise<boolean | null> {
  try {
    const db = opts?.db ?? (await crmDatabase());
    if (!db) return null;
    const { rows } = await db.query(
      "SELECT 1 FROM leads WHERE instagram_id = $1 AND removed_at IS NULL AND NOT archived LIMIT 1",
      [instagramId],
    );
    return rows.length > 0;
  } catch (err) {
    logger.warn({ err }, "Instagram lead check failed — the CRM couldn't be reached");
    return null;
  }
}

/**
 * Whether one of her numbers is a customer's in a flight group that starts today or later (Israel day). Without a number
 * it can't match. null: the CRM can't be reached.
 */
export async function isBookedCustomer(phones: string[], opts?: { db?: Db }): Promise<boolean | null> {
  const numbers = [...new Set(phones.map((phone) => normalizePhone(phone)).filter((phone): phone is string => phone !== null))];
  if (numbers.length === 0) return false;
  try {
    const db = opts?.db ?? (await crmDatabase());
    if (!db) return null;
    const { rows } = await db.query(
      `SELECT 1 FROM customers c
       JOIN group_members m ON m.customer_id = c.id
       JOIN groups g ON g.id = m.group_id
       WHERE c.phone = ANY($1::text[]) AND g.kind = 'flight' AND g.removed_at IS NULL AND g.starts_on >= $2::date
       LIMIT 1`,
      [numbers, israelDay(new Date())],
    );
    return rows.length > 0;
  } catch (err) {
    logger.warn({ err }, "Booked-customer check failed — the CRM couldn't be reached");
    return null;
  }
}
