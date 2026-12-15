import type { Queryable } from "../../config/pg.js";
import { isMessageable, numberOf } from "./numbers.js";
import { optedOutNumbers } from "./opt-outs.js";

/**
 * Who a custom message goes to: any mix of all customers, trips and groups, leads by status, and
 * people picked by hand, turned into one recipient per number. The editor's live count and the
 * queue both use it. Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 2.
 */

/** The board's columns. Archived and removed leads never get a message. */
export const LEAD_STATUSES = ["new", "no-answer", "talking", "details-sent", "registered", "not-relevant"] as const;
export type AudienceLeadStatus = (typeof LEAD_STATUSES)[number];

export interface Audience {
  allCustomers: boolean;
  groupIds: string[];
  leadStatuses: AudienceLeadStatus[];
  customerIds: string[];
  leadIds: string[];
}

export const EMPTY_AUDIENCE: Audience = { allCustomers: false, groupIds: [], leadStatuses: [], customerIds: [], leadIds: [] };

export function isEmptyAudience(audience: Audience): boolean {
  return (
    !audience.allCustomers &&
    audience.groupIds.length === 0 &&
    audience.leadStatuses.length === 0 &&
    audience.customerIds.length === 0 &&
    audience.leadIds.length === 0
  );
}

/** The group when the audience is one trip or group and nothing else: only then can {שם הקבוצה} be filled. */
export function singleGroupId(audience: Audience): string | null {
  const onlyGroups = !audience.allCustomers && audience.leadStatuses.length === 0 && audience.customerIds.length === 0 && audience.leadIds.length === 0;
  return onlyGroups && audience.groupIds.length === 1 ? audience.groupIds[0]! : null;
}

export interface Recipient {
  /** Digits with the country code. */
  phone: string;
  firstName: string | null;
  /** The customer card the number belongs to (a family's oldest card), or null for a lead only. */
  customerId: string | null;
  /** The lead it came from, when it came from one. */
  leadId: string | null;
}

export interface LeftOut {
  /** No phone, or a number a message can't go to. */
  noPhone: number;
  optedOut: number;
  /** The text uses {שם פרטי} and there's no first name. */
  noFirstName: number;
  /** Already on the list: a lead who is also a customer, a customer in two groups, someone picked twice. */
  duplicates: number;
}

export interface ResolvedAudience {
  recipients: Recipient[];
  leftOut: LeftOut;
}

/** The first word of a lead's name that has a letter in it. */
export function firstWordName(name: string): string | null {
  return name.trim().split(/\s+/).find((word) => /\p{L}/u.test(word)) ?? null;
}

interface Candidate {
  phone: string | null;
  firstName: string | null;
  leadId: string | null;
}

/** Customers first (oldest card first), then leads (oldest first): one recipient per number. */
export async function resolveAudience(db: Queryable, audience: Audience, options: { needsFirstName: boolean }): Promise<ResolvedAudience> {
  // Every number's owner: the oldest customer card with it, whoever the audience picked.
  const { rows: cards } = await db.query<{ id: string; first_name: string; phone: string }>(
    "SELECT id, first_name, phone FROM customers WHERE phone IS NOT NULL ORDER BY created_at, id",
  );
  const owners = new Map<string, { id: string; firstName: string | null }>();
  for (const card of cards) {
    const number = numberOf(card.phone);
    if (number && !owners.has(number)) owners.set(number, { id: card.id, firstName: card.first_name.trim() || null });
  }

  const { rows: customers } = await db.query<{ id: string; first_name: string; phone: string | null }>(
    `SELECT c.id, c.first_name, c.phone FROM customers c
     WHERE $1::boolean
        OR c.id = ANY($3::uuid[])
        OR EXISTS (SELECT 1 FROM group_members gm JOIN groups g ON g.id = gm.group_id
                   WHERE gm.customer_id = c.id AND g.removed_at IS NULL AND gm.group_id = ANY($2::uuid[]))
     ORDER BY c.created_at, c.id`,
    [audience.allCustomers, audience.groupIds, audience.customerIds],
  );
  // A lead known only on Instagram has no phone: she is counted under noPhone below, like a customer card without one.
  const { rows: leads } = await db.query<{ id: string; name: string; phone: string | null }>(
    `SELECT l.id, l.name, l.phone FROM leads l
     WHERE NOT l.archived AND l.removed_at IS NULL AND (l.status = ANY($1::text[]) OR l.id = ANY($2::uuid[]))
     ORDER BY l.created_at, l.id`,
    [audience.leadStatuses, audience.leadIds],
  );

  const candidates: Candidate[] = [
    ...customers.map((row) => ({ phone: row.phone, firstName: row.first_name.trim() || null, leadId: null })),
    ...leads.map((row) => ({ phone: row.phone, firstName: firstWordName(row.name), leadId: row.id })),
  ];
  const optedOut = await optedOutNumbers(db);
  const seen = new Set<string>();
  const recipients: Recipient[] = [];
  const leftOut: LeftOut = { noPhone: 0, optedOut: 0, noFirstName: 0, duplicates: 0 };
  for (const candidate of candidates) {
    const number = numberOf(candidate.phone);
    if (!number || !isMessageable(number)) {
      leftOut.noPhone += 1;
      continue;
    }
    if (seen.has(number)) {
      leftOut.duplicates += 1;
      continue;
    }
    seen.add(number);
    if (optedOut.has(number)) {
      leftOut.optedOut += 1;
      continue;
    }
    const owner = owners.get(number);
    const firstName = owner ? owner.firstName : candidate.firstName;
    if (options.needsFirstName && !firstName) {
      leftOut.noFirstName += 1;
      continue;
    }
    recipients.push({ phone: number, firstName, customerId: owner?.id ?? null, leadId: candidate.leadId });
  }
  return { recipients, leftOut };
}
