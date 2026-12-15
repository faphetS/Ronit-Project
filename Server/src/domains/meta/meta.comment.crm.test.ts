import { beforeEach, describe, expect, it, vi } from "vitest";

// This file is about the CRM writes beside Monday: the real ones, not test-setup.ts's stand-ins.
vi.unmock("../leads-intake/lead-intake.beside.js");

// An "אומן" comment's lead also goes straight into the CRM, beside main's Monday bookkeeping. Main's own fakes
// (meta.comment.service.test.ts); the CRM's intake is the only new one.

const ENV = vi.hoisted(() => ({
  IG_COMMENT_HANDLER_ENABLED: true,
  IG_COMMENT_UMAN_ENABLED: true,
  IG_COMMENT_TRIP_ENABLED: true,
  IG_COMMENT_BLOCKED_REPLY_ENABLED: true,
  IG_PROFESSIONAL_ACCOUNT_ID: "ownerself",
  IG_COMMENT_REPLY_MAX_PER_HOUR: 30,
  IG_COMMENT_KNIFE_MEDIA_ID: "knife-media-1",
  MONDAY_BOARD_CRM_ID: "crm-board",
  MONDAY_GROUP_NEW_LEADS_ID: "NEW_LEADS",
  IG_MSG_COMMENT_REPLY_SENT: "SENT-REPLY",
  IG_MSG_COMMENT_REPLY_BLOCKED: "BLOCKED-REPLY",
}));
vi.mock("../../config/env.js", () => ({ env: ENV }));
vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../lib/dedup.js", () => ({
  isMessageProcessed: vi.fn().mockReturnValue(false),
  markMessageProcessed: vi.fn(),
  findKnownSender: vi.fn().mockReturnValue(null),
  upsertKnownSender: vi.fn(),
  deleteKnownSenderByItemId: vi.fn(),
}));
vi.mock("../../config/db.js", () => ({
  enqueueComment: vi.fn(),
  isCommentQueued: vi.fn().mockReturnValue(false),
  getQueuedComments: vi.fn().mockReturnValue([]),
  deleteQueuedComment: vi.fn(),
  bumpQueuedComment: vi.fn(),
  countCommentDmsSentLastHour: vi.fn().mockReturnValue(0),
  expireOldQueuedComments: vi.fn().mockReturnValue([]),
  enqueueMondayLead: vi.fn(),
  findQueuedLeadBySender: vi.fn().mockReturnValue(null),
  markOwedCommentFlyer: vi.fn(),
  getOwedCommentTrips: vi.fn().mockReturnValue([]),
  wasUmanCommentDmSentRecently: vi.fn().mockReturnValue(false),
  markUmanCommentDm: vi.fn(),
}));
vi.mock("../monday/monday.service.js", () => ({
  createLeadRow: vi.fn().mockResolvedValue({ itemId: "item-1" }),
  updateLastIgMessage: vi.fn().mockResolvedValue(undefined),
  getItemBoardAndGroup: vi.fn().mockResolvedValue(null),
  moveItemToGroup: vi.fn().mockResolvedValue(undefined),
  updateItemService: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../monday/monday.webhook.service.js", () => ({
  findLeadOnActiveServiceBoards: vi.fn().mockResolvedValue(null),
}));
vi.mock("../monday/monday.lead.service.js", () => ({
  saveLeadWithPhone: vi.fn().mockResolvedValue({ kind: "created", itemId: "item-1" }),
}));
vi.mock("../../lib/held-leads.js", () => ({ holdLead: vi.fn() }));
vi.mock("./meta.outbound.service.js", () => ({
  sendCommentPrivateReply: vi.fn().mockResolvedValue("sent"),
  postCommentReply: vi.fn().mockResolvedValue(true),
}));
vi.mock("./meta.service.js", () => ({
  recordTripCommentLead: vi.fn().mockResolvedValue(undefined),
}));

// The CRM's intake.
vi.mock("../leads-intake/lead-intake.service.js", () => ({
  receiveLead: vi.fn(async () => ({ queued: false, leadId: "lead-1", created: true })),
  isBookedCustomer: vi.fn(async () => false),
  instagramLeadIsActive: vi.fn(async () => true),
}));

import * as db from "../../config/db.js";
import * as dedup from "../../lib/dedup.js";
import * as heldLeads from "../../lib/held-leads.js";
import { crmWritesSettled } from "../leads-intake/lead-intake.beside.js";
import { instagramLeadIsActive, isBookedCustomer, receiveLead } from "../leads-intake/lead-intake.service.js";
import * as leadService from "../monday/monday.lead.service.js";
import * as monday from "../monday/monday.service.js";
import type { QueuedComment } from "../../config/db.js";
import { drainCommentQueue, resetCommentDrainPause } from "./meta.comment.service.js";

function queued(overrides: Partial<QueuedComment> = {}): QueuedComment {
  return {
    id: 1,
    comment_id: "c-1",
    commenter_id: "commenter-1",
    commenter_username: "tester",
    recipient_id: "ig-account",
    comment_text: "אומן",
    kind: "uman",
    attempt_count: 0,
    created_at: "2026-06-28 10:00:00",
    ...overrides,
  };
}

