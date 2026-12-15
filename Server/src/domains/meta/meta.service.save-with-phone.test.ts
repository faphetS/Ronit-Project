import { describe, it, expect, vi, beforeEach } from "vitest";

// Instagram leads reach Monday only once we have a phone number; until then they are held in
// SQLite. These tests run whole conversations against in-memory stand-ins that keep the same
// invariants as the real tables, so what one message saves is what the next one finds.

interface Row { boardId: string; groupId: string; service: string | null }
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
  createLeadRow: vi.fn(async (input: { service: string | null }) => {
    const itemId = `item-${state.nextItem++}`;
    state.rows.set(itemId, { boardId: "crm", groupId: "new_group29179", service: input.service });
    return { itemId };
  }),
  updateItemPhone: vi.fn().mockResolvedValue(undefined),
  updateItemService: vi.fn().mockResolvedValue(undefined),
  updateLastIgMessage: vi.fn().mockResolvedValue(undefined),
  getItemBoardAndGroup: vi.fn(async (id: string): Promise<Row | null> => state.rows.get(id) ?? null),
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
  fetchIgProfile: vi.fn().mockResolvedValue({ id: "p", username: "dina_ig" }),
}));

import { handleIncomingMessage, recordTripCommentLead } from "./meta.service.js";
import { env } from "../../config/env.js";
import * as classify from "../../lib/classify.js";
import * as monday from "../monday/monday.service.js";
import * as webhook from "../monday/monday.webhook.service.js";
import * as db from "../../config/db.js";
import * as outbound from "./meta.outbound.service.js";
import { logger } from "../../config/logger.js";

const S = "ig_dina";
const PHONE = "0501234567";
const NEW_LEADS = env.MONDAY_GROUP_NEW_LEADS_ID;

type C = Awaited<ReturnType<typeof classify.classifyLead>>;
const cls = (over: Partial<C>): C => ({
  interested: true, service: null, extractedName: null, extractedPhone: null, confidence: 0.9, rawResponse: "", ...over,
});
const uman = cls({ service: "uman" });
const vague = cls({});
const justPhone = cls({ interested: false, extractedPhone: PHONE, confidence: 0.2 });
const declined = cls({ interested: false });

let n = 0;
async function say(text: string, c: C, sender = S) {
  vi.mocked(classify.classifyLead).mockResolvedValue(c);
  return handleIncomingMessage({ messageText: text, senderId: sender, senderUsername: "dina_ig", messageId: `m${++n}` });
}

function noMondayCalls(): void {
  expect(monday.createLeadRow).not.toHaveBeenCalled();
  expect(monday.getItemBoardAndGroup).not.toHaveBeenCalled();
  expect(monday.updateLastIgMessage).not.toHaveBeenCalled();
  expect(monday.updateItemPhone).not.toHaveBeenCalled();
  expect(monday.moveItemToGroup).not.toHaveBeenCalled();
  expect(webhook.findLeadOnActiveServiceBoards).not.toHaveBeenCalled();
  expect(db.enqueueMondayLead).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of [state.known, state.held, state.pending, state.queued, state.rows]) m.clear();
  for (const x of [state.phoneGiven, state.umanTextSent, state.knifeSent, state.phoneAskClaimed]) x.clear();
  state.nextItem = 1;
  env.IG_TRIP_REPLIES_ENABLED = false;
  env.IG_UMAN_PHONE_ASK_ENABLED = true;
  vi.mocked(monday.createLeadRow).mockImplementation(async (input) => {
    const itemId = `item-${state.nextItem++}`;
    state.rows.set(itemId, { boardId: env.MONDAY_BOARD_CRM_ID, groupId: NEW_LEADS, service: input.service });
    return { itemId };
  });
  vi.mocked(monday.getItemBoardAndGroup).mockImplementation(async (id) => state.rows.get(id) ?? null);
  vi.mocked(webhook.findLeadOnActiveServiceBoards).mockResolvedValue(null);
  vi.mocked(db.getOwedCommentTrips).mockReturnValue([]);
  vi.mocked(db.consumeOwedCommentFlyer).mockReturnValue(false);
});

