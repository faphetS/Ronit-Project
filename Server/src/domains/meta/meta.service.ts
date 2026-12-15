import { AsyncLocalStorage } from "node:async_hooks";
import { logger } from "../../config/logger.js";
import { env } from "../../config/env.js";
import { classifyLead, extractPhoneFallback, type Classification } from "../../lib/classify.js";
import {
  detectTrip,
  detectTripName,
  detectTripTrigger,
  hasNegationWord,
  tripMentions,
  type Trip,
} from "../../lib/trip.js";
import { judgeTripAnswer, type TripVerdict } from "../../lib/trip-answer.js";
import {
  isMessageProcessed,
  markMessageProcessed,
  unmarkMessageProcessed,
  findKnownSender,
  updateSenderPhone,
  deleteKnownSenderByItemId,
} from "../../lib/dedup.js";
import {
  getPendingClarification,
  upsertPendingClarification,
  setPendingItemId,
  incrementReaskCount,
  clearPendingClarification,
  deletePendingByItemId,
  advanceToTripStage,
  type PendingClarification,
} from "../../lib/conversation.js";
import { findHeldLead, holdLead, inquiryDateOf, type HeldLead } from "../../lib/held-leads.js";
import { appendLeadMessages } from "../../lib/ig-lead-payload.js";
import { hasEnoughDigits, isLittleMoreThanPhone, samePhone } from "../../lib/phone-only.js";
import { runForSender } from "../../lib/sender-queue.js";
import {
  createLeadRow,
  updateItemPhone,
  updateItemService,
  updateLastIgMessage,
  getItemBoardAndGroup,
  moveItemToGroup,
  mapItemServiceToKey,
} from "../monday/monday.service.js";
import { saveLeadWithPhone } from "../monday/monday.lead.service.js";
import { MondayRateLimitError } from "../monday/monday.client.js";
import {
  enqueueMondayLead,
  findQueuedLeadBySender,
  wasKnifeDmSentRecently,
  wasTripReplySentRecently,
  claimTripReply,
  releaseTripReply,
  claimUmanPhoneAsk,
  releaseUmanPhoneAsk,
  markPhoneGivenByDm,
  wasPhoneGivenByDmRecently,
  wasUmanTextEverSent,
  getOwedCommentTrips,
  consumeOwedCommentFlyer,
} from "../../config/db.js";
import { maybeSendUmanWelcome } from "../whatsapp/uman-welcome.service.js";
import {
  sendReplyDM,
  sendServiceQuestion,
  sendPhoneThanks,
  sendTripAsk,
  sendTripReply,
  sendFlyerImage,
  sendUmanPhoneAsk,
} from "./meta.outbound.service.js";
import { fetchIgProfile } from "./meta.profile.service.js";
import { copyDmToCrm, copyTripCommentToCrm } from "./meta.crm.js";

// Cap on how many times we re-ask "challah or uman?" when she keeps replying
// without naming a service. After the cap we stay silent (the pending row is
// kept, so a later service mention still gets answered).
const MAX_REASKS = 3;

// A trip question that went out less than this ago is not repeated when she answers with a
// bare "אומן": she sent it twice in a row and the second one must not ask a second time.
const TRIP_ASK_FRESH_MS = 120_000;

// pending_clarifications.updated_at is SQLite datetime('now'): UTC with no zone marker, which
// Date.parse alone would read as local time. An unparseable value is never fresh, so it
// falls toward re-asking rather than toward silence.
function tripAskIsFresh(updatedAt: string): boolean {
  const sentAt = Date.parse(`${updatedAt.replace(" ", "T")}Z`);
  return Number.isFinite(sentAt) && Date.now() - sentAt < TRIP_ASK_FRESH_MS;
}

// A lead that comes from a COMMENT cannot receive our normal DMs: the private reply under
// the comment already was her DM, and Meta allows no second message until she answers. The
// bookkeeping for such a lead reuses the regular lead path, which would otherwise send the
// trip reply, the trip/service question or the phone thanks on top of it — so every
// safeSend* below returns early while this scope is set. AsyncLocalStorage (not a flag)
// because webhooks for other senders run interleaved on the same event loop and must still
// be answered.
const dmSuppression = new AsyncLocalStorage<true>();

function dmSuppressed(senderId: string, send: string): boolean {
  if (!dmSuppression.getStore()) return false;
  logger.debug({ senderId, send }, "DM suppressed — comment-origin lead, the private reply was the DM");
  return true;
}

// Service-column update is best-effort: a transient Monday failure here must NOT
// abort the critical path (phone capture, move-back, reply DM, clearing pending).
async function safeUpdateService(
  itemId: string,
  service: "uman" | "challah",
): Promise<void> {
  try {
    await updateItemService(itemId, service);
  } catch (err) {
    logger.warn(
      { err, itemId, service },
      "updateItemService failed — continuing (non-fatal)",
    );
  }
}

// DM sends are best-effort — a transient IG API blip must not abort lead creation.
async function safeSendReplyDM(
  senderId: string,
  opts: { service: "uman" | "challah"; hasPhone: boolean; answered: boolean },
): Promise<void> {
  if (dmSuppressed(senderId, "sendReplyDM")) return;
  try {
    await sendReplyDM(senderId, opts);
  } catch (err) {
    logger.warn({ err, senderId }, "sendReplyDM failed — continuing (non-fatal)");
  }
}

async function safeSendServiceQuestion(senderId: string): Promise<void> {
  if (dmSuppressed(senderId, "sendServiceQuestion")) return;
  try {
    await sendServiceQuestion(senderId);
  } catch (err) {
    logger.warn({ err, senderId }, "sendServiceQuestion failed — continuing (non-fatal)");
  }
}

async function safeSendPhoneThanks(senderId: string): Promise<void> {
  if (dmSuppressed(senderId, "sendPhoneThanks")) return;
  try {
    await sendPhoneThanks(senderId);
  } catch (err) {
    logger.warn({ err, senderId }, "sendPhoneThanks failed — continuing (non-fatal)");
  }
}

async function safeSendTripAsk(senderId: string): Promise<void> {
  if (dmSuppressed(senderId, "sendTripAsk")) return;
  if (!env.IG_TRIP_REPLIES_ENABLED) {
    logger.info({ senderId }, "Trip replies paused — trip question not sent");
    return;
  }
  try {
    await sendTripAsk(senderId);
  } catch (err) {
    logger.warn({ err, senderId }, "sendTripAsk failed — continuing (non-fatal)");
  }
}

async function safeSendFlyer(senderId: string, trip: Trip): Promise<void> {
  if (!env.IG_TRIP_REPLIES_ENABLED) {
    logger.info({ senderId, trip }, "Trip replies paused — flyer not sent");
    return;
  }
  try {
    await sendFlyerImage(senderId, trip);
  } catch (err) {
    logger.warn({ err, senderId, trip }, "sendFlyerImage failed — continuing (non-fatal)");
  }
}

