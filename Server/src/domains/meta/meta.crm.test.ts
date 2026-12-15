import { beforeEach, describe, expect, it, vi } from "vitest";

// This file is about the CRM writes beside Monday: the real ones, not test-setup.ts's stand-ins.
vi.unmock("../leads-intake/lead-intake.beside.js");

// Instagram DMs (and the lead a trip-word comment makes) also go straight into the CRM, beside main's Monday flow.
// Main's own fakes (meta.service.save-with-phone.test.ts): in-memory stand-ins for the server's Instagram memory, so
// what one message saves is what the next one finds. The CRM's intake is the only new fake.

const state = vi.hoisted(() => ({
  known: new Map<string, { monday_item_id: string; phone: string | null }>(),
  held: new Map<string, {
    sender_id: string; sender_username: string | null; display_name: string;
    service: "uman" | "challah" | null; messages: string[]; first_contact_at: string;
  }>(),
  pending: new Map<string, {
    monday_item_id: string; phone: string | null; reask_count: number;
    stage: "service" | "trip"; trip: "kislev" | "hanukkah" | null; updated_at: string;
  }>(),
  queued: new Map<string, Record<string, unknown>>(),
  rows: new Map<string, { boardId: string; groupId: string; service: string | null }>(),
  phoneGiven: new Set<string>(),
  umanTextSent: new Set<string>(),
  knifeSent: new Set<string>(),
  phoneAskClaimed: new Set<string>(),
  nextItem: 1,
}));

vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

vi.mock("../../lib/dedup.js", () => ({
  isMessageProcessed: vi.fn().mockReturnValue(false),
  markMessageProcessed: vi.fn(),
  unmarkMessageProcessed: vi.fn(),
  findKnownSender: vi.fn((_p: string, id: string) => state.known.get(id) ?? null),
  upsertKnownSender: vi.fn((i: { senderId: string; mondayItemId: string; phone?: string | null }) => {
    state.held.delete(i.senderId);
    state.known.set(i.senderId, { monday_item_id: i.mondayItemId, phone: i.phone ?? null });
  }),
  updateSenderPhone: vi.fn((_p: string, id: string, phone: string) => {
    const k = state.known.get(id);
    if (k) state.known.set(id, { ...k, phone });
    return k?.monday_item_id ?? null;
  }),
  deleteKnownSenderByItemId: vi.fn((item: string) => {
    for (const [id, k] of state.known) if (k.monday_item_id === item) state.known.delete(id);
  }),
}));

vi.mock("../../lib/conversation.js", () => ({
  getPendingClarification: vi.fn((_p: string, id: string) => state.pending.get(id) ?? null),
  upsertPendingClarification: vi.fn((i: {
    senderId: string; mondayItemId: string; phone?: string | null; stage?: "service" | "trip"; trip?: "kislev" | "hanukkah" | null;
  }) => {
    const before = state.pending.get(i.senderId);
    state.pending.set(i.senderId, {
      monday_item_id: i.mondayItemId, phone: i.phone ?? null, reask_count: before?.reask_count ?? 0,
      stage: i.stage ?? "service", trip: i.trip ?? null, updated_at: "2026-01-01 00:00:00",
    });
  }),
  setPendingItemId: vi.fn((_p: string, id: string, item: string, phone: string | null) => {
    const p = state.pending.get(id);
    if (p) state.pending.set(id, { ...p, monday_item_id: item, phone: phone ?? p.phone });
  }),
  incrementReaskCount: vi.fn((_p: string, id: string) => {
    const p = state.pending.get(id);
    if (p) p.reask_count += 1;
    return p?.reask_count ?? 0;
  }),
  advanceToTripStage: vi.fn((_p: string, id: string) => {
    const p = state.pending.get(id);
    if (p) { p.stage = "trip"; p.reask_count = 0; }
  }),
  clearPendingClarification: vi.fn((_p: string, id: string) => { state.pending.delete(id); }),
  deletePendingByItemId: vi.fn(),
}));

vi.mock("../../lib/held-leads.js", () => ({
  findHeldLead: vi.fn((_p: string, id: string) => state.held.get(id) ?? null),
  holdLead: vi.fn((i: {
    senderId: string; senderUsername?: string | null; displayName: string;
    service: "uman" | "challah" | null; messages: string[]; firstContactAt?: string;
  }) => {
    const b = state.held.get(i.senderId);
    const held = {
      sender_id: i.senderId, sender_username: b?.sender_username ?? i.senderUsername ?? null,
      display_name: b?.display_name ?? i.displayName, service: b?.service ?? i.service,
      messages: [...(b?.messages ?? []), ...i.messages].slice(-3),
      first_contact_at: b?.first_contact_at ?? i.firstContactAt ?? "2026-12-14 22:30:00",
    };
    state.held.set(i.senderId, held);
    return held;
  }),
  deleteHeldLead: vi.fn((_p: string, id: string) => { state.held.delete(id); }),
  inquiryDateOf: vi.fn((t: string) => (t.startsWith("2026-12-14 22") ? "2026-12-15" : t.slice(0, 10))),
}));

