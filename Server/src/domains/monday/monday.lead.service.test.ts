import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../config/db.js", () => ({ enqueueMondayLead: vi.fn() }));
vi.mock("../../lib/dedup.js", () => ({ upsertKnownSender: vi.fn() }));
vi.mock("../../lib/held-leads.js", () => ({ deleteHeldLead: vi.fn() }));
vi.mock("./monday.service.js", () => ({
  createLeadRow: vi.fn(),
  updateLastIgMessage: vi.fn(),
}));
vi.mock("./monday.webhook.service.js", () => ({ findLeadOnActiveServiceBoards: vi.fn() }));

import { saveLeadWithPhone } from "./monday.lead.service.js";
import * as db from "../../config/db.js";
import * as dedup from "../../lib/dedup.js";
import * as held from "../../lib/held-leads.js";
import * as monday from "./monday.service.js";
import * as webhook from "./monday.webhook.service.js";
import { MondayRateLimitError } from "./monday.client.js";

const person = {
  senderId: "s1",
  username: "dina",
  displayName: "dina",
  phone: "0501234567",
  service: "uman" as const,
  messages: ["0501234567"],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(monday.createLeadRow).mockResolvedValue({ itemId: "item-1" });
  vi.mocked(monday.updateLastIgMessage).mockResolvedValue(undefined);
  vi.mocked(webhook.findLeadOnActiveServiceBoards).mockResolvedValue(null);
});

describe("saveLeadWithPhone — the row is created", () => {
  it("creates it with her phone and service, maps the sender to it and writes her message", async () => {
    const outcome = await saveLeadWithPhone(person);

    expect(outcome).toEqual({ kind: "created", itemId: "item-1" });
    expect(monday.createLeadRow).toHaveBeenCalledWith({
      name: "dina",
      phone: "0501234567",
      service: "uman",
      source: "instagram",
      inquiryDate: undefined,
    });
    expect(dedup.upsertKnownSender).toHaveBeenCalledWith({
      platform: "instagram",
      senderId: "s1",
      senderUsername: "dina",
      mondayItemId: "item-1",
      phone: "0501234567",
    });
    expect(monday.updateLastIgMessage).toHaveBeenCalledWith("item-1", "0501234567");
  });

  it("dates the row with the day she first wrote when it is given", async () => {
    await saveLeadWithPhone({ ...person, inquiryDate: "2026-12-14" });
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ inquiryDate: "2026-12-14" }));
  });

  it("writes everything she wrote, in one call, when there are several messages", async () => {
    await saveLeadWithPhone({ ...person, messages: ["אומן", "היי", "0501234567"] });
    expect(monday.updateLastIgMessage).toHaveBeenCalledOnce();
    expect(monday.updateLastIgMessage).toHaveBeenCalledWith("item-1", ["אומן", "היי", "0501234567"]);
  });

  it("is still created when only the message write fails: the row exists, nothing is queued", async () => {
    vi.mocked(monday.updateLastIgMessage).mockRejectedValue(new Error("Monday hiccup"));

    const outcome = await saveLeadWithPhone(person);

    expect(outcome).toEqual({ kind: "created", itemId: "item-1" });
    expect(db.enqueueMondayLead).not.toHaveBeenCalled();
  });
});

describe("saveLeadWithPhone — already booked on the active service board", () => {
  it("looks for her by every phone given and her username, and creates nothing when found", async () => {
    vi.mocked(webhook.findLeadOnActiveServiceBoards).mockResolvedValue({ boardId: "b", itemId: "booked-1" });

    const outcome = await saveLeadWithPhone({ ...person, alsoSearchPhones: ["0509999999"] });

    expect(webhook.findLeadOnActiveServiceBoards).toHaveBeenCalledWith("uman", ["0501234567", "0509999999"], "dina");
    expect(outcome).toEqual({ kind: "booked" });
    expect(monday.createLeadRow).not.toHaveBeenCalled();
    expect(dedup.upsertKnownSender).not.toHaveBeenCalled();
    expect(db.enqueueMondayLead).not.toHaveBeenCalled();
    expect(held.deleteHeldLead).toHaveBeenCalledWith("instagram", "s1");
  });

  it("does not look when no service is known", async () => {
    await saveLeadWithPhone({ ...person, service: null });
    expect(webhook.findLeadOnActiveServiceBoards).not.toHaveBeenCalled();
    expect(monday.createLeadRow).toHaveBeenCalledWith(expect.objectContaining({ service: null }));
  });
});

describe("saveLeadWithPhone — Monday fails", () => {
  const everything = {
    ...person,
    messages: ["אומן", "0501234567"],
    inquiryDate: "2026-12-14",
    clarification: { stage: "trip" as const },
  };

  it.each([
    ["a plain error", new Error("HTTP 401")],
    ["a rate limit", new MondayRateLimitError("daily", 3600, "limit")],
  ])("%s: queues her with everything held, removes the held record and does not throw", async (_name, error) => {
    vi.mocked(monday.createLeadRow).mockRejectedValue(error);

    const outcome = await saveLeadWithPhone(everything);

    expect(outcome).toEqual({ kind: "queued" });
    expect(db.enqueueMondayLead).toHaveBeenCalledWith({
      platform: "instagram",
      senderId: "s1",
      senderUsername: "dina",
      displayName: "dina",
      phone: "0501234567",
      service: "uman",
      messageText: "0501234567",
      source: "instagram",
      openClarification: true,
      openClarificationStage: "trip",
      igMessages: ["אומן", "0501234567"],
      inquiryDate: "2026-12-14",
    });
    expect(held.deleteHeldLead).toHaveBeenCalledWith("instagram", "s1");
    expect(dedup.upsertKnownSender).not.toHaveBeenCalled();
  });

  it("queues her when the service-board lookup is what fails", async () => {
    vi.mocked(webhook.findLeadOnActiveServiceBoards).mockRejectedValue(new Error("boom"));

    expect(await saveLeadWithPhone(person)).toEqual({ kind: "queued" });
    expect(monday.createLeadRow).not.toHaveBeenCalled();
  });

  it("with no question open and no first day given, queues today's date and no clarification", async () => {
    vi.mocked(monday.createLeadRow).mockRejectedValue(new Error("down"));

    await saveLeadWithPhone(person);

    const queued = vi.mocked(db.enqueueMondayLead).mock.calls[0]?.[0];
    expect(queued?.openClarification).toBe(false);
    expect(queued?.inquiryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("the queue drain asks it to throw instead: nothing is queued twice and the held record stays", async () => {
    vi.mocked(monday.createLeadRow).mockRejectedValue(new Error("down"));

    await expect(saveLeadWithPhone(person, { onFailure: "throw" })).rejects.toThrow("down");

    expect(db.enqueueMondayLead).not.toHaveBeenCalled();
    expect(held.deleteHeldLead).not.toHaveBeenCalled();
  });
});