async function safeSendTripReply(
  senderId: string,
  opts: { trip: Trip; hasPhone: boolean },
): Promise<void> {
  // Before the claim: a suppressed send must not burn the 24h slot a later real reply needs.
  if (dmSuppressed(senderId, "sendTripReply")) return;
  // Also before the claim: a paused send must not burn the 24h slot either.
  if (!env.IG_TRIP_REPLIES_ENABLED) {
    logger.info({ senderId, trip: opts.trip }, "Trip replies paused — trip reply not sent");
    return;
  }
  try {
    // Claim BEFORE the first await. better-sqlite3 is synchronous, so this is an
    // atomic check-and-mark for concurrent webhooks in this process; marking after
    // the send would let a second message that arrives mid-send send again.
    if (!claimTripReply(senderId, opts.trip)) {
      logger.info(
        { senderId, trip: opts.trip },
        "Trip reply already sent in the last 24h — not resending",
      );
      return;
    }
    try {
      if (await sendTripReply(senderId, opts)) return;
    } catch (err) {
      logger.warn({ err, senderId }, "sendTripReply failed — continuing (non-fatal)");
    }
    // The text bubble did not go out: hand the claim back so the finally-retry in
    // processTripTrigger, or her next message, can still answer her.
    releaseTripReply(senderId, opts.trip);
  } catch (err) {
    logger.warn({ err, senderId }, "Trip reply claim bookkeeping failed — continuing (non-fatal)");
  }
}

// Only while trip replies are paused: a uman sender with no phone still gets one message from
// us, the client's "leave your number" text, so the number is collected without pitching a trip.
// The 7-day claim is shared with the אומן comment DM (one such text per person per week, however
// she reached us) and is taken before the first await, like safeSendTripReply's.
async function safeSendUmanPhoneAsk(senderId: string): Promise<void> {
  // Before the claim: a suppressed send must not burn the slot a later real ask needs.
  if (dmSuppressed(senderId, "sendUmanPhoneAsk")) return;
  if (env.IG_TRIP_REPLIES_ENABLED) return;
  if (!env.IG_UMAN_PHONE_ASK_ENABLED) {
    logger.info({ senderId }, "Uman phone ask disabled — not sent");
    return;
  }
  try {
    if (!claimUmanPhoneAsk(senderId)) {
      logger.info({ senderId }, "Uman phone ask already sent in the last 7 days — not resending");
      return;
    }
    try {
      if (await sendUmanPhoneAsk(senderId)) return;
    } catch (err) {
      logger.warn({ err, senderId }, "sendUmanPhoneAsk failed — continuing (non-fatal)");
    }
    // The text did not go out: hand the claim back so her next message can still be answered.
    releaseUmanPhoneAsk(senderId);
  } catch (err) {
    logger.warn({ err, senderId }, "Uman phone ask claim bookkeeping failed — continuing (non-fatal)");
  }
}

// While trip replies are paused, the one message a woman asking about Uman gets: the client's
// "leave your number" text, or a thank-you when this very message carried the number (never both).
// Everyone gets it, women whose phone we already have included (returning customers). Only a
// number she handed over by DM in the last 7 days silences it: we would be asking for what she
// just gave. `thank` says the number in this message is due its thank-you (see thankYouDue).
async function sendPausedUmanReply(
  senderId: string,
  opts: { phoneInMessage: boolean; thank: boolean },
): Promise<void> {
  if (env.IG_TRIP_REPLIES_ENABLED) return;
  if (opts.phoneInMessage) {
    if (opts.thank) await safeSendPhoneThanks(senderId);
    return;
  }
  if (wasPhoneGivenByDmRecently(senderId)) {
    logger.info({ senderId }, "She gave her number by DM in the last 7 days — Uman text not sent");
    return;
  }
  await safeSendUmanPhoneAsk(senderId);
}

// First-contact DM/question. Shared by the happy-path create and the
// rate-limited-create catch below. The Uman WhatsApp welcome only fires when
// a `mondayItemId` is supplied (the normal create path) — a deferred create
// has no item yet, and Monday's own create_item "lead-ready" webhook
// (monday.controller handleLeadReady) fires the welcome once the queue
// eventually creates the row, so there is exactly one dedup key (the item
// id) across both paths instead of one keyed on `senderId` racing another
// keyed on `mondayItemId`.
//
// uman routes on `trip`: a known trip gets the trip reply (+ flyer) directly;
// an unknown trip gets the trip-ask question instead (mirrors the vague-service
// ask-service branch below).
// A DM that carries a number is thanked when the number is new to us (none on file, or a
// different one: a correction) or when she had not given a number by DM in the 7 days before this
// message. The same number sent twice in a row is thanked once. `gaveByDm` is read before the
// message's own mark is written.
function thankYouDue(
  classification: Classification,
  storedPhone: string | null,
  gaveByDm: boolean,
): boolean {
  const phone = classification.extractedPhone;
  if (!phone) return false;
  return storedPhone === null || !samePhone(storedPhone, phone) || !gaveByDm;
}

async function sendFirstContactSequence(
  senderId: string,
  service: "uman" | "challah" | null,
  trip: Trip | null,
  phone: string | null,
  phoneInMessage: boolean,
  mondayItemId?: string,
): Promise<void> {
  if (service === "challah") {
    await safeSendReplyDM(senderId, { service: "challah", hasPhone: !!phone, answered: false });
  } else if (service === "uman") {
    if (trip !== null) {
      await safeSendTripReply(senderId, { trip, hasPhone: !!phone });
    } else {
      await safeSendTripAsk(senderId);
    }
    // While trip replies are paused, the trip reply that would have thanked her for her number
    // (or asked for it) does not go out — thank her plainly, or ask for the number, instead.
    await sendPausedUmanReply(senderId, { phoneInMessage, thank: phoneInMessage });
  } else {
    await safeSendServiceQuestion(senderId);
  }

  if (!mondayItemId) return;

  void maybeSendUmanWelcome({
    senderId,
    mondayItemId,
    service,
    phone,
  }).catch((err) => logger.error({ err }, "Uman welcome rejected unexpectedly"));
}

// The number to write for this message: the first one she gives or, when the message is little
// more than a number, a different one, which replaces the one on file (she was asked again and
// answered with another). In a longer message a different number may be someone else's, so the
// stored one stays.
function phoneToWrite(
  classification: Classification,
  messageText: string,
  storedPhone: string | null,
): string | null {
  const phone = classification.extractedPhone;
  if (!phone) return null;
  if (!storedPhone) return phone;
  return !samePhone(storedPhone, phone) && isLittleMoreThanPhone(messageText) ? phone : null;
}

