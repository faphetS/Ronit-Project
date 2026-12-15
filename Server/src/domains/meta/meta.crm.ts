import { findQueuedLeadBySender, wasKnifeDmSentRecently, wasUmanTextEverSent } from "../../config/db.js";
import type { Classification } from "../../lib/classify.js";
import { getPendingClarification } from "../../lib/conversation.js";
import { findKnownSender } from "../../lib/dedup.js";
import { findHeldLead } from "../../lib/held-leads.js";
import { hasEnoughDigits, isLittleMoreThanPhone, samePhone } from "../../lib/phone-only.js";
import { detectTripName, TRIP_WORD, type Trip } from "../../lib/trip.js";
import { besideMonday, crmIntake } from "../leads-intake/lead-intake.beside.js";
import type { IntakeService } from "../leads-intake/lead-intake.types.js";
import { fetchIgProfile, type IgProfile } from "./meta.profile.service.js";

/**
 * An Instagram DM's CRM write, beside main's Monday flow (meta.service.ts): one intake call per message. Who she is
 * comes from the server's own Instagram memory, the way main's flow decides it:
 * - someone it already tracks (an open question, a Monday row, a lead queued for Monday or one held without a phone):
 *   her message goes onto her CRM lead, with a number she gives and a service she names;
 * - someone new whom main takes as a lead (interested, or a bare phone number): a new inquiry, named by her Instagram
 *   profile. Someone already booked on an upcoming trip gets no lead.
 * The mapping is feat/leads-direct's (meta.service.ts there). The intake finds her by her Instagram id, then her phone.
 */

type DmInput = { messageText: string; senderId?: string; senderUsername?: string; messageId?: string };

type Plan =
  | { kind: "tracked"; phone: string | null; stored: string | null }
  | { kind: "new"; service: IntakeService | null; phone: string | null; profile: Promise<IgProfile | null> | null };

/** How long the CRM waits for her Instagram profile: a hung lookup must not hold her later writes. */
const PROFILE_LOOKUP_MS = 10_000;

/** Messages the CRM has, so one main handles again after a failure is written once. */
const writtenMessages = new Set<string>();
const WRITTEN_MESSAGES_KEPT = 5_000;

function firstTime(messageId: string): boolean {
  if (writtenMessages.has(messageId)) return false;
  writtenMessages.add(messageId);
  if (writtenMessages.size > WRITTEN_MESSAGES_KEPT) {
    const oldest = writtenMessages.values().next().value;
    if (oldest !== undefined) writtenMessages.delete(oldest);
  }
  return true;
}

/** The number main keeps for her, when main tracks her at all (its own order: question, row, queue, held). */
function trackedPhone(senderId: string): { phone: string | null } | null {
  const pending = getPendingClarification("instagram", senderId);
  if (pending) return { phone: pending.phone };
  const known = findKnownSender("instagram", senderId);
  if (known) return { phone: known.phone };
  const queued = findQueuedLeadBySender("instagram", senderId);
  if (queued) return { phone: queued.phone };
  return findHeldLead("instagram", senderId) ? { phone: null } : null;
}

/** As main's phoneToWrite: a different number in a longer message may be someone else's, so it is left out. */
function numberForHerLead(classification: Classification, messageText: string, stored: string | null): string | null {
  const phone = classification.extractedPhone;
  if (!phone || !stored || samePhone(stored, phone) || isLittleMoreThanPhone(messageText)) return phone;
  return null;
}

