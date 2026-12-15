import type { IntakeSource } from "./lead-intake.types.js";

/** The words the CRM writes on its own notes (spec 2026-12-14, contracts "Fixed strings"). */
export const SOURCE_WORD: Record<IntakeSource, string> = {
  "landing-page": "האתר",
  instagram: "אינסטגרם",
  facebook: "פייסבוק",
  whatsapp: "וואטסאפ",
  referral: "המלצה",
  manual: "הוספה ידנית",
};

/** A lead's name until her real one is known. */
export const PLACEHOLDER_NAME = "פנייה מאינסטגרם";
/** Written under a call's header, after a blank line, when its recording was never summarized. */
export const NO_SUMMARY = "(ללא סיכום)";
/** The notes' own limit, in characters. */
export const NOTE_MAX = 2000;

/**
 * How much a name says about her: "פנייה מאינסטגרם" (0) < her username or a number (1) < a real name (2). A lead's name
 * is replaced only by one that says more.
 */
export function nameRank(name: string, username: string | null): number {
  const value = name.trim();
  if (!value || value === PLACEHOLDER_NAME) return 0;
  if (username && value.replace(/^@/, "").toLowerCase() === username.toLowerCase()) return 1;
  if (/^[\d\s()+-]+$/.test(value)) return 1;
  return 2;
}

export function returningNote(source: IntakeSource): string {
  return `פנתה שוב דרך ${SOURCE_WORD[source]}`;
}

/**
 * A stored number (972…) as people read it: 050-000-0101 for a mobile, 02-000-0101 for a landline, anything else as it
 * is. The same rules as the dashboard's formatPhone, for text the CRM writes itself (a name, a note).
 */
export function readablePhone(msisdn: string): string {
  const local = /^972\d{8,9}$/.test(msisdn) ? `0${msisdn.slice(3)}` : msisdn;
  if (/^0[57]\d{8}$/.test(local)) return `${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}`;
  if (/^0[2-489]\d{7}$/.test(local)) return `${local.slice(0, 2)}-${local.slice(2, 5)}-${local.slice(5)}`;
  return local;
}

export function extraPhoneNote(msisdn: string): string {
  return `מספר נוסף: ${readablePhone(msisdn)}`;
}

/** The call note's first line: "שיחה יוצאת · 4:12 · <agent>". Minutes unpadded, seconds two digits. */
export function callHeader(call: { inbound: boolean; durationSec: number; agentName: string | null }): string {
  const seconds = Number.isFinite(call.durationSec) ? Math.max(0, Math.round(call.durationSec)) : 0;
  const length = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const agent = call.agentName?.trim();
  return `שיחה ${call.inbound ? "נכנסת" : "יוצאת"} · ${length}${agent ? ` · ${agent}` : ""}`;
}

/** A note's text, trimmed and cut to the notes' limit, ending in "…" when cut. Counts characters the way Postgres does. */
export function clipNote(text: string): string {
  const chars = Array.from(text.trim());
  return chars.length <= NOTE_MAX ? chars.join("") : `${chars.slice(0, NOTE_MAX - 1).join("")}…`;
}