// Shared log-and-skip for a Monday failure on an UPDATE to an already-existing
// Monday row (pending-clarification or known-sender branches). The row stays
// where it is; if this message carried a phone or service answer that Monday
// never received, durably retry just that write via the queue (merge-safe —
// the upsert coalesces onto any row already queued for this sender). Callers pass any error
// here only when the message carries a phone, which must survive whatever went wrong.
function deferUpdatePathFailure(
  input: { senderId?: string; senderUsername?: string; messageText: string },
  classification: Classification,
  mondayItemId: string,
  currentPhone: string | null,
  err: unknown,
): { itemId: string | null; classification: Classification } {
  const context = {
    err,
    senderId: input.senderId,
    mondayItemId,
    extractedPhone: classification.extractedPhone,
  };
  if (err instanceof MondayRateLimitError) {
    logger.warn(context, "Monday rate-limited on known-sender/pending update — log-and-skip (row already exists)");
  } else {
    logger.error(context, "Monday failed on known-sender/pending update — phone deferred to monday_lead_queue");
  }

  // Only with a phone: an Instagram lead is queued for Monday only once we have her number.
  // The number to write is the one phoneToWrite allows: a different number in a long message is
  // not queued over the one on file.
  const phone = phoneToWrite(classification, input.messageText, currentPhone) ?? currentPhone;
  if (input.senderId && phone && (classification.extractedPhone || classification.service !== null)) {
    enqueueMondayLead({
      platform: "instagram",
      senderId: input.senderId,
      senderUsername: input.senderUsername,
      displayName: input.senderUsername ?? "Unknown IG lead",
      phone,
      service: classification.service,
      messageText: input.messageText,
      source: "instagram",
    });
  }

  return { itemId: mondayItemId, classification };
}

// BLOCK 0 (uman-only) — the trip question is outstanding. Applies the SAME
// phone-capture + re-file rules as the service stage, unconditionally, before
// deciding what she answered. Keywords (or a comment's tripHint) decide first; only a miss
// goes to the AI judge, which — unlike the context-free lead classifier — sees the question
// we sent. The classifier's interested flag plays no part in the decision: it read
// "רביעי עד ראשון" as a decline and the bot went silent on a real lead.
async function resolvePendingTripStage(
  input: { messageText: string; senderId?: string; senderUsername?: string; messageId?: string },
  classification: Classification,
  pending: PendingClarification,
  currentGroupId: string,
  capturedPhone: string | null,
  tripHint: Trip | undefined,
  thank: boolean,
): Promise<{ itemId: string | null; classification: Classification }> {
  const currentPhone = classification.extractedPhone ?? pending.phone;
  // A held lead's question carries no Monday item yet: nothing is written to Monday until she
  // sends a number, and settleHeldPending creates her row then.
  const hasRow = pending.monday_item_id !== "";

  if (capturedPhone && hasRow) {
    await updateItemPhone(pending.monday_item_id, capturedPhone);
  }
  // A phone pulls her back to new-leads; a missing phone never moves her anywhere.
  if (hasRow && currentPhone && currentGroupId !== env.MONDAY_GROUP_NEW_LEADS_ID) {
    await moveItemToGroup(pending.monday_item_id, env.MONDAY_GROUP_NEW_LEADS_ID);
  }
  // Keep pending_clarifications.phone in sync — later trip-stage messages read
  // pending.phone directly (mirrors the service stage's own upsert-on-capture).
  if (capturedPhone) {
    upsertPendingClarification({
      platform: "instagram",
      senderId: input.senderId!,
      mondayItemId: pending.monday_item_id,
      phone: capturedPhone,
      stage: "trip",
    });
  }

  // detectTrip alone is not a safe fast path: it checks Hanukkah first, so it reads "כסלו או
  // חנוכה" and "לא חנוכה" as Hanukkah. Only an answer that names exactly one trip and negates
  // nothing skips the judge; a comment's tripHint still does, as before.
  const mentioned = tripMentions(input.messageText);
  const keywordTrip = mentioned.length === 1 && !hasNegationWord(input.messageText) ? mentioned[0] : null;
  const knownTrip = keywordTrip ?? tripHint ?? null;
  const hasPhone = !!currentPhone;

  // She was asked which trip but says she wants challah (a date she asked about can be a challah
  // event's): without this exit she is re-asked the trip question forever. A message that also
  // mentions a trip stays on the trip path.
  if (classification.interested && classification.service === "challah" && mentioned.length === 0) {
    if (hasRow) await safeUpdateService(pending.monday_item_id, "challah");
    await safeSendReplyDM(input.senderId!, { service: "challah", hasPhone, answered: true });
    clearPendingClarification("instagram", input.senderId!);
    logger.info(
      { senderId: input.senderId, mondayItemId: pending.monday_item_id },
      "Pending trip clarification — she wants challah, service switched",
    );
    return { itemId: pending.monday_item_id, classification };
  }

  // Paused between trips: close the open question without a trip reply (the phone and re-file
  // above still happened) and never consult the judge — there is no trip to answer with. She
  // still hears from us once where it helps: thanks for a number she just handed over, or the
  // phone ask when she is interested and we have none.
  if (!env.IG_TRIP_REPLIES_ENABLED) {
    clearPendingClarification("instagram", input.senderId!);
    logger.info(
      { senderId: input.senderId, mondayItemId: pending.monday_item_id },
      "Trip replies paused — open trip question closed without a trip reply",
    );
    if (classification.extractedPhone) {
      if (thank) await safeSendPhoneThanks(input.senderId!);
    } else if (classification.interested) {
      await sendPausedUmanReply(input.senderId!, { phoneInMessage: false, thank: false });
    }
    return { itemId: pending.monday_item_id, classification };
  }

  const verdict: TripVerdict = knownTrip ?? (await judgeTripAnswer(input.messageText));

  if (verdict === "kislev" || verdict === "hanukkah" || verdict === "both") {
    const trips: Trip[] = verdict === "both" ? ["kislev", "hanukkah"] : [verdict];
    for (const trip of trips) {
      await safeSendTripReply(input.senderId!, { trip, hasPhone });
    }
    clearPendingClarification("instagram", input.senderId!);
    logger.info(
      { senderId: input.senderId, mondayItemId: pending.monday_item_id, verdict, trips },
      "Pending trip clarification resolved — trip answered",
    );
    if (hasRow) {
      void maybeSendUmanWelcome({
        senderId: input.senderId!,
        mondayItemId: pending.monday_item_id,
        service: "uman",
        phone: currentPhone,
      }).catch((err) => logger.error({ err }, "Uman welcome rejected unexpectedly"));
    }
    return { itemId: pending.monday_item_id, classification };
  }

  if (verdict === "declined") {
    clearPendingClarification("instagram", input.senderId!);
    logger.info(
      { senderId: input.senderId, mondayItemId: pending.monday_item_id },
      "Pending trip clarification — she declined, clarification cleared, staying silent",
    );
    return { itemId: pending.monday_item_id, classification };
  }

  if (classification.service === "uman" && tripAskIsFresh(pending.updated_at)) {
    logger.info(
      { senderId: input.senderId, mondayItemId: pending.monday_item_id },
      "Pending trip clarification — trip question just sent, not repeating it",
    );
    return { itemId: pending.monday_item_id, classification };
  }

  if (pending.reask_count < MAX_REASKS) {
    await safeSendTripAsk(input.senderId!);
    incrementReaskCount("instagram", input.senderId!);
    logger.info(
      {
        senderId: input.senderId,
        mondayItemId: pending.monday_item_id,
        reaskCount: pending.reask_count + 1,
      },
      "Pending trip clarification — re-asked which trip",
    );
  } else {
    logger.info(
      { senderId: input.senderId, mondayItemId: pending.monday_item_id },
      "Pending trip clarification re-ask cap reached — staying silent",
    );
  }
  return { itemId: pending.monday_item_id, classification };
}

type MessageResult = { itemId: string | null; classification: Classification };
type MessageInput = { messageText: string; senderId?: string; senderUsername?: string; messageId?: string };