function plan(input: DmInput, classification: Classification, tripHint: Trip | undefined): Plan | null {
  const { senderId } = input;
  const tracked = senderId ? trackedPhone(senderId) : null;
  if (tracked) return { kind: "tracked", phone: numberForHerLead(classification, input.messageText, tracked.phone), stored: tracked.phone };

  const phone = classification.extractedPhone;
  // Only when the event has no username: the comment paths carry it, and a lookup for someone who only commented
  // usually fails anyway.
  const profile = () =>
    senderId && !input.senderUsername
      ? fetchIgProfile(senderId, { signal: AbortSignal.timeout(PROFILE_LOOKUP_MS) }).catch(() => null)
      : null;
  if (classification.interested) {
    // Only a trip's name (or the trip word she commented) says Uman by itself. A vague message from someone recently
    // sent the knife pitch is a knife order, not a lead.
    const namedTrip = detectTripName(input.messageText) ?? tripHint ?? null;
    if (classification.service === null && namedTrip === null && senderId && wasKnifeDmSentRecently(senderId)) return null;
    // No Instagram id (a dev test-inject) and no phone: nobody to reach.
    if (!senderId && !phone) return null;
    const treatAsUman = classification.service === "uman" || (classification.service === null && namedTrip !== null);
    return { kind: "new", service: treatAsUman ? "uman" : classification.service, phone, profile: profile() };
  }
  // A message that is little more than a phone number: she is saved, Uman if she was ever sent the Uman text.
  if (senderId && hasEnoughDigits(phone) && isLittleMoreThanPhone(input.messageText) && !wasKnifeDmSentRecently(senderId)) {
    return { kind: "new", service: wasUmanTextEverSent(senderId) ? "uman" : null, phone, profile: profile() };
  }
  return null;
}

async function write(input: DmInput, classification: Classification, planned: Plan, note: string | null): Promise<void> {
  const { receiveLead, isBookedCustomer } = await crmIntake();
  const { senderId } = input;
  if (planned.kind === "tracked") {
    await receiveLead({
      source: "instagram",
      instagram: { id: senderId!, username: input.senderUsername ?? null },
      // The number main keeps for her when this message has none (or one that may be someone else's): the copy of her
      // Monday row has it but no Instagram id, so the intake finds her by it.
      phone: planned.phone ?? planned.stored,
      service: classification.interested ? classification.service : null,
      message: input.messageText,
      note,
      inquiry: false,
      quiet: true,
    });
    return;
  }
  // Already booked: one of her numbers is on a customer of an upcoming trip (a CRM that can't be reached: not booked).
  if (planned.service !== null && planned.phone && (await isBookedCustomer([planned.phone])) === true) return;
  // The profile lookup usually fails for someone who only commented; the username the event carried comes next.
  const username = (await planned.profile)?.username ?? input.senderUsername ?? null;
  await receiveLead({
    source: "instagram",
    name: username,
    phone: planned.phone,
    service: planned.service,
    instagram: senderId ? { id: senderId, username } : null,
    message: input.messageText,
    note,
    inquiry: true,
    quiet: true,
  });
}

/**
 * Starts the message's CRM write. Main's memory is read once main's own handling of the message has run to its first
 * wait: main reads it first, and nothing main changes before then changes who she is. Never throws, never waits.
 */
export function copyDmToCrm(
  input: DmInput,
  classification: Classification,
  opts: { tripHint?: Trip; note?: string } = {},
): void {
  try {
    if (input.messageId && !firstTime(input.messageId)) return;
    const planned = Promise.resolve().then(() => plan(input, classification, opts.tripHint));
    // Handled here; the write below reports a failure.
    planned.catch(() => undefined);
    besideMonday("instagram message", input.senderId ? `ig:${input.senderId}` : null, async () => {
      const p = await planned;
      if (p) await write(input, classification, p, opts.note ?? null);
    });
  } catch {
    // A CRM write must never stop the Monday one.
  }
}

/** A trip-word comment's lead (recordTripCommentLead): Uman, no phone, the trip she asked about as a note. */
export function copyTripCommentToCrm(input: { senderId: string; senderUsername?: string; commentText: string; trip: Trip }): void {
  copyDmToCrm(
    { messageText: input.commentText, senderId: input.senderId, senderUsername: input.senderUsername },
    { interested: true, service: "uman", extractedName: null, extractedPhone: null, confidence: 1, rawResponse: "trip-comment" },
    { tripHint: input.trip, note: `התעניינה בטיסה ${TRIP_WORD[input.trip]}` },
  );
}