vi.mock("../../lib/classify.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/classify.js")>()),
  classifyLead: vi.fn(),
}));
vi.mock("../../lib/trip-answer.js", () => ({ judgeTripAnswer: vi.fn().mockResolvedValue("unclear") }));

vi.mock("../monday/monday.service.js", () => ({
  createLeadRow: vi.fn(),
  updateItemPhone: vi.fn().mockResolvedValue(undefined),
  updateItemService: vi.fn().mockResolvedValue(undefined),
  updateLastIgMessage: vi.fn().mockResolvedValue(undefined),
  getItemBoardAndGroup: vi.fn(),
  moveItemToGroup: vi.fn().mockResolvedValue(undefined),
  mapItemServiceToKey: vi.fn((l: string | null | undefined) =>
    !l ? null : l.includes("אומן") ? "uman" : l.includes("חלה") ? "challah" : null),
}));
vi.mock("../monday/monday.webhook.service.js", () => ({
  findLeadOnActiveServiceBoards: vi.fn().mockResolvedValue(null),
}));

vi.mock("../../config/db.js", () => ({
  enqueueMondayLead: vi.fn((i: { senderId: string }) => { state.queued.set(i.senderId, i); }),
  findQueuedLeadBySender: vi.fn((_p: string, id: string) => state.queued.get(id) ?? null),
  wasKnifeDmSentRecently: vi.fn((id: string) => state.knifeSent.has(id)),
  wasTripReplySentRecently: vi.fn().mockReturnValue(false),
  claimTripReply: vi.fn().mockReturnValue(true),
  releaseTripReply: vi.fn(),
  claimUmanPhoneAsk: vi.fn((id: string) => {
    if (state.phoneAskClaimed.has(id)) return false;
    state.phoneAskClaimed.add(id);
    state.umanTextSent.add(id);
    return true;
  }),
  releaseUmanPhoneAsk: vi.fn(),
  markPhoneGivenByDm: vi.fn((id: string) => { state.phoneGiven.add(id); }),
  wasPhoneGivenByDmRecently: vi.fn((id: string) => state.phoneGiven.has(id)),
  wasUmanTextEverSent: vi.fn((id: string) => state.umanTextSent.has(id)),
  getOwedCommentTrips: vi.fn().mockReturnValue([]),
  consumeOwedCommentFlyer: vi.fn().mockReturnValue(false),
}));

vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./meta.outbound.service.js", () => ({
  sendReplyDM: vi.fn().mockResolvedValue(undefined),
  sendServiceQuestion: vi.fn().mockResolvedValue(undefined),
  sendPhoneThanks: vi.fn().mockResolvedValue(undefined),
  sendTripAsk: vi.fn().mockResolvedValue(undefined),
  sendTripReply: vi.fn().mockResolvedValue(true),
  sendFlyerImage: vi.fn().mockResolvedValue(undefined),
  sendUmanPhoneAsk: vi.fn().mockResolvedValue(true),
}));
vi.mock("./meta.profile.service.js", () => ({
  fetchIgProfile: vi.fn().mockResolvedValue({ id: "p", username: "test_profile" }),
}));

// The CRM's intake.
vi.mock("../leads-intake/lead-intake.service.js", () => ({
  receiveLead: vi.fn(async () => ({ queued: false, leadId: "lead-1", created: true })),
  isBookedCustomer: vi.fn(async () => false),
}));

import { env } from "../../config/env.js";
import * as classify from "../../lib/classify.js";
import * as db from "../../config/db.js";
import { crmWritesSettled } from "../leads-intake/lead-intake.beside.js";
import { isBookedCustomer, receiveLead } from "../leads-intake/lead-intake.service.js";
import * as monday from "../monday/monday.service.js";
import * as webhook from "../monday/monday.webhook.service.js";
import * as outbound from "./meta.outbound.service.js";
import { fetchIgProfile } from "./meta.profile.service.js";
import { handleIncomingMessage, recordTripCommentLead } from "./meta.service.js";

const S = "ig-test-1";
const PHONE = "0500000101";
const NEW_LEADS = env.MONDAY_GROUP_NEW_LEADS_ID;

