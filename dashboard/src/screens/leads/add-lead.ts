import { ApiError } from "../../data/http/client";
import type { NewLead } from "../../data/services";
import type { LeadService, LeadSource } from "../../data/types";

/** The Add lead form as it's typed: every field as text, and the service "none" until one is picked. */
export interface LeadDraft {
  name: string;
  phone: string;
  instagramUsername: string;
  service: LeadService | "none";
  source: LeadSource;
  note: string;
}

/** An empty form: "ידני" is the source of someone who phoned or walked in. */
export const EMPTY_DRAFT: LeadDraft = { name: "", phone: "", instagramUsername: "", service: "none", source: "manual", note: "" };

/** The API's limits. The fields stop there, so the form never sends more. */
export const NAME_MAX = 120;
export const NOTE_MAX = 2000;

/** What Instagram allows in a username, as the API checks it. */
const USERNAME = /^[A-Za-z0-9._]{1,30}$/;

/** What stops the form from sending, in the order it's checked. */
export type DraftProblem = "name" | "contact" | "phone" | "username";

/** A username as typed, without the spaces around it or a leading "@". */
export const cleanUsername = (value: string): string => value.trim().replace(/^@/, "");

/** A phone needs at least 7 digits, however it's written. */
export const phoneLongEnough = (value: string): boolean => value.replace(/\D/g, "").length >= 7;

/** The lead to send, or the first problem with the form. Empty fields are left out; the source is always sent. */
export function newLeadFrom(draft: LeadDraft): { lead: NewLead } | { problem: DraftProblem } {
  const name = draft.name.trim();
  const phone = draft.phone.trim();
  const username = cleanUsername(draft.instagramUsername);
  const note = draft.note.trim();
  if (!name) return { problem: "name" };
  if (!phone && !username) return { problem: "contact" };
  if (phone && !phoneLongEnough(phone)) return { problem: "phone" };
  if (username && !USERNAME.test(username)) return { problem: "username" };
  return {
    lead: {
      name,
      ...(phone ? { phone } : {}),
      ...(username ? { instagramUsername: username } : {}),
      ...(draft.service === "none" ? {} : { service: draft.service }),
      source: draft.source,
      ...(note ? { note } : {}),
    },
  };
}

/** The lead that already has these details, from a LEAD_EXISTS refusal; null for any other error. */
export function existingLeadId(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.code !== "LEAD_EXISTS") return null;
  const { leadId } = error.details;
  return typeof leadId === "string" ? leadId : null;
}