describe("A1 — interested, no phone: held, no Monday call", () => {
  it("saves who she is, what she wants and what she wrote, and replies as before (paused: the Uman text)", async () => {
    const result = await say("אומן", uman);

    noMondayCalls();
    expect(result.itemId).toBeNull();
    expect(state.held.get(S)).toMatchObject({
      sender_id: S, sender_username: "dina_ig", display_name: "dina_ig", service: "uman", messages: ["אומן"],
    });
    expect(state.held.get(S)?.first_contact_at).toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(outbound.sendUmanPhoneAsk).toHaveBeenCalledTimes(1);
    expect(state.known.has(S)).toBe(false);
  });

  it("with trip replies on: the trip question, and the question waits on a pending with no Monday item yet", async () => {
    env.IG_TRIP_REPLIES_ENABLED = true;
    await say("אומן", uman);

    noMondayCalls();
    expect(outbound.sendTripAsk).toHaveBeenCalledWith(S);
    expect(state.pending.get(S)).toMatchObject({ monday_item_id: "", stage: "trip" });
  });

  it("challah: the challah reply, held with service challah", async () => {
    await say("הפרשת חלה", cls({ service: "challah" }));

    noMondayCalls();
    expect(state.held.get(S)?.service).toBe("challah");
    expect(outbound.sendReplyDM).toHaveBeenCalledWith(S, { service: "challah", hasPhone: false, answered: false });
  });

  it("a story reply is a DM like any other", async () => {
    await say("אומן 🙏", uman);
    expect(state.held.has(S)).toBe(true);
  });
});

describe("A2 — a held lead sends a phone", () => {
  beforeEach(async () => {
    await say("אומן", uman);
    vi.clearAllMocks();
    vi.mocked(monday.createLeadRow).mockImplementation(async (input) => {
      const itemId = `item-${state.nextItem++}`;
      state.rows.set(itemId, { boardId: env.MONDAY_BOARD_CRM_ID, groupId: NEW_LEADS, service: input.service });
      return { itemId };
    });
    state.held.get(S)!.first_contact_at = "2026-12-14 22:30:00";
  });

  it("saves her in the new-leads group with the phone, her held service, the day she first wrote, and all her messages", async () => {
    const result = await say(PHONE, justPhone);

    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
    expect(monday.createLeadRow).toHaveBeenCalledWith({
      name: "dina_ig", phone: PHONE, service: "uman", source: "instagram", inquiryDate: "2026-12-15",
    });
    expect(monday.updateLastIgMessage).toHaveBeenCalledWith("item-1", ["אומן", PHONE]);
    expect(state.known.get(S)).toEqual({ monday_item_id: "item-1", phone: PHONE });
    expect(state.held.has(S)).toBe(false);
    expect(result.itemId).toBe("item-1");
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
    expect(outbound.sendUmanPhoneAsk).not.toHaveBeenCalled();
  });

  it("this message's service wins over the held one", async () => {
    await say(`חלה ${PHONE}`, cls({ service: "challah", extractedPhone: PHONE }));

    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ service: "challah" }));
    expect(outbound.sendPhoneThanks).not.toHaveBeenCalled();
  });

  it("works with trip replies on too", async () => {
    env.IG_TRIP_REPLIES_ENABLED = true;
    await say(PHONE, justPhone);

    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });

  it("a held challah lead who sends a phone is saved and left in silence", async () => {
    state.held.get(S)!.service = "challah";
    await say(PHONE, justPhone);

    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ service: "challah" }));
    expect(outbound.sendPhoneThanks).not.toHaveBeenCalled();
    expect(outbound.sendReplyDM).not.toHaveBeenCalled();
  });

  it("a held lead whose service is still unknown is saved and thanked", async () => {
    state.held.get(S)!.service = null;
    await say(PHONE, justPhone);

    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ service: null }));
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });

  it("Monday fails when the phone arrives: queued with everything held, held removed, the reply still goes out", async () => {
    vi.mocked(monday.createLeadRow).mockRejectedValue(new Error("HTTP 401"));

    const result = await say(PHONE, justPhone);

    expect(result.itemId).toBeNull();
    expect(db.enqueueMondayLead).toHaveBeenCalledWith(
      expect.objectContaining({
        platform: "instagram", senderId: S, phone: PHONE, service: "uman",
        igMessages: ["אומן", PHONE], inquiryDate: "2026-12-15",
      }),
    );
    expect(state.held.has(S)).toBe(false);
    expect(state.known.has(S)).toBe(false);
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });

  it("already booked on the active service board: no row, held removed, she is still thanked", async () => {
    vi.mocked(webhook.findLeadOnActiveServiceBoards).mockResolvedValue({ boardId: "b", itemId: "x" });

    const result = await say(PHONE, justPhone);

    expect(monday.createLeadRow).not.toHaveBeenCalled();
    expect(result.itemId).toBeNull();
    expect(state.held.has(S)).toBe(false);
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });
});

