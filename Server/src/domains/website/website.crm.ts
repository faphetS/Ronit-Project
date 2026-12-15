import { besideMonday, crmIntake } from "../leads-intake/lead-intake.beside.js";
import type { ReceiveLeadInput } from "../leads-intake/lead-intake.types.js";
import type { WebsiteLead } from "./website.validator.js";

/**
 * A website form's CRM write, beside its Monday write (website.service.ts). The intake finds her by the Instagram id the
 * form carries, then by phone, or adds her; a returning person gets her returning note. Quiet: the Monday flow sends
 * the Uman welcome. The CRM's intake is loaded only when a form comes in.
 */

const PHONE_TYPE: Record<WebsiteLead["phone_type"], string> = { kosher: "כשר", regular: "רגיל" };
const PASSPORT: Record<WebsiteLead["passport"], string> = { yes: "יש", no: "אין" };

/** 1996-05-17 → 17.05.1996 */
function dayText(isoDay: string): string {
  const [year, month, day] = isoDay.split("-");
  return `${day}.${month}.${year}`;
}

/** The form's other answers, as her automatic note. */
export function websiteNote(input: WebsiteLead): string {
  const lines = ["מילא/ה את הטופס באתר."];
  if (input.age !== undefined) lines.push(`גיל: ${input.age}`);
  if (input.birth_date) lines.push(`תאריך לידה: ${dayText(input.birth_date)}`);
  if (input.city?.trim()) lines.push(`עיר: ${input.city.trim()}`);
  if (input.occupation?.trim()) lines.push(`עיסוק: ${input.occupation.trim()}`);
  lines.push(`סוג טלפון: ${PHONE_TYPE[input.phone_type]}`, `דרכון: ${PASSPORT[input.passport]}`, `מקור הגעה: ${input.utm_source}`);
  return lines.join("\n");
}

export function websiteLeadInput(input: WebsiteLead): ReceiveLeadInput {
  return {
    source: "landing-page",
    name: input.name,
    phone: input.phone,
    email: input.email ?? null,
    service: input.service ?? null,
    instagram: input.ig_id ? { id: input.ig_id } : null,
    note: websiteNote(input),
    inquiry: true,
    quiet: true,
  };
}

/** Starts the CRM write for one submission. Never throws, never waits. */
export function copyWebsiteLeadToCrm(input: WebsiteLead): void {
  try {
    const lead = websiteLeadInput(input);
    besideMonday("website form", null, async () => {
      const { receiveLead } = await crmIntake();
      await receiveLead(lead);
    });
  } catch {
    // A CRM write must never stop the Monday one.
  }
}