// She is saved in Monday the moment a message carries her phone, whatever the classifier thought of
// that message. Her held messages ride along (this one last), dated the day she first wrote.
// `clarification` is the question still open; it only matters if the create has to be queued.
async function saveHeldLead(
  input: MessageInput,
  classification: Classification,
  held: HeldLead | null,
  phone: string,
  clarification: { stage: "service" | "trip" } | undefined,
): Promise<{ outcome: Awaited<ReturnType<typeof saveLeadWithPhone>>; service: "uman" | "challah" | null }> {
  const senderId = input.senderId!;
  const service = classification.service ?? held?.service ?? null;
  const outcome = await saveLeadWithPhone({
    senderId,
    username: held?.sender_username ?? input.senderUsername,
    displayName: held?.display_name ?? input.senderUsername ?? "Unknown IG lead",
    phone,
    service,
    messages: appendLeadMessages(held?.messages ?? [], [input.messageText]),
    inquiryDate: held ? inquiryDateOf(held.first_contact_at) : undefined,
    clarification,
  });
  if (outcome.kind === "created") {
    void maybeSendUmanWelcome({ senderId, mondayItemId: outcome.itemId, service, phone }).catch((err) =>
      logger.error({ err }, "Uman welcome rejected unexpectedly"),
    );
  }
  return { outcome, service };
}

// The end of a conversation with a held lead (one with a question open). Her answer was handled
// without any Monday call, so what is left is the record: a message without a phone is added to
// what we hold; a message with one saves her in Monday and points the open question at her row.
async function settleHeldPending(
  input: MessageInput,
  classification: Classification,
  result: MessageResult,
): Promise<MessageResult> {
  const senderId = input.senderId!;
  const held = findHeldLead("instagram", senderId);
  const phone = classification.extractedPhone;

  if (!phone) {
    holdLead({
      platform: "instagram",
      senderId,
      senderUsername: input.senderUsername,
      displayName: held?.display_name ?? input.senderUsername ?? "Unknown IG lead",
      service: classification.interested ? classification.service : null,
      messages: [input.messageText],
    });
    return { ...result, itemId: null };
  }

  const stillPending = getPendingClarification("instagram", senderId);
  const { outcome } = await saveHeldLead(
    input,
    classification,
    held,
    phone,
    stillPending ? { stage: stillPending.stage } : undefined,
  );
  if (outcome.kind === "created") {
    if (stillPending) setPendingItemId("instagram", senderId, outcome.itemId, phone);
    return { ...result, itemId: outcome.itemId };
  }
  // Booked: nothing left to ask. Queued: the queue row re-opens the question once her row exists.
  clearPendingClarification("instagram", senderId);
  return { ...result, itemId: null };
}

// A held lead writes again with nothing pending. With a phone she is saved and answered as a known
// lead who hands one over; without one her message is added to what we hold.
async function handleHeldLead(
  input: MessageInput,
  classification: Classification,
  held: HeldLead,
  opts: { skipPhoneThanks?: boolean },
): Promise<MessageResult> {
  const senderId = input.senderId!;
  const phone = classification.extractedPhone;

  if (!phone) {
    holdLead({
      platform: "instagram",
      senderId,
      senderUsername: input.senderUsername,
      displayName: held.display_name,
      service: classification.interested ? classification.service : null,
      messages: [input.messageText],
    });
    if (classification.interested && classification.service === "uman") {
      await sendPausedUmanReply(senderId, { phoneInMessage: false, thank: false });
    }
    return { itemId: null, classification };
  }

  markPhoneGivenByDm(senderId);
  const { outcome, service } = await saveHeldLead(input, classification, held, phone, undefined);
  if (service !== "challah" && !opts.skipPhoneThanks) await safeSendPhoneThanks(senderId);
  return { itemId: outcome.kind === "created" ? outcome.itemId : null, classification };
}

// Someone we have no record of sends little more than a phone number ("0546338010", "0527515761
// טליה"), and the classifier calls it not interested. It is a woman answering Ronit's story or
// asking to be called, so she is saved. Uman if she was ever sent the Uman text, else no service.
async function saveBarePhoneLead(
  input: MessageInput,
  classification: Classification,
  phone: string,
  stalePhone: string | null,
): Promise<MessageResult> {
  const senderId = input.senderId!;
  markPhoneGivenByDm(senderId);

  let username = input.senderUsername;
  const profile = await fetchIgProfile(senderId);
  if (profile?.username) username = profile.username;

  const service = wasUmanTextEverSent(senderId) ? "uman" : null;
  const outcome = await saveLeadWithPhone({
    senderId,
    username,
    displayName: username ?? "Unknown IG lead",
    phone,
    alsoSearchPhones: stalePhone ? [stalePhone] : [],
    service,
    messages: [input.messageText],
  });
  if (outcome.kind === "created") {
    void maybeSendUmanWelcome({ senderId, mondayItemId: outcome.itemId, service, phone }).catch((err) =>
      logger.error({ err }, "Uman welcome rejected unexpectedly"),
    );
  }
  logger.info({ senderId, service, outcome: outcome.kind }, "Bare phone number from an unknown sender — saved");
  await safeSendPhoneThanks(senderId);
  return { itemId: outcome.kind === "created" ? outcome.itemId : null, classification };
}