describe("A3 — a phone in the very first message", () => {
  it("creates the row at once, replies as before, and never holds her", async () => {
    const result = await say(`אומן ${PHONE}`, cls({ service: "uman", extractedPhone: PHONE }));

    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE, service: "uman" }));
    expect(result.itemId).toBe("item-1");
    expect(state.held.size).toBe(0);
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });
});

describe("A4 — nobody we know sends little more than a phone number", () => {
  it.each([
    "0546338010",
    "0507712621. תודה רבה ❤️",
    "0527515761 טליה",
    "היי אשמח שיחזרו אלי ביום ראשון בעזרת השם \n054-350-4808",
  ])("%j → saved in the new-leads group and thanked", async (text) => {
    const result = await say(text, cls({ interested: false, extractedPhone: PHONE }));

    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE, service: null, source: "instagram" }));
    expect(result.itemId).toBe("item-1");
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
    expect(state.known.get(S)?.phone).toBe(PHONE);
  });

  it("service is uman when she was ever sent the Uman text, however long ago", async () => {
    state.umanTextSent.add(S);
    await say(PHONE, justPhone);
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ service: "uman" }));
  });

  it("a longer text with a number that is classified not interested is a pitch: skipped as today", async () => {
    const pitch = `שלום, אנחנו חברת שיווק דיגיטלי ומציעים קידום ממומן לעסקים קטנים במחירים מיוחדים, צרו קשר ${PHONE}`;
    await say(pitch, justPhone);

    noMondayCalls();
    expect(outbound.sendPhoneThanks).not.toHaveBeenCalled();
  });

  it("a recent knife-DM recipient is skipped", async () => {
    state.knifeSent.add(S);
    await say(PHONE, justPhone);

    noMondayCalls();
    expect(outbound.sendPhoneThanks).not.toHaveBeenCalled();
  });

  it("a decline with no number is silent and saves nothing", async () => {
    await say("לא תודה", declined);
    noMondayCalls();
    expect(outbound.sendPhoneThanks).not.toHaveBeenCalled();
    expect(state.held.size).toBe(0);
  });

  it("Monday down: queued with her phone, and she is thanked", async () => {
    vi.mocked(monday.createLeadRow).mockRejectedValue(new Error("down"));
    await say(PHONE, justPhone);

    expect(db.enqueueMondayLead).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE, senderId: S }));
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });
});

describe("A5 — a held lead writes again without a phone", () => {
  it("fills the service only when empty, appends the message, makes no Monday call", async () => {
    await say("היי", vague);
    vi.clearAllMocks();

    await say("אומן", uman);
    await say("חלה", cls({ service: "challah" }));

    noMondayCalls();
    expect(state.held.get(S)).toMatchObject({ service: "uman", messages: ["היי", "אומן", "חלה"] });
  });

  it("replies as a known lead without a phone does: the Uman text once, nothing more on the next uman message", async () => {
    await say("אומן", uman);
    await say("אומן שוב", uman);

    expect(outbound.sendUmanPhoneAsk).toHaveBeenCalledTimes(1);
  });
});

