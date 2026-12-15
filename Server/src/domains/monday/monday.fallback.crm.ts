import { besideMonday, crmIntake } from "../leads-intake/lead-intake.beside.js";
import type { ReceiveLeadInput } from "../leads-intake/lead-intake.types.js";
import type { N8nLeadFallback } from "./monday.validator.js";

/**
 * The CRM write of a Facebook lead-ad that n8n couldn't put on Monday itself, beside main's Monday queue for it
 * (monday.controller.ts, handleLeadFallback). Quiet, like the other sources: the Monday flow sends the Uman welcome. A
 * lead with only an email is left to Monday, since the CRM finds people by phone or Instagram id. The CRM's intake is
 * loaded only when such a lead comes in.
 */

/** The validator's stand-in when the form has no name; the CRM names her by her number instead. */
const NO_NAME = "ליד חדש";

export function fallbackLeadInput(body: N8nLeadFallback): ReceiveLeadInput | null {
  if (!body.phone972) return null;
  return {
    source: "facebook",
    name: body.full_name === NO_NAME ? null : body.full_name,
    phone: body.phone972,
    email: body.email ?? null,
    service: "uman",
    inquiry: true,
    quiet: true,
  };
}

/** Starts the CRM write for one fallback lead. Never throws, never waits. */
export function copyFallbackLeadToCrm(body: N8nLeadFallback): void {
  try {
    const lead = fallbackLeadInput(body);
    if (!lead) return;
    besideMonday("lead-ad fallback", null, async () => {
      const { receiveLead } = await crmIntake();
      await receiveLead(lead);
    });
  } catch {
    // A CRM write must never stop the Monday one.
  }
}