async function processClassifiedMessage(
  input: {
    messageText: string;
    senderId?: string;
    senderUsername?: string;
    messageId?: string;
  },
  classification: Classification,
  // tripHint: a trip already known from elsewhere (the trip word she commented) for a message
  // that names none itself — a bare phone number, say. Without it that message would open a
  // trip-stage pending and ask which trip.
  opts: { skipPhoneThanks?: boolean; tripHint?: Trip } = {},
): Promise<{ itemId: string | null; classification: Classification }> {
  let stalePhone: string | null = null;
  // Read before any mark of this message's own number is written (see thankYouDue).
  const gaveByDm = !!input.senderId && wasPhoneGivenByDmRecently(input.senderId);

  // BLOCK 0 — pending service clarification. A pending sender is also a known
  // sender (we created the row + mapping when we asked), so this MUST run before
  // the known-sender branch below or her answer would be silently swallowed.
  const pending = input.senderId
    ? getPendingClarification("instagram", input.senderId)
    : null;

  if (pending) {
    // A held lead's question has no Monday item yet (monday_item_id is ""): every Monday write
    // below is skipped for her, and settleHeldPending saves her once a number arrives.
    const hasRow = pending.monday_item_id !== "";
    const settle = (result: { itemId: string | null; classification: Classification }) =>
      hasRow ? result : settleHeldPending(input, classification, result);

    // Persist a newly-offered phone to SQLite BEFORE the first Monday await in
    // this branch, so it survives even if every Monday call below fails.
    const capturedPhone = phoneToWrite(classification, input.messageText, pending.phone);
    if (capturedPhone) {
      updateSenderPhone("instagram", input.senderId!, capturedPhone);
      // A replaced number: the question's own copy follows at once, so what the rest of the
      // conversation reads is the new one. (A first number is written by the flows below.)
      if (hasRow && pending.phone) {
        setPendingItemId("instagram", input.senderId!, pending.monday_item_id, capturedPhone);
      }
    }
    if (classification.extractedPhone) markPhoneGivenByDm(input.senderId!);

    try {
      const live = hasRow
        ? await getItemBoardAndGroup(pending.monday_item_id)
        : { boardId: env.MONDAY_BOARD_CRM_ID, groupId: env.MONDAY_GROUP_NEW_LEADS_ID, service: null };

      if (live === null || live.boardId !== env.MONDAY_BOARD_CRM_ID) {
        logger.warn(
          {
            senderId: input.senderId,
            mondayItemId: pending.monday_item_id,
            liveBoardId: live?.boardId ?? null,
          },
          "Stale pending clarification — treating sender as new",
        );
        deletePendingByItemId(pending.monday_item_id);
        deleteKnownSenderByItemId(pending.monday_item_id);
        stalePhone = pending.phone;
        // fall through to the new-sender path below.
      } else {
        if (hasRow) await updateLastIgMessage(pending.monday_item_id, input.messageText);

        if (pending.stage === "trip") {
          return await settle(
            await resolvePendingTripStage(
              input,
              classification,
              pending,
              live.groupId,
              capturedPhone,
              opts.tripHint,
              thankYouDue(classification, pending.phone, gaveByDm),
            ),
          );
        }

        // She explicitly declined mid-clarification → end it and stay silent.
        // Clearing the pending row stops further re-asks and avoids a stale row.
        if (!classification.interested) {
          // A phone handed over even while declining still moves a tracked lead
          // back to new-leads — phone presence is the sole gate. With no phone we
          // leave her where she sits (don't disturb placement on a decline).
          if (capturedPhone && hasRow) {
            await updateItemPhone(pending.monday_item_id, capturedPhone);
          }
          const declinePhone = classification.extractedPhone ?? pending.phone;
          if (hasRow && declinePhone && live.groupId !== env.MONDAY_GROUP_NEW_LEADS_ID) {
            await moveItemToGroup(pending.monday_item_id, env.MONDAY_GROUP_NEW_LEADS_ID);
          }
          clearPendingClarification("instagram", input.senderId!);
          // A bare number is how many answer "challah or uman?", and the classifier calls it not
          // interested: she is saved and thanked. A decline with no number stays silent.
          if (thankYouDue(classification, pending.phone, gaveByDm) && !opts.skipPhoneThanks) {
            await safeSendPhoneThanks(input.senderId!);
          }
          logger.info(
            { senderId: input.senderId, mondayItemId: pending.monday_item_id },
            "Pending lead not interested — clarification cleared",
          );
          return await settle({ itemId: pending.monday_item_id, classification });
        }

        // (a) She named a service → finalize (challah), or advance to the trip
        // question (uman).
        if (classification.interested && classification.service !== null) {
          if (hasRow) await safeUpdateService(pending.monday_item_id, classification.service);

          if (capturedPhone && hasRow) {
            await updateItemPhone(pending.monday_item_id, capturedPhone);
          }

          if (
            hasRow &&
            (pending.phone ?? classification.extractedPhone) &&
            live.groupId !== env.MONDAY_GROUP_NEW_LEADS_ID
          ) {
            await moveItemToGroup(pending.monday_item_id, env.MONDAY_GROUP_NEW_LEADS_ID);
          }

          const hasPhone = !!(pending.phone || classification.extractedPhone);

          if (classification.service === "challah") {
            await safeSendReplyDM(input.senderId!, {
              service: "challah",
              hasPhone,
              answered: true,
            });

            clearPendingClarification("instagram", input.senderId!);
            logger.info(
              { senderId: input.senderId, mondayItemId: pending.monday_item_id, service: "challah" },
              "Pending clarification resolved — service answered",
            );

            if (hasRow) {
              void maybeSendUmanWelcome({
                senderId: input.senderId!,
                mondayItemId: pending.monday_item_id,
                service: "challah",
                phone: pending.phone ?? classification.extractedPhone,
              }).catch((err) => logger.error({ err }, "Uman welcome rejected unexpectedly"));
            }

            return await settle({ itemId: pending.monday_item_id, classification });
          }

          // uman — ask WHICH trip, unless she already named one in this message or gave a date
          // earlier (remembered on the pending). Her answer's own trip wins over the remembered one.
          const trip = detectTrip(input.messageText) ?? opts.tripHint ?? pending.trip ?? null;
          if (!env.IG_TRIP_REPLIES_ENABLED) {
            clearPendingClarification("instagram", input.senderId!);
            logger.info(
              { senderId: input.senderId, mondayItemId: pending.monday_item_id },
              "Trip replies paused — uman answered, conversation closed without the trip question",
            );
            // Any number she gave by DM in this conversation is thanked now: when it arrived she
            // was asked the service question instead, so this is the first thank-you.
            if (classification.extractedPhone || (pending.phone && gaveByDm)) {
              if (!opts.skipPhoneThanks) await safeSendPhoneThanks(input.senderId!);
            } else {
              await sendPausedUmanReply(input.senderId!, { phoneInMessage: false, thank: false });
            }
          } else if (trip !== null) {
            await safeSendTripReply(input.senderId!, { trip, hasPhone });
            clearPendingClarification("instagram", input.senderId!);
            logger.info(
              { senderId: input.senderId, mondayItemId: pending.monday_item_id, trip },
              "Pending clarification resolved — uman + trip answered",
            );
          } else {
            advanceToTripStage("instagram", input.senderId!);
            await safeSendTripAsk(input.senderId!);
            logger.info(
              { senderId: input.senderId, mondayItemId: pending.monday_item_id },
              "Pending clarification advanced to trip stage — asked which trip",
            );
          }

          if (hasRow) {
            void maybeSendUmanWelcome({
              senderId: input.senderId!,
              mondayItemId: pending.monday_item_id,
              service: "uman",
              phone: pending.phone ?? classification.extractedPhone,
            }).catch((err) => logger.error({ err }, "Uman welcome rejected unexpectedly"));
          }

          return await settle({ itemId: pending.monday_item_id, classification });
        }

        // (b) Still no service. Capture a phone if she offered one, then re-ask
        // (under the cap). If she ghosts we never get here — no proactive sends.
        // A date she mentions meanwhile is remembered for her eventual "uman"; the upsert
        // overwrites the whole row, so every write below must carry the remembered trip along.
        const rememberedTrip = detectTrip(input.messageText) ?? pending.trip;
        if (classification.interested && capturedPhone) {
          if (hasRow) await updateItemPhone(pending.monday_item_id, capturedPhone);
          upsertPendingClarification({
            platform: "instagram",
            senderId: input.senderId!,
            mondayItemId: pending.monday_item_id,
            phone: capturedPhone,
            trip: rememberedTrip,
          });
          if (hasRow && live.groupId !== env.MONDAY_GROUP_NEW_LEADS_ID) {
            await moveItemToGroup(pending.monday_item_id, env.MONDAY_GROUP_NEW_LEADS_ID);
          }
        } else if (rememberedTrip !== pending.trip) {
          upsertPendingClarification({
            platform: "instagram",
            senderId: input.senderId!,
            mondayItemId: pending.monday_item_id,
            phone: pending.phone,
            trip: rememberedTrip,
          });
        }

        if (pending.reask_count < MAX_REASKS) {
          await safeSendServiceQuestion(input.senderId!);
          incrementReaskCount("instagram", input.senderId!);
          logger.info(
            {
              senderId: input.senderId,
              mondayItemId: pending.monday_item_id,
              reaskCount: pending.reask_count + 1,
            },
            "Pending clarification — re-asked service question",
          );
        } else {
          logger.info(
            { senderId: input.senderId, mondayItemId: pending.monday_item_id },
            "Pending clarification re-ask cap reached — staying silent",
          );
        }
        return await settle({ itemId: pending.monday_item_id, classification });
      }
    } catch (err) {
      if (err instanceof MondayRateLimitError || (hasRow && classification.extractedPhone)) {
        return deferUpdatePathFailure(input, classification, pending.monday_item_id, pending.phone, err);
      }
      throw err;
    }
  }

  const existing = input.senderId
    ? findKnownSender("instagram", input.senderId)
    : null;

  if (existing) {
    const mondayItemId = existing.monday_item_id;

    // Persist a newly-offered phone to SQLite BEFORE the first Monday await in
    // this branch, so it survives even if every Monday call below fails.
    const capturedPhone = phoneToWrite(classification, input.messageText, existing.phone);
    if (capturedPhone) {
      updateSenderPhone("instagram", input.senderId!, capturedPhone);
    }
    if (classification.extractedPhone) markPhoneGivenByDm(input.senderId!);

    try {
      const live = await getItemBoardAndGroup(mondayItemId);

      if (live === null || live.boardId !== env.MONDAY_BOARD_CRM_ID) {
        logger.warn(
          { senderId: input.senderId, mondayItemId, liveBoardId: live?.boardId ?? null },
          "Stale known_senders mapping — treating sender as new",
        );
        deleteKnownSenderByItemId(mondayItemId);
        deletePendingByItemId(mondayItemId);
        stalePhone = existing.phone;
      } else {
        // Live row on CRM — update last IG message on every message.
        await updateLastIgMessage(mondayItemId, input.messageText);

        // Phone capture + re-file run on EVERY message, even a not-interested one:
        // a tracked lead handing over a number should always move back to new-leads,
        // regardless of how that single message happens to classify.
        if (capturedPhone) {
          await updateItemPhone(mondayItemId, capturedPhone);
          logger.info(
            { senderId: input.senderId, mondayItemId },
            "Updated phone on existing lead instead of creating duplicate",
          );
        }

        // Thank-you for a number: everyone but challah (silent), a lead whose service is still
        // unknown included. Due for a new number and for her first in 7 days, so a woman we asked
        // again and who re-sends the number on file is thanked, and one sent twice is not.
        // Best-effort by design: if a Monday 429 aborts this branch first, the phone is already
        // safe (SQLite + queue drain) but the thanks is skipped for good.
        const serviceKey = classification.service ?? mapItemServiceToKey(live.service);
        if (serviceKey !== "challah" && !opts.skipPhoneThanks && thankYouDue(classification, existing.phone, gaveByDm)) {
          await safeSendPhoneThanks(input.senderId!);
        }

        // A phone always pulls a tracked lead back to new-leads — even on a not-interested
        // message (phone presence is the sole gate). Without a phone she stays wherever her
        // row is: a missing phone never moves anyone.
        const phone = classification.extractedPhone ?? existing.phone;
        if (phone && live.groupId !== env.MONDAY_GROUP_NEW_LEADS_ID) {
          await moveItemToGroup(mondayItemId, env.MONDAY_GROUP_NEW_LEADS_ID);
          logger.info(
            {
              senderId: input.senderId,
              mondayItemId,
              fromGroupId: live.groupId,
              target: env.MONDAY_GROUP_NEW_LEADS_ID,
            },
            "Returning lead re-filed by phone presence",
          );
        }

        // An existing CRM lead who hands over a phone gets the Uman welcome no
        // matter how THIS message classifies — they were already classified
        // interested when the row was created, so we never re-require it. Runs
        // ABOVE the not-interested gate (a bare-number reply often classifies
        // not-interested). Fire-and-forget — it has its own inter-bubble delay, so
        // we don't hold the Meta webhook open. Service comes from this message or
        // the stored Monday label.
        void maybeSendUmanWelcome({
          senderId: input.senderId!,
          mondayItemId,
          service: classification.service ?? mapItemServiceToKey(live.service),
          phone,
        }).catch((err) => logger.error({ err }, "Uman welcome rejected unexpectedly"));

        if (!classification.interested) {
          logger.info(
            {
              senderUsername: input.senderUsername,
              confidence: classification.confidence,
            },
            "Lead classified as not interested — phone/move/welcome applied, skipping service update",
          );
          return { itemId: mondayItemId, classification };
        }

        // Fill the service column only if it is currently empty — never overwrite
        // a confirmed service from a casual (possibly misclassified) mention.
        if (classification.service !== null && live.service === null) {
          await safeUpdateService(mondayItemId, classification.service);
        }

        // Paused between trips: a known lead asking about uman gets the Uman text, the ones whose
        // phone we already have included. A number this very message carried was thanked above
        // and is never also asked for.
        if (classification.service === "uman") {
          await sendPausedUmanReply(input.senderId!, {
            phoneInMessage: !!classification.extractedPhone,
            thank: false,
          });
        }

        return { itemId: mondayItemId, classification };
      }
    } catch (err) {
      if (err instanceof MondayRateLimitError || classification.extractedPhone) {
        return deferUpdatePathFailure(input, classification, mondayItemId, existing.phone, err);
      }
      throw err;
    }
  }

  // Queue-aware guard — this sender already has a create durably deferred in
  // monday_lead_queue (awaiting a rate-limit reset). Merge this message into
  // that row and stay silent, REGARDLESS of this message's interested flag —
  // a bare phone number often classifies not-interested, and that phone is
  // exactly the datum this guard must not drop. Firing another first-contact
  // DM here would duplicate it (no known_senders row exists yet to dedup on),
  // and creating directly would race the drain into a duplicate CRM row once
  // it succeeds.
  if (input.senderId) {
    const queued = findQueuedLeadBySender("instagram", input.senderId);
    if (queued) {
      if (classification.extractedPhone) markPhoneGivenByDm(input.senderId);
      enqueueMondayLead({
        platform: "instagram",
        senderId: input.senderId,
        senderUsername: input.senderUsername,
        displayName: queued.display_name,
        phone: classification.extractedPhone ?? stalePhone,
        service: classification.service,
        messageText: input.messageText,
        source: "instagram",
        igMessages: [input.messageText],
      });
      logger.info(
        { senderId: input.senderId },
        "Message from an already-queued sender — merged into monday_lead_queue, no DM sent",
      );
      return { itemId: null, classification };
    }
  }

  // A lead held for lack of a phone (pending question or not): her record is the one to use.
  const held = input.senderId ? findHeldLead("instagram", input.senderId) : null;
  if (held) return handleHeldLead(input, classification, held, opts);

  if (!classification.interested) {
    // No record of her at all (not known, held, queued or pending), a message that is little more
    // than a phone number: saved even though the classifier sees no interest in it.
    if (
      input.senderId &&
      hasEnoughDigits(classification.extractedPhone) &&
      isLittleMoreThanPhone(input.messageText) &&
      !wasKnifeDmSentRecently(input.senderId)
    ) {
      return saveBarePhoneLead(input, classification, classification.extractedPhone, stalePhone);
    }
    logger.info(
      {
        senderUsername: input.senderUsername,
        confidence: classification.confidence,
      },
      "Lead classified as not interested — skipping Monday create/update",
    );
    return { itemId: null, classification };
  }

  // New-sender path (existing === null, interested).

  // Decide the effective service BEFORE the clarification. Only a trip's NAME ("מעוניינת בחנוכה"),
  // or a trip word she commented, says uman by itself; a date or a month alone may be a challah
  // event's date, so it waits for the "challah or uman?" question and is remembered for her answer.
  const trip = detectTrip(input.messageText) ?? opts.tripHint ?? null;
  const namedTrip = detectTripName(input.messageText) ?? opts.tripHint ?? null;
  const treatAsUman = classification.service === "uman" || (classification.service === null && namedTrip !== null);
  const effectiveService: "uman" | "challah" | null = treatAsUman ? "uman" : classification.service;

  // A vague ("challah or uman?") message from someone we recently DMed the
  // knife-sale pitch to is more likely a knife-order follow-up than a fresh
  // service inquiry — suppress the ask-service question and create nothing.
  // Only the genuinely vague case (no service AND no trip name) is suppressed —
  // an explicit service or a named trip is unaffected; a bare date is as vague as any.
  if (
    classification.service === null &&
    namedTrip === null &&
    input.senderId &&
    wasKnifeDmSentRecently(input.senderId)
  ) {
    logger.info(
      { senderId: input.senderId },
      "Vague DM from recent knife-DM recipient — suppressing ask-service (likely knife order follow-up)",
    );
    return { itemId: null, classification };
  }

  let igUsername: string | null = null;
  // The profile lookup usually fails for someone who only commented and never DMed us, so
  // the username the event itself carried is the next best name for her row.
  let displayName = input.senderUsername ?? "Unknown IG lead";
  if (input.senderId) {
    const profile = await fetchIgProfile(input.senderId);
    if (profile?.username) {
      igUsername = profile.username;
      displayName = profile.username;
    }
  }

  const phone = classification.extractedPhone ?? stalePhone;
  const phoneInMessage = !!classification.extractedPhone;

  // Nothing to key a held lead or a known sender on (a dev injection): create her row directly.
  if (!input.senderId) {
    const { itemId } = await createLeadRow({
      name: displayName,
      phone,
      service: effectiveService,
      source: "instagram",
    });
    await updateLastIgMessage(itemId, input.messageText);
    return { itemId, classification };
  }
  const senderId = input.senderId;
  const username = igUsername ?? input.senderUsername;

  // Pending needs opening whenever the trip question or the service question is still
  // outstanding — i.e. whenever we're not already fully answered (challah, or uman + known trip).
  // A vague lead can carry a date-trip, so the service question is outstanding regardless of
  // `trip`. While trip replies are paused no "which trip?" conversation is opened, so nothing
  // stale fires when the pause lifts.
  const openClarification =
    effectiveService === null || (effectiveService === "uman" && trip === null && env.IG_TRIP_REPLIES_ENABLED);
  const clarificationStage: "service" | "trip" = effectiveService === "uman" ? "trip" : "service";

  if (phone === null) {
    // No phone, so no Monday row: she is remembered here and saved once she sends a number.
    holdLead({
      platform: "instagram",
      senderId,
      senderUsername: username,
      displayName,
      service: effectiveService,
      messages: [input.messageText],
    });
    if (openClarification) {
      upsertPendingClarification({
        platform: "instagram",
        senderId,
        mondayItemId: "",
        phone: null,
        stage: effectiveService === null ? "service" : "trip",
        trip: effectiveService === null ? trip : null,
      });
    }
    logger.info({ senderId, service: effectiveService }, "Interested lead without a phone — held, no Monday call");
    await sendFirstContactSequence(senderId, effectiveService, trip, null, false);
    return { itemId: null, classification };
  }

  if (phoneInMessage) markPhoneGivenByDm(senderId);

  const outcome = await saveLeadWithPhone({
    senderId,
    username,
    displayName,
    phone,
    alsoSearchPhones: stalePhone ? [stalePhone] : [],
    service: effectiveService,
    messages: [input.messageText],
    clarification: openClarification ? { stage: clarificationStage } : undefined,
  });

  if (outcome.kind === "booked") {
    // No row, but she is answered like everyone else asking about Uman (paused mode only; with trip
    // replies on, an already-booked woman is left alone as before).
    if (effectiveService === "uman") {
      await sendPausedUmanReply(senderId, { phoneInMessage, thank: phoneInMessage });
    }
    return { itemId: null, classification };
  }

  if (outcome.kind === "queued") {
    // No mondayItemId yet, so this skips the welcome (see sendFirstContactSequence) —
    // Monday's own create_item lead-ready webhook fires it once the queue creates the row.
    await sendFirstContactSequence(senderId, effectiveService, trip, phone, phoneInMessage);
    return { itemId: null, classification };
  }

  const { itemId } = outcome;
  // Entry B step 1 — vague lead (no service, no trip name). The date she gave, if any, rides
  // along for her answer to the service question.
  if (effectiveService === null) {
    upsertPendingClarification({ platform: "instagram", senderId, mondayItemId: itemId, phone, trip });
  } else if (openClarification) {
    // Service is known (uman) but the trip is not — ask which trip.
    upsertPendingClarification({ platform: "instagram", senderId, mondayItemId: itemId, phone, stage: "trip" });
  }
  await sendFirstContactSequence(senderId, effectiveService, trip, phone, phoneInMessage, itemId);
  return { itemId, classification };
}