describe("A6 — a known lead with a live row and no phone", () => {
  beforeEach(() => {
    state.known.set(S, { monday_item_id: "row-9", phone: null });
    state.rows.set("row-9", { boardId: env.MONDAY_BOARD_CRM_ID, groupId: "old_no_phone_group", service: null });
  });

  it("an interested message leaves her row where it is", async () => {
    await say("אומן", uman);
    expect(monday.moveItemToGroup).not.toHaveBeenCalled();
    expect(monday.createLeadRow).not.toHaveBeenCalled();
  });

  it("her number then arrives: phone on the row, moved to new leads, thanked", async () => {
    await say(PHONE, justPhone);

    expect(monday.updateItemPhone).toHaveBeenCalledWith("row-9", PHONE);
    expect(monday.moveItemToGroup).toHaveBeenCalledWith("row-9", NEW_LEADS);
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });

  it("her row is gone: the mapping is dropped and she is held like anyone new", async () => {
    state.rows.clear();
    await say("אומן", uman);

    expect(state.known.has(S)).toBe(false);
    expect(monday.createLeadRow).not.toHaveBeenCalled();
    expect(state.held.get(S)?.service).toBe("uman");
  });

  it("her row is gone and she sends only a number: saved as a new lead", async () => {
    state.rows.clear();
    await say(PHONE, justPhone);

    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE }));
  });
});

describe("the vague opener (\"challah or uman?\") with no Monday row", () => {
  const OPEN = "מעוניינת בפרטים";

  beforeEach(async () => {
    await say(OPEN, vague);
    vi.clearAllMocks();
  });

  it("is held with the question open and no Monday item", () => {
    expect(state.held.get(S)?.service).toBeNull();
    expect(state.pending.get(S)).toMatchObject({ monday_item_id: "", stage: "service" });
  });

  it("answered with uman: no Monday call, the question is closed, the Uman text goes out", async () => {
    await say("אומן", uman);

    noMondayCalls();
    expect(state.pending.has(S)).toBe(false);
    expect(state.held.get(S)?.service).toBe("uman");
    expect(outbound.sendUmanPhoneAsk).toHaveBeenCalledTimes(1);
  });

  it("answered with uman, trips on: the trip question follows, still no Monday call", async () => {
    env.IG_TRIP_REPLIES_ENABLED = true;
    await say("אומן", uman);

    noMondayCalls();
    expect(state.pending.get(S)).toMatchObject({ monday_item_id: "", stage: "trip" });
    expect(outbound.sendTripAsk).toHaveBeenCalledWith(S);
  });

  it("answered with challah: the challah reply, no Monday call", async () => {
    await say("חלה", cls({ service: "challah" }));

    noMondayCalls();
    expect(outbound.sendReplyDM).toHaveBeenCalledWith(S, { service: "challah", hasPhone: false, answered: true });
    expect(state.held.get(S)?.service).toBe("challah");
    expect(state.pending.has(S)).toBe(false);
  });

  it("declined without a number: closed in silence, no Monday call", async () => {
    await say("לא מעוניינת", declined);

    noMondayCalls();
    expect(state.pending.has(S)).toBe(false);
    expect(outbound.sendPhoneThanks).not.toHaveBeenCalled();
    expect(outbound.sendUmanPhoneAsk).not.toHaveBeenCalled();
    expect(outbound.sendReplyDM).not.toHaveBeenCalled();
  });

  it("answered with only a number (it classifies as not interested): saved, the question closed, and she is thanked", async () => {
    const result = await say(PHONE, justPhone);

    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE, service: null }));
    expect(monday.updateLastIgMessage).toHaveBeenCalledWith("item-1", [OPEN, PHONE]);
    expect(result.itemId).toBe("item-1");
    expect(state.pending.has(S)).toBe(false);
    expect(state.held.has(S)).toBe(false);
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });

  it("answered with a number the classifier reads as interested but names no service: saved, the question is asked again and points at her row", async () => {
    await say(PHONE, cls({ extractedPhone: PHONE }));

    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
    expect(outbound.sendServiceQuestion).toHaveBeenCalledTimes(1);
    expect(outbound.sendPhoneThanks).not.toHaveBeenCalled();
    expect(state.pending.get(S)?.monday_item_id).toBe("item-1");
  });

  it("the number arrives and Monday is down: queued with the question still owed, held and pending cleared", async () => {
    vi.mocked(monday.createLeadRow).mockRejectedValue(new Error("down"));
    await say(PHONE, cls({ extractedPhone: PHONE }));

    expect(db.enqueueMondayLead).toHaveBeenCalledWith(
      expect.objectContaining({ phone: PHONE, openClarification: true, openClarificationStage: "service", igMessages: [OPEN, PHONE] }),
    );
    expect(state.pending.has(S)).toBe(false);
    expect(state.held.has(S)).toBe(false);
  });
});

