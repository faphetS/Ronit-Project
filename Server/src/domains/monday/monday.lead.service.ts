import { logger } from "../../config/logger.js";
import { enqueueMondayLead } from "../../config/db.js";
import { upsertKnownSender } from "../../lib/dedup.js";
import { deleteHeldLead } from "../../lib/held-leads.js";
import { israelDay } from "../../lib/israel-time.js";
import { createLeadRow, updateLastIgMessage } from "./monday.service.js";
import { findLeadOnActiveServiceBoards } from "./monday.webhook.service.js";
import { MondayRateLimitError } from "./monday.client.js";

export interface LeadToSave {
  senderId: string;
  username?: string;
  displayName: string;
  phone: string;
  /** Phones from elsewhere (a dropped mapping) to look for on the service board as well. */
  alsoSearchPhones?: string[];
  service: "uman" | "challah" | null;
  /** Everything she wrote, oldest first, the message that brought the phone last. */
  messages: string[];
  /** The day she first wrote (YYYY-MM-DD, Israel). Left out, the row is dated today. */
  inquiryDate?: string;
  /** The question still waiting for her answer. Only used when her row has to be queued. */
  clarification?: { stage: "service" | "trip" };
}

export type SaveLeadOutcome =
  | { kind: "created"; itemId: string }
  | { kind: "booked" }
  | { kind: "queued" };

/**
 * The one way an Instagram person with a phone number becomes a Monday row: unless she is
 * already booked on the active service board (then there is no row), create it, map the sender to
 * it and write what she wrote. A Monday failure never loses her: she is queued with all she told
 * us, and the caller replies to her as usual. The queue drain asks for `throw` instead, since
 * its row is already queued.
 *
 * Whoever calls this must not have another row or queue entry for her: callers check known,
 * pending and queued senders first.
 */
export async function saveLeadWithPhone(
  lead: LeadToSave,
  opts: { onFailure: "queue" | "throw" } = { onFailure: "queue" },
): Promise<SaveLeadOutcome> {
  const { senderId, username, displayName, phone, service, messages } = lead;

  try {
    // A woman already booked on the service board must not get a second row. This lookup used to
    // run for everyone with a known service; held leads skip it and wait for the phone it needs.
    if (service !== null) {
      const hit = await findLeadOnActiveServiceBoards(
        service,
        [...new Set([phone, ...(lead.alsoSearchPhones ?? [])])],
        username ?? null,
      );
      if (hit) {
        logger.info(
          { senderId, boardId: hit.boardId, serviceItemId: hit.itemId, service },
          "Lead already on active service board — skipping CRM row creation",
        );
        deleteHeldLead("instagram", senderId);
        return { kind: "booked" };
      }
    }

    const { itemId } = await createLeadRow({
      name: displayName,
      phone,
      service,
      source: "instagram",
      inquiryDate: lead.inquiryDate,
    });

    upsertKnownSender({
      platform: "instagram",
      senderId,
      senderUsername: username,
      mondayItemId: itemId,
      phone,
    });

    // The row exists, so a failure here must not queue her again.
    try {
      const [only, ...others] = messages;
      await updateLastIgMessage(itemId, only !== undefined && others.length === 0 ? only : messages);
    } catch (err) {
      logger.warn({ err, itemId }, "Saving a lead: writing her messages to the new row failed (non-fatal)");
    }

    return { kind: "created", itemId };
  } catch (err) {
    if (opts.onFailure === "throw") throw err;

    // Any Monday failure, not only a rate limit: on 2026-12-06..15 a deleted group and then a dead
    // token cost new leads their rows. The drain retries with backoff for 7 days.
    enqueueMondayLead({
      platform: "instagram",
      senderId,
      senderUsername: username,
      displayName,
      phone,
      service,
      messageText: messages.at(-1) ?? "",
      source: "instagram",
      openClarification: lead.clarification !== undefined,
      openClarificationStage: lead.clarification?.stage,
      igMessages: messages,
      inquiryDate: lead.inquiryDate ?? israelDay(new Date()),
    });
    deleteHeldLead("instagram", senderId);

    if (err instanceof MondayRateLimitError) {
      logger.warn({ err, senderId }, "Monday rate-limited on saving a lead — deferred to monday_lead_queue");
    } else {
      logger.error({ err, senderId }, "Monday failed on saving a lead — deferred to monday_lead_queue");
    }
    return { kind: "queued" };
  }
}