// A lead reaches Monday only through the message that carries her number, so that message must not
// depend on the classifier (OpenRouter was out of credit on 2026-10-28). When it fails and the text
// holds a number, the message goes on as one the classifier saw no interest in, number attached:
// the known, pending, held and bare-number rules then save her as usual. Without a number, the
// error is thrown as before and the message is retried.
async function classifyKeepingPhone(input: {
  messageText: string;
  senderUsername?: string;
  senderId?: string;
}): Promise<Classification> {
  try {
    return await classifyLead(input);
  } catch (err) {
    const phone = extractPhoneFallback(input.messageText);
    if (phone === null) throw err;
    logger.error(
      { err, senderId: input.senderId },
      "Classifier failed — continuing with the phone number found in the message",
    );
    return {
      interested: false,
      service: null,
      extractedName: null,
      extractedPhone: phone,
      confidence: 0,
      rawResponse: "classifier-unavailable",
    };
  }
}

// A bare trip word carries no signal the LLM can use (it judged "כסלו"
// not-interested in prod), so the classification is synthesised instead.
function triggerClassification(text: string): Classification {
  return {
    interested: true,
    service: "uman",
    extractedName: null,
    extractedPhone: extractPhoneFallback(text),
    confidence: 1,
    rawResponse: "trip-trigger",
  };
}