describe("two quick messages from one person", () => {
  it("\"אומן\" and then her number a moment later end as exactly one row with phone and service", async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    vi.mocked(classify.classifyLead)
      .mockImplementationOnce(async () => { await gate; return uman; })
      .mockImplementationOnce(async () => justPhone);

    const first = handleIncomingMessage({ messageText: "אומן", senderId: S, senderUsername: "dina_ig", messageId: "race-1" });
    const second = handleIncomingMessage({ messageText: PHONE, senderId: S, senderUsername: "dina_ig", messageId: "race-2" });
    await Promise.resolve();
    releaseFirst();
    await Promise.all([first, second]);

    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE, service: "uman" }));
    expect(state.held.has(S)).toBe(false);
    expect(state.known.get(S)?.phone).toBe(PHONE);
  });

  it("another person's message is not made to wait", async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    vi.mocked(classify.classifyLead)
      .mockImplementationOnce(async () => { await gate; return uman; })
      .mockImplementationOnce(async () => uman);

    const slow = handleIncomingMessage({ messageText: "אומן", senderId: S, messageId: "iso-1" });
    await handleIncomingMessage({ messageText: "אומן", senderId: "other", messageId: "iso-2" });

    expect(state.held.has("other")).toBe(true);
    expect(state.held.has(S)).toBe(false);
    releaseFirst();
    await slow;
    expect(state.held.has(S)).toBe(true);
  });

  it("a failure in one message does not block the next", async () => {
    vi.mocked(classify.classifyLead).mockRejectedValueOnce(new Error("LLM down")).mockResolvedValueOnce(uman);

    const first = handleIncomingMessage({ messageText: "אומן", senderId: S, messageId: "fail-1" });
    const second = handleIncomingMessage({ messageText: "אומן", senderId: S, messageId: "fail-2" });

    await expect(first).rejects.toThrow("LLM down");
    await second;
    expect(state.held.has(S)).toBe(true);
  });
});

describe("the thank-you rule for a number", () => {
  it("a known lead's bare number is thanked once, however many times it is sent in a row", async () => {
    state.known.set(S, { monday_item_id: "row-1", phone: null });
    state.rows.set("row-1", { boardId: env.MONDAY_BOARD_CRM_ID, groupId: NEW_LEADS, service: "טיסה לאומן" });

    await say(PHONE, justPhone);
    await say(PHONE, justPhone);

    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });

  it("a returning customer asked for her number who sends the one on file is thanked, with no second message", async () => {
    state.known.set(S, { monday_item_id: "row-1", phone: PHONE });
    state.rows.set("row-1", { boardId: env.MONDAY_BOARD_CRM_ID, groupId: NEW_LEADS, service: "טיסה לאומן" });

    await say("אומן", uman);
    expect(outbound.sendUmanPhoneAsk).toHaveBeenCalledTimes(1);

    await say(PHONE, justPhone);
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
    expect(outbound.sendUmanPhoneAsk).toHaveBeenCalledTimes(1);
  });
});

