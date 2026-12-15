import { findKnownSender } from "../../lib/dedup.js";
import { besideMonday, crmIntake } from "../leads-intake/lead-intake.beside.js";

/**
 * An "אומן" comment's CRM write, beside main's Monday bookkeeping (meta.comment.service.ts). The mapping is
 * feat/leads-direct's: once her private reply is out she is a new inquiry for Uman, named by her username, unless the
 * number the server kept for her is on a customer of an upcoming trip. A second comment inside the 7 days only goes
 * onto her lead, when main knows her and her CRM lead is active (main refreshes only a live row on the leads board).
 * Main's memory is read once main's own code has run to its first wait, as in meta.crm.ts. Never throws, never waits.
 */

type Comment = { commentText: string; commenterId: string; commenterUsername?: string };

function knownPhone(commenterId: string): Promise<{ known: boolean; phone: string | null }> {
  const read = Promise.resolve().then(() => {
    const known = findKnownSender("instagram", commenterId);
    return { known: known !== null, phone: known?.phone ?? null };
  });
  // Handled here; the write that awaits it reports a failure.
  read.catch(() => undefined);
  return read;
}

export function copyUmanCommentToCrm(input: Comment): void {
  try {
    const { commentText, commenterId, commenterUsername } = input;
    const memory = knownPhone(commenterId);
    besideMonday("instagram comment", `ig:${commenterId}`, async () => {
      const { phone } = await memory;
      const { receiveLead, isBookedCustomer } = await crmIntake();
      if (phone && (await isBookedCustomer([phone])) === true) return;
      await receiveLead({
        source: "instagram",
        name: commenterUsername ?? null,
        // The number main keeps for her: the copy of her Monday row has it but no Instagram id.
        phone,
        instagram: { id: commenterId, username: commenterUsername ?? null },
        service: "uman",
        message: commentText,
        inquiry: true,
        quiet: true,
      });
    });
  } catch {
    // A CRM write must never stop the Monday one.
  }
}

export function copyCommentRefreshToCrm(commenterId: string, commentText: string): void {
  try {
    const memory = knownPhone(commenterId);
    besideMonday("instagram comment", `ig:${commenterId}`, async () => {
      if (!(await memory).known) return;
      const { receiveLead, instagramLeadIsActive } = await crmIntake();
      // null (the CRM can't be reached) counts as active: the intake keeps the write on its retry list.
      if ((await instagramLeadIsActive(commenterId)) === false) return;
      await receiveLead({ source: "instagram", instagram: { id: commenterId }, message: commentText, inquiry: false, quiet: true });
    });
  } catch {
    // A CRM write must never stop the Monday one.
  }
}