function knownLead(phone: string | null = null): void {
  vi.mocked(dedup.findKnownSender).mockReturnValue({ monday_item_id: "item-9", phone });
  vi.mocked(monday.getItemBoardAndGroup).mockResolvedValue({ boardId: "crm-board", groupId: "NEW_LEADS", service: null });
}

async function drain(): Promise<void> {
  await drainCommentQueue();
  await crmWritesSettled();
}

beforeEach(() => {
  vi.clearAllMocks();
  resetCommentDrainPause();
  vi.mocked(dedup.findKnownSender).mockReturnValue(null);
  vi.mocked(db.getQueuedComments).mockReset().mockReturnValue([queued()]);
  vi.mocked(db.wasUmanCommentDmSentRecently).mockReset().mockReturnValue(false);
  vi.mocked(monday.getItemBoardAndGroup).mockReset().mockResolvedValue(null);
  vi.mocked(monday.updateLastIgMessage).mockReset().mockResolvedValue(undefined);
  vi.mocked(leadService.saveLeadWithPhone).mockReset().mockResolvedValue({ kind: "created", itemId: "item-1" });
  vi.mocked(receiveLead).mockReset().mockResolvedValue({ queued: false, leadId: "lead-1", created: true });
  vi.mocked(isBookedCustomer).mockReset().mockResolvedValue(false);
  vi.mocked(instagramLeadIsActive).mockReset().mockResolvedValue(true);
});

describe("an אומן comment's lead also goes into the CRM", () => {
  it("the CRM gets her as a new inquiry, and Monday's bookkeeping is as before (held, no Monday call)", async () => {
    await drain();

    expect(receiveLead).toHaveBeenCalledTimes(1);
    expect(receiveLead).toHaveBeenCalledWith({
      source: "instagram",
      name: "tester",
      phone: null,
      instagram: { id: "commenter-1", username: "tester" },
      service: "uman",
      message: "אומן",
      inquiry: true,
      quiet: true,
    });
    expect(heldLeads.holdLead).toHaveBeenCalledWith({
      platform: "instagram",
      senderId: "commenter-1",
      senderUsername: "tester",
      displayName: "tester",
      service: "uman",
      messages: ["אומן"],
    });
    expect(monday.createLeadRow).not.toHaveBeenCalled();
    expect(db.deleteQueuedComment).toHaveBeenCalledWith(1);
  });

  it("a lead with a Monday row: Monday's row is updated as before, and a Monday failure doesn't stop the CRM write", async () => {
    knownLead();
    vi.mocked(monday.updateLastIgMessage).mockRejectedValue(new Error("Monday HTTP 401"));

    await drain();

    expect(monday.updateLastIgMessage).toHaveBeenCalledWith("item-9", "אומן");
    expect(monday.updateItemService).toHaveBeenCalledWith("item-9", "uman");
    expect(receiveLead).toHaveBeenCalledTimes(1);
    expect(receiveLead).toHaveBeenCalledWith(expect.objectContaining({ instagram: { id: "commenter-1", username: "tester" }, inquiry: true }));
  });

  it("someone main knows by her number: the CRM gets that number too, so her copied lead is found", async () => {
    knownLead("0500000101");

    await drain();

    expect(receiveLead).toHaveBeenCalledWith(
      expect.objectContaining({ phone: "0500000101", instagram: { id: "commenter-1", username: "tester" }, inquiry: true }),
    );
  });

  it("someone already booked on an upcoming trip (by the number the server kept) gets no CRM lead", async () => {
    knownLead("0500000101");
    vi.mocked(isBookedCustomer).mockResolvedValue(true);

    await drain();

    expect(isBookedCustomer).toHaveBeenCalledWith(["0500000101"]);
    expect(receiveLead).not.toHaveBeenCalled();
    expect(monday.updateLastIgMessage).toHaveBeenCalledWith("item-9", "אומן");
  });

  it("a CRM failure doesn't touch Monday's bookkeeping", async () => {
    vi.mocked(receiveLead).mockRejectedValue(new Error("CRM bug"));

    await drain();

    expect(heldLeads.holdLead).toHaveBeenCalledTimes(1);
    expect(db.deleteQueuedComment).toHaveBeenCalledWith(1);
    expect(db.bumpQueuedComment).not.toHaveBeenCalled();
  });
});

describe("a second אומן comment inside the 7 days", () => {
  beforeEach(() => {
    vi.mocked(db.wasUmanCommentDmSentRecently).mockReturnValue(true);
  });

  it("goes onto her active CRM lead, as Monday's row is refreshed", async () => {
    knownLead();

    await drain();

    expect(instagramLeadIsActive).toHaveBeenCalledWith("commenter-1");
    expect(receiveLead).toHaveBeenCalledWith({
      source: "instagram",
      instagram: { id: "commenter-1" },
      message: "אומן",
      inquiry: false,
      quiet: true,
    });
    expect(monday.updateLastIgMessage).toHaveBeenCalledWith("item-9", "אומן");
  });

  it("does nothing in the CRM for someone who isn't a lead, or whose CRM lead is archived or gone", async () => {
    await drain();
    knownLead();
    vi.mocked(instagramLeadIsActive).mockResolvedValue(false);
    await drain();

    expect(receiveLead).not.toHaveBeenCalled();
  });
});