describe("C — a trip-word comment, then her phone (the owed flyer)", () => {
  it("the comment holds her with no Monday call and sends nothing; her number saves her, then the flyer and one thank-you", async () => {
    env.IG_TRIP_REPLIES_ENABLED = true;
    await recordTripCommentLead({ senderId: S, senderUsername: "dina_ig", commentText: "חנוכה", trip: "hanukkah" });

    noMondayCalls();
    expect(state.held.get(S)).toMatchObject({ service: "uman", messages: ["חנוכה"] });
    expect(outbound.sendTripAsk).not.toHaveBeenCalled();
    expect(outbound.sendPhoneThanks).not.toHaveBeenCalled();

    vi.mocked(db.getOwedCommentTrips).mockReturnValue(["hanukkah"]);
    vi.mocked(db.consumeOwedCommentFlyer).mockReturnValueOnce(true);
    await handleIncomingMessage({ messageText: PHONE, senderId: S, senderUsername: "dina_ig", messageId: "owed-1" });

    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE, service: "uman" }));
    expect(monday.updateLastIgMessage).toHaveBeenCalledWith("item-1", ["חנוכה", PHONE]);
    expect(outbound.sendFlyerImage).toHaveBeenCalledWith(S, "hanukkah");
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
    expect(state.held.has(S)).toBe(false);
  });
});

describe("a new number reaches Monday", () => {
  const NEW_PHONE = "0522222222";
  const ROW = "row-1";

  beforeEach(() => {
    state.known.set(S, { monday_item_id: ROW, phone: PHONE });
    state.rows.set(ROW, { boardId: env.MONDAY_BOARD_CRM_ID, groupId: NEW_LEADS, service: "טיסה לאומן" });
  });

  it("a bare different number replaces the stored one everywhere, and she is thanked", async () => {
    await say(NEW_PHONE, cls({ interested: false, extractedPhone: NEW_PHONE }));

    expect(state.known.get(S)?.phone).toBe(NEW_PHONE);
    expect(monday.updateItemPhone).toHaveBeenCalledWith(ROW, NEW_PHONE);
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });

  it("a longer message with a different number leaves the stored one alone (it may be someone else's)", async () => {
    const text = `${"אחותי מעוניינת גם, אפשר לחזור אליה במספר שלה בבקשה? תודה רבה ".repeat(2)}${NEW_PHONE}`;
    await say(text, cls({ extractedPhone: NEW_PHONE, service: "uman" }));

    expect(state.known.get(S)?.phone).toBe(PHONE);
    expect(monday.updateItemPhone).not.toHaveBeenCalled();
  });

  it("the same number written another way is not a change", async () => {
    await say("+972501234567", cls({ interested: false, extractedPhone: "972501234567" }));

    expect(monday.updateItemPhone).not.toHaveBeenCalled();
    expect(state.known.get(S)?.phone).toBe(PHONE);
  });

  it("with an open question on her row: the known sender, the question and Monday all take the new number", async () => {
    state.pending.set(S, {
      monday_item_id: ROW, phone: PHONE, reask_count: 0, stage: "service", trip: null, updated_at: "2026-01-01 00:00:00",
    });
    await say(`אומן ${NEW_PHONE}`, cls({ service: "uman", extractedPhone: NEW_PHONE }));

    expect(state.known.get(S)?.phone).toBe(NEW_PHONE);
    expect(monday.updateItemPhone).toHaveBeenCalledWith(ROW, NEW_PHONE);
    expect(vi.mocked((await import("../../lib/conversation.js")).setPendingItemId)).toHaveBeenCalledWith(
      "instagram", S, ROW, NEW_PHONE,
    );
  });
});