type C = Awaited<ReturnType<typeof classify.classifyLead>>;
const cls = (over: Partial<C>): C => ({
  interested: true, service: null, extractedName: null, extractedPhone: null, confidence: 0.9, rawResponse: "", ...over,
});
const uman = cls({ service: "uman" });
const justPhone = cls({ interested: false, extractedPhone: PHONE, confidence: 0.2 });
const declined = cls({ interested: false });

let n = 0;
async function say(text: string, c: C, sender = S, messageId = `m${++n}`) {
  vi.mocked(classify.classifyLead).mockResolvedValue(c);
  const result = await handleIncomingMessage({ messageText: text, senderId: sender, messageId });
  await crmWritesSettled();
  return result;
}

function liveRow(itemId: string, phone: string | null = null): void {
  state.known.set(S, { monday_item_id: itemId, phone });
  state.rows.set(itemId, { boardId: env.MONDAY_BOARD_CRM_ID, groupId: NEW_LEADS, service: "אומן" });
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of [state.known, state.held, state.pending, state.queued, state.rows]) m.clear();
  for (const x of [state.phoneGiven, state.umanTextSent, state.knifeSent, state.phoneAskClaimed]) x.clear();
  state.nextItem = 1;
  env.IG_TRIP_REPLIES_ENABLED = false;
  env.IG_UMAN_PHONE_ASK_ENABLED = true;
  vi.mocked(monday.createLeadRow).mockReset().mockImplementation(async (input) => {
    const itemId = `item-${state.nextItem++}`;
    state.rows.set(itemId, { boardId: env.MONDAY_BOARD_CRM_ID, groupId: NEW_LEADS, service: input.service });
    return { itemId };
  });
  vi.mocked(monday.getItemBoardAndGroup).mockReset().mockImplementation(async (id) => state.rows.get(id) ?? null);
  vi.mocked(webhook.findLeadOnActiveServiceBoards).mockResolvedValue(null);
  vi.mocked(db.getOwedCommentTrips).mockReturnValue([]);
  vi.mocked(receiveLead).mockReset().mockResolvedValue({ queued: false, leadId: "lead-1", created: true });
  vi.mocked(isBookedCustomer).mockReset().mockResolvedValue(false);
});

