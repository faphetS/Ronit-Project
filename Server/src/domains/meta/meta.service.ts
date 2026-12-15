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
  upsertKnownSender,
  updateSenderPhone,
  deleteKnownSenderByItemId,
} from "../../lib/dedup.js";
import {
  getPendingClarification,
  upsertPendingClarification,
  incrementReaskCount,
  clearPendingClarification,
  deletePendingByItemId,
  advanceToTripStage,
  type PendingClarification,
} from "../../lib/conversation.js";
import {
  createLeadRow,
  updateItemPhone,
  updateItemService,
  updateLastIgMessage,
  getItemBoardAndGroup,
  moveItemToGroup,
  leadGroupForPhone,
  mapItemServiceToKey,
} from "../monday/monday.service.js";
import { findLeadOnActiveServiceBoards } from "../monday/monday.webhook.service.js";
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
async function sendFirstContactSequence(
  senderId: string,
  service: "uman" | "challah" | null,
  trip: Trip | null,
  phone: string | null,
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
    if (!env.IG_TRIP_REPLIES_ENABLED) {
      if (phone) {
        await safeSendPhoneThanks(senderId);
      } else {
        await safeSendUmanPhoneAsk(senderId);
      }
    }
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

// Shared log-and-skip for a rate limit hit on an UPDATE to an already-existing
// Monday row (pending-clarification or known-sender branches). The row stays
// where it is; if this message carried a phone or service answer that Monday
// never received, durably retry just that write via the queue (merge-safe —
// the upsert coalesces onto any row already queued for this sender).
function handleUpdatePathRateLimit(
  input: { senderId?: string; senderUsername?: string; messageText: string },
  classification: Classification,
  mondayItemId: string,
  currentPhone: string | null,
  err: MondayRateLimitError,
): { itemId: string | null; classification: Classification } {
  logger.warn(
    {
      err,
      senderId: input.senderId,
      mondayItemId,
      extractedPhone: classification.extractedPhone,
    },
    "Monday rate-limited on known-sender/pending update — log-and-skip (row already exists)",
  );

  if (input.senderId && (classification.extractedPhone || classification.service !== null)) {
    enqueueMondayLead({
      platform: "instagram",
      senderId: input.senderId,
      senderUsername: input.senderUsername,
      displayName: input.senderUsername ?? "Unknown IG lead",
      phone: classification.extractedPhone ?? currentPhone,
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
): Promise<{ itemId: string | null; classification: Classification }> {
  const currentPhone = classification.extractedPhone ?? pending.phone;

  if (capturedPhone) {
    await updateItemPhone(pending.monday_item_id, capturedPhone);
  }
  if (currentPhone || classification.interested) {
    const target = leadGroupForPhone(currentPhone);
    if (currentGroupId !== target) {
      await moveItemToGroup(pending.monday_item_id, target);
    }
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
    await safeUpdateService(pending.monday_item_id, "challah");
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
    if (capturedPhone) {
      await safeSendPhoneThanks(input.senderId!);
    } else if (!currentPhone && classification.interested) {
      await safeSendUmanPhoneAsk(input.senderId!);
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
    void maybeSendUmanWelcome({
      senderId: input.senderId!,
      mondayItemId: pending.monday_item_id,
      service: "uman",
      phone: currentPhone,
    }).catch((err) => logger.error({ err }, "Uman welcome rejected unexpectedly"));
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

  // BLOCK 0 — pending service clarification. A pending sender is also a known
  // sender (we created the row + mapping when we asked), so this MUST run before
  // the known-sender branch below or her answer would be silently swallowed.
  const pending = input.senderId
    ? getPendingClarification("instagram", input.senderId)
    : null;

  if (pending) {
    // Persist a newly-offered phone to SQLite BEFORE the first Monday await in
    // this branch, so it survives even if every Monday call below fails.
    const capturedPhone =
      classification.extractedPhone && !pending.phone ? classification.extractedPhone : null;
    if (capturedPhone) {
      updateSenderPhone("instagram", input.senderId!, capturedPhone);
    }

    try {
      const live = await getItemBoardAndGroup(pending.monday_item_id);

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
        await updateLastIgMessage(pending.monday_item_id, input.messageText);

        if (pending.stage === "trip") {
          return await resolvePendingTripStage(
            input,
            classification,
            pending,
            live.groupId,
            capturedPhone,
            opts.tripHint,
          );
        }

        // She explicitly declined mid-clarification → end it and stay silent.
        // Clearing the pending row stops further re-asks and avoids a stale row.
        if (!classification.interested) {
          // A phone handed over even while declining still moves a tracked lead
          // back to new-leads — phone presence is the sole gate. With no phone we
          // leave her where she sits (don't disturb placement on a decline).
          if (capturedPhone) {
            await updateItemPhone(pending.monday_item_id, capturedPhone);
          }
          const declinePhone = classification.extractedPhone ?? pending.phone;
          if (declinePhone) {
            const declineTarget = leadGroupForPhone(declinePhone);
            if (live.groupId !== declineTarget) {
              await moveItemToGroup(pending.monday_item_id, declineTarget);
            }
          }
          clearPendingClarification("instagram", input.senderId!);
          logger.info(
            { senderId: input.senderId, mondayItemId: pending.monday_item_id },
            "Pending lead not interested — clarification cleared, staying silent",
          );
          return { itemId: pending.monday_item_id, classification };
        }

        // (a) She named a service → finalize (challah), or advance to the trip
        // question (uman).
        if (classification.interested && classification.service !== null) {
          await safeUpdateService(pending.monday_item_id, classification.service);

          if (capturedPhone) {
            await updateItemPhone(pending.monday_item_id, capturedPhone);
          }

          const target = leadGroupForPhone(pending.phone ?? classification.extractedPhone);
          if (live.groupId !== target) {
            await moveItemToGroup(pending.monday_item_id, target);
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

            void maybeSendUmanWelcome({
              senderId: input.senderId!,
              mondayItemId: pending.monday_item_id,
              service: "challah",
              phone: pending.phone ?? classification.extractedPhone,
            }).catch((err) => logger.error({ err }, "Uman welcome rejected unexpectedly"));

            return { itemId: pending.monday_item_id, classification };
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
            if (hasPhone) {
              await safeSendPhoneThanks(input.senderId!);
            } else {
              await safeSendUmanPhoneAsk(input.senderId!);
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

          void maybeSendUmanWelcome({
            senderId: input.senderId!,
            mondayItemId: pending.monday_item_id,
            service: "uman",
            phone: pending.phone ?? classification.extractedPhone,
          }).catch((err) => logger.error({ err }, "Uman welcome rejected unexpectedly"));

          return { itemId: pending.monday_item_id, classification };
        }

        // (b) Still no service. Capture a phone if she offered one, then re-ask
        // (under the cap). If she ghosts we never get here — no proactive sends.
        // A date she mentions meanwhile is remembered for her eventual "uman"; the upsert
        // overwrites the whole row, so every write below must carry the remembered trip along.
        const rememberedTrip = detectTrip(input.messageText) ?? pending.trip;
        if (classification.interested && capturedPhone) {
          await updateItemPhone(pending.monday_item_id, capturedPhone);
          upsertPendingClarification({
            platform: "instagram",
            senderId: input.senderId!,
            mondayItemId: pending.monday_item_id,
            phone: capturedPhone,
            trip: rememberedTrip,
          });
          if (live.groupId !== env.MONDAY_GROUP_NEW_LEADS_ID) {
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
        return { itemId: pending.monday_item_id, classification };
      }
    } catch (err) {
      if (err instanceof MondayRateLimitError) {
        return handleUpdatePathRateLimit(
          input,
          classification,
          pending.monday_item_id,
          pending.phone,
          err,
        );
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
    const capturedPhone =
      classification.extractedPhone && !existing.phone ? classification.extractedPhone : null;
    if (capturedPhone) {
      updateSenderPhone("instagram", input.senderId!, capturedPhone);
    }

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
          // Uman-only thank-you for handing over the phone after being asked.
          // capturedPhone is set only the first time a phone arrives (stored
          // phone empties the condition), so this can never re-fire. Best-effort
          // by design: if a Monday 429 aborts this branch first, the phone is
          // already safe (SQLite + queue drain) but the thanks is skipped for
          // good — same silence the lead got before this feature existed.
          const serviceKey = classification.service ?? mapItemServiceToKey(live.service);
          if (serviceKey === "uman" && !opts.skipPhoneThanks) {
            await safeSendPhoneThanks(input.senderId!);
          }
        }

        // Re-file by phone presence. A phone always pulls a tracked lead back to
        // new-leads — even on a not-interested message (phone presence is the sole
        // gate). With no phone, only an *interested* message re-files (into the
        // no-phone group); a not-interested message never disturbs the lead's
        // current placement (e.g. a follow-up group).
        const phone = classification.extractedPhone ?? existing.phone;
        if (phone || classification.interested) {
          const target = leadGroupForPhone(phone);
          if (live.groupId !== target) {
            await moveItemToGroup(mondayItemId, target);
            logger.info(
              { senderId: input.senderId, mondayItemId, fromGroupId: live.groupId, target },
              "Returning lead re-filed by phone presence",
            );
          }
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

        // Paused between trips: a known lead asking about uman with no phone on file is asked
        // for it. `phone` includes one this very message carried, whose thank-you went out
        // above, so a number handed over never also gets the ask.
        if (classification.service === "uman" && !phone) {
          await safeSendUmanPhoneAsk(input.senderId!);
        }

        return { itemId: mondayItemId, classification };
      }
    } catch (err) {
      if (err instanceof MondayRateLimitError) {
        return handleUpdatePathRateLimit(input, classification, mondayItemId, existing.phone, err);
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
      enqueueMondayLead({
        platform: "instagram",
        senderId: input.senderId,
        senderUsername: input.senderUsername,
        displayName: queued.display_name,
        phone: classification.extractedPhone ?? stalePhone,
        service: classification.service,
        messageText: input.messageText,
        source: "instagram",
      });
      logger.info(
        { senderId: input.senderId },
        "Message from an already-queued sender — merged into monday_lead_queue, no DM sent",
      );
      return { itemId: null, classification };
    }
  }

  if (!classification.interested) {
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

  try {
    // Before creating a CRM row, check whether this lead is already on an active
    // service board (applies whenever we can resolve a specific service, whether
    // named explicitly or inferred from a trip mention).
    if (effectiveService !== null) {
      const phones = [classification.extractedPhone, stalePhone].filter(
        (p): p is string => !!p,
      );
      const searchName = igUsername ?? input.senderUsername ?? null;

      const hit = await findLeadOnActiveServiceBoards(effectiveService, phones, searchName);
      if (hit) {
        logger.info(
          {
            senderId: input.senderId,
            boardId: hit.boardId,
            serviceItemId: hit.itemId,
            service: effectiveService,
          },
          "Lead already on active service board — skipping CRM row creation",
        );
        return { itemId: null, classification };
      }
    }

    const { itemId } = await createLeadRow({
      name: displayName,
      phone,
      service: effectiveService,
      source: "instagram",
    });

    if (input.senderId) {
      upsertKnownSender({
        platform: "instagram",
        senderId: input.senderId,
        senderUsername: igUsername ?? input.senderUsername,
        mondayItemId: itemId,
        phone,
      });

      // Entry B step 1 — vague lead (no service, no trip name). Open a clarification
      // right after the row + mapping (both synchronous below) and before any
      // further await, to shrink the window where a fast second message misses it.
      // The date she gave, if any, rides along for her answer to the service question.
      if (effectiveService === null) {
        upsertPendingClarification({
          platform: "instagram",
          senderId: input.senderId,
          mondayItemId: itemId,
          phone,
          trip,
        });
      } else if (effectiveService === "uman" && trip === null && env.IG_TRIP_REPLIES_ENABLED) {
        // Service is known (uman) but the trip is not — ask which trip. While paused no
        // "which trip?" conversation is opened, so nothing stale fires when the pause lifts.
        upsertPendingClarification({
          platform: "instagram",
          senderId: input.senderId,
          mondayItemId: itemId,
          phone,
          stage: "trip",
        });
      }
    }

    await updateLastIgMessage(itemId, input.messageText);

    if (input.senderId) {
      await sendFirstContactSequence(input.senderId, effectiveService, trip, phone, itemId);
    }

    return { itemId, classification };
  } catch (err) {
    // Any Monday failure, not only a rate limit: the row is created BEFORE the reply, so on
    // 2026-12-06..15 a deleted group and then a dead token cost every new lead its reply and the
    // lead itself. The drain retries any error with backoff for 7 days, so deferring is safe.
    if (input.senderId) {
      // Pending needs opening whenever the trip question or the service question
      // is still outstanding — i.e. whenever we're not already fully answered
      // (challah, or uman + known trip). A vague lead can carry a date-trip, so the
      // service question is outstanding regardless of `trip`.
      const openClarification =
        effectiveService === null ||
        (effectiveService === "uman" && trip === null && env.IG_TRIP_REPLIES_ENABLED);
      const openClarificationStage: "service" | "trip" = effectiveService === "uman" ? "trip" : "service";

      enqueueMondayLead({
        platform: "instagram",
        senderId: input.senderId,
        senderUsername: igUsername ?? input.senderUsername,
        displayName,
        phone,
        service: effectiveService,
        messageText: input.messageText,
        source: "instagram",
        openClarification,
        openClarificationStage,
      });

      if (err instanceof MondayRateLimitError) {
        logger.warn(
          { err, senderId: input.senderId },
          "Monday rate-limited on new lead creation — deferred to monday_lead_queue",
        );
      } else {
        logger.error(
          { err, senderId: input.senderId },
          "Monday failed on new lead creation — deferred to monday_lead_queue, reply still sent",
        );
      }

      // No mondayItemId yet, so this skips the welcome (see sendFirstContactSequence) —
      // Monday's own create_item lead-ready webhook fires it once the queue creates the row.
      await sendFirstContactSequence(input.senderId, effectiveService, trip, phone);

      return { itemId: null, classification };
    }
    throw err;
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
  await dmSuppression.run(true, () =>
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

export async function handleIncomingMessage(input: {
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

  const classification = trip ? triggerClassification(input.messageText) : await classifyLead(input);

  if (input.messageId) {
    markMessageProcessed("meta", input.messageId);
  }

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