describe("a phone survives any Monday error", () => {
  const ROW = "row-1";
  let errorLog: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    state.known.set(S, { monday_item_id: ROW, phone: null });
    vi.mocked(monday.getItemBoardAndGroup).mockRejectedValue(new Error("HTTP 401"));
    errorLog = vi.spyOn(logger, "error").mockImplementation(() => undefined);
  });

  it("known sender, message with a phone: queued like a rate limit, logged at error level, nothing thrown or unmarked", async () => {
    await expect(say(PHONE, justPhone)).resolves.toMatchObject({ itemId: ROW });

    expect(db.enqueueMondayLead).toHaveBeenCalledWith(expect.objectContaining({ senderId: S, phone: PHONE }));
    expect(errorLog).toHaveBeenCalledWith(expect.objectContaining({ senderId: S }), expect.stringContaining("phone deferred"));
    expect(state.known.get(S)?.phone).toBe(PHONE);
  });

  it("known sender, no phone in the message: the error is thrown as before and nothing is queued", async () => {
    await expect(say("אומן", uman)).rejects.toThrow("HTTP 401");
    expect(db.enqueueMondayLead).not.toHaveBeenCalled();
  });

  it("a question open on her row, message with a phone: queued too", async () => {
    state.pending.set(S, {
      monday_item_id: ROW, phone: null, reask_count: 0, stage: "service", trip: null, updated_at: "2026-01-01 00:00:00",
    });

    await expect(say(PHONE, justPhone)).resolves.toBeDefined();

    expect(db.enqueueMondayLead).toHaveBeenCalledWith(expect.objectContaining({ senderId: S, phone: PHONE }));
    expect(errorLog).toHaveBeenCalled();
  });

  it("a question open on her row, no phone: still thrown", async () => {
    state.pending.set(S, {
      monday_item_id: ROW, phone: null, reask_count: 0, stage: "service", trip: null, updated_at: "2026-01-01 00:00:00",
    });
    await expect(say("אומן", uman)).rejects.toThrow("HTTP 401");
  });
});

describe("A4 trusts the classifier's number only when it looks like one", () => {
  it("an order number or code (fewer than 9 digits) never becomes a lead", async () => {
    await say("12345678", cls({ interested: false, extractedPhone: "12345678" }));

    noMondayCalls();
    expect(outbound.sendPhoneThanks).not.toHaveBeenCalled();
  });

  it("nine digits are enough", async () => {
    await say("501234567", cls({ interested: false, extractedPhone: "501234567" }));
    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
  });
});

describe("the classifier is down (OpenRouter out of credit)", () => {
  let errorLog: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorLog = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    vi.mocked(classify.classifyLead).mockReset().mockRejectedValue(new Error("OpenRouter 402"));
  });

  it("a held lead's number is still saved: the row, the held messages and the thank-you", async () => {
    state.held.set(S, {
      sender_id: S, sender_username: "dina_ig", display_name: "dina_ig", service: "uman",
      messages: ["אומן"], first_contact_at: "2026-12-14 22:30:00",
    });

    const result = await handleIncomingMessage({ messageText: PHONE, senderId: S, messageId: "down-1" });

    expect(result.itemId).toBe("item-1");
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ phone: PHONE, service: "uman" }));
    expect(monday.updateLastIgMessage).toHaveBeenCalledWith("item-1", ["אומן", PHONE]);
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
    expect(errorLog).toHaveBeenCalledWith(expect.objectContaining({ senderId: S }), expect.stringContaining("Classifier failed"));
  });

  it("an unknown sender's bare number is still saved", async () => {
    const result = await handleIncomingMessage({ messageText: `0527515761 טליה`, senderId: S, messageId: "down-2" });

    expect(result.itemId).toBe("item-1");
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ phone: "0527515761" }));
    expect(outbound.sendPhoneThanks).toHaveBeenCalledTimes(1);
  });

  it("without a number in the message the error is thrown as before and the message is not marked done", async () => {
    await expect(handleIncomingMessage({ messageText: "אומן", senderId: S, messageId: "down-3" })).rejects.toThrow(
      "OpenRouter 402",
    );
    expect(state.held.size).toBe(0);
  });
});
