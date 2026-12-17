import { daysBetween } from "../lib/clock";
import type {
  AccessLevel,
  Audience,
  Customer,
  Lead,
  LeadStatus,
  MediaKind,
  MediaType,
  MessageAudience,
  PermissionMatrix,
  SendRate,
  StaffAccess,
  StaffUser,
} from "./types";

/**
 * The signed-in person's level in each area, as the server enforces it: their role's row in the role table, and
 * passports only with their own passport access.
 */
export function accessFor(matrix: PermissionMatrix, user: Pick<StaffUser, "role" | "passportAccess">): StaffAccess {
  const access = Object.fromEntries(matrix.map((row) => [row.area, row.access[user.role]])) as StaffAccess;
  if (!user.passportAccess) access.passports = "none";
  return access;
}

const RANK: Record<AccessLevel, number> = { none: 0, view: 1, full: 2 };

export function atLeast(level: AccessLevel, needed: "view" | "full"): boolean {
  return RANK[level] >= RANK[needed];
}

/** Passports that expire within this many days (about six months) are flagged. */
export const EXPIRING_WITHIN_DAYS = 183;

/** The pipeline: leads that are not archived and not marked irrelevant. */
export function isOpenLead(lead: Lead): boolean {
  return !lead.archived && lead.status !== "not-relevant";
}

/** A passport expiring (YYYY-MM-DD) within EXPIRING_WITHIN_DAYS of `reference` is flagged as expiring soon. */
export function passportExpiresSoon(expiryDate: string, reference: Date): boolean {
  return daysBetween(reference, new Date(expiryDate)) <= EXPIRING_WITHIN_DAYS;
}

/** Minutes to send to `recipients` at `rate`: 412 at 50 every 10 minutes takes 90. */
export function estimateSendMinutes(recipients: number, rate: SendRate): number {
  return Math.ceil(recipients / rate.messages) * rate.everyMinutes;
}

/** Whether a greeting to `audience` reaches the customer. */
export function inAudience(customer: Pick<Customer, "groupIds">, audience: Pick<Audience, "kind" | "groupIds">): boolean {
  return audience.kind === "all" || customer.groupIds.some((groupId) => audience.groupIds.includes(groupId));
}

// ---- Custom messages: what the server checks too ----

/** The lead stages a message can go to, in the board's order. */
export const LEAD_STATUSES: readonly LeadStatus[] = ["new", "no-answer", "talking", "details-sent", "registered", "not-relevant"];

/** A message's title, as the server takes it. */
export const MESSAGE_TITLE_LIMIT = 80;

/** A message's text, as the server's READY_TEXT_LIMIT: it goes into a ready template, whose whole body WhatsApp caps at 1,024 characters. */
export const MESSAGE_TEXT_LIMIT = 800;

/**
 * The text as it goes into the ready template's slot, the way the server's readyText makes it: WhatsApp takes no line
 * breaks there, so line breaks and tabs become one space, runs of four or more spaces become three, and the ends go.
 */
export function readyText(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim();
}

export const EMPTY_AUDIENCE: MessageAudience = { allCustomers: false, groupIds: [], leadStatuses: [], customerIds: [], leadIds: [] };

const idsOf = (ids: readonly string[]) => [...new Set(ids.map((id) => id.toLowerCase()))].sort();

/** The audience as the server keeps it: ids lowercase, each once and sorted, and the same for the lead stages. Drops `groups`. */
export function normalizeAudience(audience: MessageAudience): MessageAudience {
  return {
    allCustomers: audience.allCustomers,
    groupIds: idsOf(audience.groupIds),
    leadStatuses: [...new Set(audience.leadStatuses)].sort(),
    customerIds: idsOf(audience.customerIds),
    leadIds: idsOf(audience.leadIds),
  };
}

/** Whether two audiences pick the same people. */
export function sameAudience(a: MessageAudience, b: MessageAudience): boolean {
  return JSON.stringify(normalizeAudience(a)) === JSON.stringify(normalizeAudience(b));
}

/** Nobody chosen yet. */
export function isEmptyAudience(audience: MessageAudience): boolean {
  return (
    !audience.allCustomers &&
    audience.groupIds.length === 0 &&
    audience.leadStatuses.length === 0 &&
    audience.customerIds.length === 0 &&
    audience.leadIds.length === 0
  );
}

/** The one trip or group the audience is, with nobody else; null otherwise. {שם הקבוצה} needs it. */
export function singleGroupId(audience: MessageAudience): string | null {
  const groupsOnly = !audience.allCustomers && audience.leadStatuses.length === 0 && audience.customerIds.length === 0 && audience.leadIds.length === 0;
  return groupsOnly && audience.groupIds.length === 1 ? audience.groupIds[0] : null;
}

/** About how many days sending to `recipients` takes at `dailyLimit` different numbers a day: 251 at 250 takes 2. */
export function estimateSendDays(recipients: number, dailyLimit: number): number {
  return Math.ceil(recipients / Math.max(1, dailyLimit));
}

const MB = 1024 * 1024;

/** The files a message can carry, and how big each may be (WhatsApp's limits). */
export const MEDIA_TYPES: Record<MediaType, { kind: MediaKind; maxBytes: number }> = {
  "image/jpeg": { kind: "image", maxBytes: 5 * MB },
  "image/png": { kind: "image", maxBytes: 5 * MB },
  "video/mp4": { kind: "video", maxBytes: 16 * MB },
  "application/pdf": { kind: "document", maxBytes: 16 * MB },
};

export function isMediaType(type: string): type is MediaType {
  return Object.hasOwn(MEDIA_TYPES, type);
}

/** Why a file can't be attached: its type, it's empty, or it's too big. */
export type FileProblem = "type" | "empty" | "size";

/** What's wrong with a file before it goes up; null when nothing is. The server checks its first bytes too. */
export function fileProblem(file: { type: string; size: number }): FileProblem | null {
  const type = file.type;
  if (!isMediaType(type)) return "type";
  if (file.size === 0) return "empty";
  return file.size > MEDIA_TYPES[type].maxBytes ? "size" : null;
}

/** The first word with a letter in a lead's name: how a message greets a lead without a customer card. */
export function firstWordName(name: string): string | null {
  return name.trim().split(/\s+/).find((word) => /\p{L}/u.test(word)) ?? null;
}
