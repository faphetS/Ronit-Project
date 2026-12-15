import { logger } from "../../config/logger.js";
import { maybeSendUmanWelcome } from "../whatsapp/uman-welcome.service.js";

/**
 * The Uman WhatsApp welcome for a lead that now has a phone and the Uman service, checked after her save is committed.
 * It never waits and never fails the save. It still goes only to the allow-listed numbers. Old leads keep their board
 * row id as the welcome's mark, so nobody gets it twice.
 */
export function welcomeLater(lead: { leadId: string; phone: string; mondayItemId: string | null }): void {
  void maybeSendUmanWelcome({
    senderId: lead.leadId,
    service: "uman",
    phone: lead.phone,
    mondayItemId: lead.mondayItemId ?? undefined,
  }).catch((err: unknown) => logger.error({ err, leadId: lead.leadId }, "Uman welcome after a new lead failed"));
}