// The story promised details to anyone who writes the word. Bookkeeping (pending,
// known lead, queue, new row, service-board dedup) runs through the normal path;
// the finally guarantees she gets this trip's reply even where that path sends
// nothing (existing lead, already on a service board, Monday down or erroring).
// safeSendTripReply's 24h guard makes the finally a no-op when the path already sent it.
async function processTripTrigger(
  input: {
    messageText: string;
    senderId?: string;
    senderUsername?: string;
    messageId?: string;
  },
  trip: Trip,
  classification: Classification,
): Promise<{ itemId: string | null; classification: Classification }> {
  const senderId = input.senderId!;

  // Read BEFORE processing: the stale-mapping paths delete these rows.
  const pending = getPendingClarification("instagram", senderId);
  const known = findKnownSender("instagram", senderId);
  const queued = findQueuedLeadBySender("instagram", senderId);
  const hasPhone = !!(
    classification.extractedPhone ??
    pending?.phone ??
    known?.phone ??
    queued?.phone
  );
  const replyDue = !wasTripReplySentRecently(senderId, trip);

  logger.info(
    { senderId, trip, hasPhone, replyDue },
    "IG trip trigger word — routed without the classifier",
  );

  try {
    // The PHONE_PRESENT trip reply already says "תודה, ניצור קשר בהקדם", so a
    // separate thanks bubble would duplicate it — but when the 24h guard is about
    // to block the reply, the thanks must still go out or she gets nothing. The same
    // holds while trip replies are paused.
    return await processClassifiedMessage(input, classification, {
      skipPhoneThanks: replyDue && env.IG_TRIP_REPLIES_ENABLED,
    });
  } finally {
    await safeSendTripReply(senderId, { trip, hasPhone });
  }
}