describe("an Instagram DM also goes into the CRM", () => {
  it("a new interested sender without a phone: the CRM gets her lead, and Monday gets nothing (she is held, as before)", async () => {
    const result = await say("אומן", uman);

    // The event has no username: the CRM asks Instagram for her profile, and gives up after 10 seconds.
    expect(fetchIgProfile).toHaveBeenCalledWith(S, { signal: expect.any(AbortSignal) });

    expect(receiveLead).toHaveBeenCalledTimes(1);
    expect(receiveLead).toHaveBeenCalledWith({
      source: "instagram",
      name: "test_profile",
      phone: null,
      service: "uman",
      instagram: { id: S, username: "test_profile" },
      message: "אומן",
      note: null,
      inquiry: true,
      quiet: true,
    });
    expect(result.itemId).toBeNull();
    expect(monday.createLeadRow).not.toHaveBeenCalled();
    expect(db.enqueueMondayLead).not.toHaveBeenCalled();
    expect(state.held.get(S)).toMatchObject({ sender_id: S, display_name: "test_profile", service: "uman", messages: ["אומן"] });
    expect(outbound.sendUmanPhoneAsk).toHaveBeenCalledTimes(1);
  });

  it("her number later: the intake is called again with it, and Monday gets her row as before", async () => {
    await say("אומן", uman);
    vi.mocked(receiveLead).mockClear();

    const result = await say(PHONE, justPhone);

    expect(receiveLead).toHaveBeenCalledTimes(1);
    expect(receiveLead).toHaveBeenCalledWith({
      source: "instagram",
      instagram: { id: S, username: null },
      phone: PHONE,
      service: null,
      message: PHONE,
      note: null,
      inquiry: false,
      quiet: true,
    });
    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ name: "test_profile", phone: PHONE, service: "uman", source: "instagram" }));
    expect(result.itemId).toBe("item-1");
    expect(state.known.get(S)).toEqual({ monday_item_id: "item-1", phone: PHONE });
  });

  it("a message from a lead with a Monday row goes onto her CRM lead too, even when Monday fails", async () => {
    liveRow("item-7");
    vi.mocked(monday.getItemBoardAndGroup).mockRejectedValue(new Error("Monday HTTP 401"));

    await expect(say("מתי הטיסה?", uman)).rejects.toThrow("Monday HTTP 401");

    expect(receiveLead).toHaveBeenCalledTimes(1);
    expect(receiveLead).toHaveBeenCalledWith(expect.objectContaining({
      instagram: { id: S, username: null }, service: "uman", message: "מתי הטיסה?", inquiry: false, quiet: true,
    }));
  });

  it("a message without a number from a lead main knows by her number: the CRM gets that number", async () => {
    liveRow("item-7", PHONE);

    await say("מתי הטיסה?", uman);

    expect(receiveLead).toHaveBeenCalledWith(expect.objectContaining({ instagram: { id: S, username: null }, phone: PHONE, inquiry: false }));
  });

  it("a longer message with another number: the CRM gets the number main keeps, not that one", async () => {
    liveRow("item-7", PHONE);

    // More than a number (main's isLittleMoreThanPhone): main leaves the new number out, as someone else's.
    await say("שלום, רציתי לשאול לגבי הטיסה הקרובה לאומן, אפשר לחזור לאחותי במספר 0500000199 בבקשה, תודה רבה", cls({ service: "uman", extractedPhone: "0500000199" }));

    expect(receiveLead).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE }));
  });

  it("a CRM failure doesn't touch Monday's write", async () => {
    vi.mocked(receiveLead).mockRejectedValue(new Error("CRM bug"));

    const result = await say(`אומן ${PHONE}`, cls({ service: "uman", extractedPhone: PHONE }));

    expect(receiveLead).toHaveBeenCalledTimes(1);
    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE, service: "uman" }));
    expect(result.itemId).toBe("item-1");
  });

  it("a message main handles a second time, after a failure, is written to the CRM once", async () => {
    liveRow("item-7");
    vi.mocked(monday.getItemBoardAndGroup).mockRejectedValue(new Error("Monday HTTP 401"));

    await expect(say("שאלה", uman, S, "same-message")).rejects.toThrow();
    await expect(say("שאלה", uman, S, "same-message")).rejects.toThrow();

    expect(monday.getItemBoardAndGroup).toHaveBeenCalledTimes(2);
    expect(receiveLead).toHaveBeenCalledTimes(1);
  });

  it("someone already booked on an upcoming trip gets no CRM lead, and Monday's own check runs as before", async () => {
    vi.mocked(isBookedCustomer).mockResolvedValue(true);

    await say(`אומן ${PHONE}`, cls({ service: "uman", extractedPhone: PHONE }));

    expect(isBookedCustomer).toHaveBeenCalledWith([PHONE]);
    expect(receiveLead).not.toHaveBeenCalled();
    expect(webhook.findLeadOnActiveServiceBoards).toHaveBeenCalledTimes(1);
    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
  });

  it("a bare number from someone new is a lead in both, Uman when she was sent the Uman text", async () => {
    state.umanTextSent.add(S);

    await say(PHONE, justPhone);

    expect(receiveLead).toHaveBeenCalledWith({
      source: "instagram",
      name: "test_profile",
      phone: PHONE,
      service: "uman",
      instagram: { id: S, username: "test_profile" },
      message: PHONE,
      note: null,
      inquiry: true,
      quiet: true,
    });
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE, service: "uman" }));
  });

  it("a message that isn't a lead for main isn't one for the CRM either", async () => {
    await say("תודה רבה", declined);
    state.knifeSent.add(S);
    await say("כמה זה עולה?", cls({}));

    expect(receiveLead).not.toHaveBeenCalled();
    expect(monday.createLeadRow).not.toHaveBeenCalled();
    expect(state.held.has(S)).toBe(false);
  });
});

describe("a trip-word comment's lead also goes into the CRM", () => {
  it("with the trip she asked about as a note, and Monday's bookkeeping as before", async () => {
    await recordTripCommentLead({ senderId: S, senderUsername: "commenter_ig", commentText: "חנוכה", trip: "hanukkah" });
    await crmWritesSettled();

    // The comment carries her username: the CRM doesn't ask Instagram for it.
    expect(vi.mocked(fetchIgProfile).mock.calls.filter(([, opts]) => opts !== undefined)).toEqual([]);
    expect(receiveLead).toHaveBeenCalledTimes(1);
    expect(receiveLead).toHaveBeenCalledWith({
      source: "instagram",
      name: "commenter_ig",
      phone: null,
      service: "uman",
      instagram: { id: S, username: "commenter_ig" },
      message: "חנוכה",
      note: "התעניינה בטיסה חנוכה",
      inquiry: true,
      quiet: true,
    });
    expect(monday.createLeadRow).not.toHaveBeenCalled();
    expect(state.held.get(S)).toMatchObject({ service: "uman", messages: ["חנוכה"] });
    expect(outbound.sendTripAsk).not.toHaveBeenCalled();
  });
});
