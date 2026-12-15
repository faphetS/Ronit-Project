import { ApiError } from "../../data/http/client";
import { NotFoundError } from "../../data/services";
import type { GroupSummary, Lead, LeadService, LeadStatus, SettableLeadStatus } from "../../data/types";
import { isoDay } from "../../lib/clock";
import { formatPhone } from "../../lib/format";
import type { StatusTone } from "../../ui/StatusTag";

export type BoardColumnKey = "new" | "working" | "no-answer" | "registered";

/**
 * The board's open columns, in order, and the statuses each holds: "talking" and "details-sent" share one
 * column, told apart by a tag on the card. The not-relevant leads sit folded at the end.
 */
export const BOARD_COLUMNS: ReadonlyArray<{ key: BoardColumnKey; statuses: readonly LeadStatus[] }> = [
  { key: "new", statuses: ["new"] },
  { key: "working", statuses: ["talking", "details-sent"] },
  { key: "no-answer", statuses: ["no-answer"] },
  { key: "registered", statuses: ["registered"] },
];

/** Where a card can be dropped: an open column, or the folded not-relevant one. */
export type DropTarget = BoardColumnKey | "not-relevant";

/** The leads in each column. */
export type Board = Record<DropTarget, Lead[]>;

/** The status a column gives a lead dropped on it (In progress gives "in talks"), in board order. */
const DROP_STATUS: Record<DropTarget, SettableLeadStatus> = {
  new: "new",
  working: "talking",
  "no-answer": "no-answer",
  registered: "registered",
  "not-relevant": "not-relevant",
};

/** The status menu's choices: the board's five columns, in order. */
export const STATUS_CHOICES: ReadonlyArray<{ target: DropTarget; status: SettableLeadStatus }> = (Object.keys(DROP_STATUS) as DropTarget[]).map(
  (target) => ({ target, status: DROP_STATUS[target] }),
);

/** The column a status sits in. "Details sent" shares In progress with "in talks". */
export function columnOf(status: LeadStatus): DropTarget {
  return BOARD_COLUMNS.find((column) => column.statuses.includes(status))?.key ?? "not-relevant";
}

/** The status a drop on `target` gives the lead, or null when the lead already sits there. */
export function statusForDrop(lead: Pick<Lead, "status">, target: DropTarget): SettableLeadStatus | null {
  return columnOf(lead.status) === target ? null : DROP_STATUS[target];
}

const DROP_TARGETS = new Set<string>(Object.keys(DROP_STATUS));

export function isDropTarget(id: string): id is DropTarget {
  return DROP_TARGETS.has(id);
}

/**
 * The open and not-relevant lists as one board: each lead once, in the column its status says. A lead whose status
 * just changed can still sit in its old list until the lists refresh; it shows in its new column all the same.
 */
export function boardLeads(open: Lead[], closed: Lead[]): Board {
  const board: Board = { new: [], working: [], "no-answer": [], registered: [], "not-relevant": [] };
  const seen = new Set<string>();
  for (const lead of [...open, ...closed]) {
    if (seen.has(lead.id)) continue;
    seen.add(lead.id);
    board[columnOf(lead.status)].push(lead);
  }
  return board;
}

/** What a drop asks for: the lead and its new status, or null when nothing changes. */
export function moveFor(board: Board, leadId: string, overId: string | null): { lead: Lead; status: SettableLeadStatus } | null {
  if (!overId || !isDropTarget(overId)) return null;
  const lead = Object.values(board)
    .flat()
    .find((entry) => entry.id === leadId);
  const status = lead ? statusForDrop(lead, overId) : null;
  return lead && status ? { lead, status } : null;
}

export type StatusChangeProblem = "gone" | "no-access" | "failed";

/** Why a status change didn't go through, for the toast: the lead left the board, no access, or anything else. */
export function statusChangeProblem(error: unknown): StatusChangeProblem {
  if (error instanceof NotFoundError) return "gone";
  if (error instanceof ApiError && error.status === 403) return "no-access";
  return "failed";
}

/** The day a lead came in, YYYY-MM-DD in Israel: Monday's "תאריך פנייה", or else the day its row was made. */
export function arrivedOn(lead: Lead): string {
  return lead.inquiryOn ?? isoDay(new Date(lead.createdAt));
}

/** Each status's dot on a StatusTag. */
export const STATUS_TONE: Record<LeadStatus, StatusTone> = {
  new: "new",
  "no-answer": "warning",
  talking: "talking",
  "details-sent": "sent",
  registered: "registered",
  "not-relevant": "irrelevant",
};


/** Leads of one service. `service` is null for leads that didn't say. */
export interface ServiceLeads {
  key: string;
  service: LeadService | null;
  leads: Lead[];
}

const SERVICE_ORDER: ReadonlyArray<LeadService | null> = ["uman", "challah", null];

/** Leads grouped by what they asked about (Monday doesn't say which trip): Uman, then challah, then the rest. */
export function groupByService(leads: Lead[]): ServiceLeads[] {
  return SERVICE_ORDER.map((service) => ({ key: service ?? "none", service, leads: leads.filter((lead) => lead.service === service) })).filter(
    (group) => group.leads.length > 0,
  );
}

/** The letter in a person's avatar: "י" for יעל פרץ. */
export function initialOf(name: string): string {
  return Array.from(name.trim())[0] ?? "";
}

/** Staff are named by first name on these screens, as on the board: "רונית", "מורן". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** "0542212219" becomes "972542212219". */
function internationalNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.startsWith("0") ? `972${digits.slice(1)}` : digits;
}

export const whatsappHref = (phone: string): string => `https://wa.me/${internationalNumber(phone)}`;
export const telHref = (phone: string): string => `tel:+${internationalNumber(phone)}`;

/** How to reach a lead, in one line: her phone, or "@username" when she has only Instagram; "" with neither. */
export function contactLine(lead: Pick<Lead, "phone" | "instagramUsername">): string {
  if (lead.phone) return formatPhone(lead.phone);
  return lead.instagramUsername ? `@${lead.instagramUsername}` : "";
}

/** Her profile on Instagram, for a lead who wrote only there. */
export const instagramHref = (username: string): string => `https://instagram.com/${encodeURIComponent(username)}`;

/** After the side panel closes, focus goes back to the lead's link in the table or on the board. */
export function focusLeadLink(id: string): void {
  window.requestAnimationFrame(() => {
    const path = `/leads/${encodeURIComponent(id)}`;
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("main a[href]"));
    links.find((link) => link.pathname === path)?.focus();
  });
}

/** A flight or event still ahead: one that starts today or later, or a flight that left and isn't back yet. */
export interface TripAhead {
  group: GroupSummary;
  /** The flight left and isn't back yet. */
  underWay: boolean;
}

/**
 * The flights and events still ahead, soonest first; a flight under way comes before them all. Projects and groups
 * without a date are left out, and so is an event that already began (a month of challah), which has no day to count
 * down to.
 */
export function tripsAhead(groups: readonly GroupSummary[], today: string): TripAhead[] {
  const ahead: TripAhead[] = [];
  for (const group of groups) {
    const { startsOn, endsOn, type } = group;
    if (type === "project" || startsOn === null) continue;
    if (startsOn >= today) ahead.push({ group, underWay: false });
    else if (type === "flight" && endsOn !== null && endsOn >= today) ahead.push({ group, underWay: true });
  }
  return ahead.sort((a, b) => Number(b.underWay) - Number(a.underWay) || (a.group.startsOn ?? "").localeCompare(b.group.startsOn ?? ""));
}