/**
 * Lead bookkeeping for someone whose trip-word COMMENT already got its private reply.
 * Runs the regular lead path — pending resolved, known lead updated and re-filed, stale
 * mapping healed, queued sender merged, a new one deduped against the active Uman board
 * and given a row + known_sender, a Monday 429 deferred to the queue — with every DM
 * suppressed (see dmSuppression) and no phone: a public comment is never mined for one.
 * `trip` is the hint that keeps the path from asking which trip she meant.
 */
export async function recordTripCommentLead(input: {
  senderId: string;
  senderUsername?: string;
  commentText: string;
  trip: Trip;
}): Promise<void> {
  await runForSender(input.senderId, () => {
    // The CRM's own copy of her lead, started first and never waited for (meta.crm.ts).
    copyTripCommentToCrm(input);
    return dmSuppression.run(true, () =>
      processClassifiedMessage(
        { messageText: input.commentText, senderId: input.senderId, senderUsername: input.senderUsername },
        {
          interested: true,
          service: "uman",
          extractedName: null,
          extractedPhone: null,
          confidence: 1,
          rawResponse: "trip-comment",
        },
        { tripHint: input.trip },
      ),
    );
  });
}

// The first DM she can actually receive after a trip-word comment: the flyer the private
// reply could not carry, then one thank-you. Never throws — it runs inside a finally.
async function sendOwedFlyersAndThanks(senderId: string, owed: Trip[]): Promise<void> {
  try {
    // Synchronous, before any await: of two phone messages in flight only one consume
    // succeeds per trip, so the flyer and the thank-you go out once.
    const consumed = owed.filter((trip) => consumeOwedCommentFlyer(senderId, trip));
    for (const trip of consumed) await safeSendFlyer(senderId, trip);
    if (consumed.length > 0) await safeSendPhoneThanks(senderId);
  } catch (err) {
    logger.warn({ err, senderId }, "Owed comment flyer bookkeeping failed — continuing (non-fatal)");
  }
}

// She was DMed by private reply after commenting a trip word and is now answering. Nothing
// she writes needs the classifier or a reply: the lead is recorded quietly, and the one
// message worth answering — a phone number — gets the owed flyer + a thank-you.
async function handleCommentFollowUp(
  input: { messageText: string; senderId: string; senderUsername?: string; messageId?: string },
  owed: Trip[],
  trigger: Trip | null,
): Promise<{ itemId: string | null; classification: Classification }> {
  const { senderId } = input;
  const phone = extractPhoneFallback(input.messageText);
  const classification: Classification = {
    interested: phone !== null,
    service: phone !== null ? "uman" : null,
    extractedName: null,
    extractedPhone: phone,
    confidence: 1,
    rawResponse: "comment-follow-up",
  };

  logger.info(
    { senderId, owed, trigger, hasPhone: phone !== null },
    "IG reply to a trip-word comment — routed without the classifier",
  );

  if (input.messageId) {
    markMessageProcessed("meta", input.messageId);
  }

  // The CRM's own copy of her message, started first and never waited for (meta.crm.ts).
  copyDmToCrm(input, classification, { tripHint: trigger ?? owed[0] });

  try {
    return await dmSuppression.run(true, () =>
      processClassifiedMessage(input, classification, { tripHint: trigger ?? owed[0] }),
    );
  } catch (err) {
    if (input.messageId) {
      unmarkMessageProcessed("meta", input.messageId);
    }
    throw err;
  } finally {
    // Outside the suppression scope on purpose — these are real sends.
    if (phone !== null) await sendOwedFlyersAndThanks(senderId, owed);
  }
}

// One sender's messages are handled one at a time: Meta sends each as its own request, so her
// "אומן" and the phone number a second later would otherwise both read the same state.
export function handleIncomingMessage(input: {
  messageText: string;
  senderId?: string;
  senderUsername?: string;
  messageId?: string;
}): Promise<{ itemId: string | null; classification: Classification }> {
  const { senderId } = input;
  return senderId ? runForSender(senderId, () => handleOneMessage(input)) : handleOneMessage(input);
}

async function handleOneMessage(input: {
  messageText: string;
  senderId?: string;
  senderUsername?: string;
  messageId?: string;
}): Promise<{ itemId: string | null; classification: Classification }> {
  if (input.messageId && isMessageProcessed("meta", input.messageId)) {
    logger.info({ messageId: input.messageId }, "Skipping duplicate webhook message");
    return {
      itemId: null,
      classification: {
        interested: false,
        service: null,
        extractedName: null,
        extractedPhone: null,
        confidence: 0,
        rawResponse: "",
      },
    };
  }

  const { senderId } = input;
  const owed = senderId ? getOwedCommentTrips(senderId) : [];
  const trip = senderId ? detectTripTrigger(input.messageText) : null;

  // A trigger word for the trip she was already DMed about is not a new request — the
  // private reply was the answer — but a trigger for a DIFFERENT trip still is one.
  if (senderId && owed.length > 0 && (trip === null || owed.includes(trip))) {
    return handleCommentFollowUp({ ...input, senderId }, owed, trip);
  }

  const classification = trip ? triggerClassification(input.messageText) : await classifyKeepingPhone(input);

  if (input.messageId) {
    markMessageProcessed("meta", input.messageId);
  }

  // The CRM's own copy of her message, started first and never waited for (meta.crm.ts).
  copyDmToCrm(input, classification);

  try {
    return trip
      ? await processTripTrigger(input, trip, classification)
      : await processClassifiedMessage(input, classification);
  } catch (err) {
    if (input.messageId) {
      unmarkMessageProcessed("meta", input.messageId);
    }
    throw err;
  }
}
