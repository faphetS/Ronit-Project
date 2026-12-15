import { beforeEach, describe, expect, it, vi } from "vitest";

// This file is about the CRM writes beside Monday: the real ones, not test-setup.ts's stand-ins.
vi.unmock("../leads-intake/lead-intake.beside.js");

vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
// main's fakes for Monday and the server's memory (website.service.test.ts), and a stand-in for the CRM's intake.
vi.mock("../../lib/dedup.js", () => ({
  findKnownSender: vi.fn().mockReturnValue(null),
  upsertKnownSender: vi.fn(),
}));
vi.mock("../../config/db.js", () => ({
  enqueueMondayLead: vi.fn(),
}));
vi.mock("../monday/monday.service.js", () => ({
  createLeadRow: vi.fn().mockResolvedValue({ itemId: "item-1" }),
  findLeadByPhoneAllBoards: vi.fn().mockResolvedValue(null),
  updateLeadRow: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({
  maybeSendUmanWelcome: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../leads-intake/lead-intake.service.js", () => ({
  receiveLead: vi.fn(async () => ({ queued: false, leadId: "lead-1", created: true })),
}));

import { env } from "../../config/env.js";
import * as db from "../../config/db.js";
import * as monday from "../monday/monday.service.js";
import { MondayRateLimitError } from "../monday/monday.client.js";
import { maybeSendUmanWelcome } from "../whatsapp/uman-welcome.service.js";
import { crmWritesSettled } from "../leads-intake/lead-intake.beside.js";
import { receiveLead } from "../leads-intake/lead-intake.service.js";
import { websiteNote } from "./website.crm.js";
import { handleFormSubmission, submitWebsiteLeadToMonday } from "./website.service.js";
import type { WebsiteLead } from "./website.validator.js";

function lead(overrides: Partial<WebsiteLead> = {}): WebsiteLead {
  return {
    name: "Test Lead",
    phone: "0500000101",
    age: 34,
    birth_date: "1992-05-17",
    city: "עיר בדיקה",
    occupation: "בדיקות",
    email: "test@example.com",
    phone_type: "kosher",
    passport: "yes",
    service: "uman",
    ig_id: "ig-test-1",
    utm_source: "instagram",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(monday.createLeadRow).mockResolvedValue({ itemId: "item-1" });
  vi.mocked(monday.findLeadByPhoneAllBoards).mockResolvedValue(null);
});

const CRM_INPUT = {
  source: "landing-page",
  name: "Test Lead",
  phone: "0500000101",
  email: "test@example.com",
  service: "uman",
  instagram: { id: "ig-test-1" },
  note: "מילא/ה את הטופס באתר.\nגיל: 34\nתאריך לידה: 17.05.1992\nעיר: עיר בדיקה\nעיסוק: בדיקות\nסוג טלפון: כשר\nדרכון: יש\nמקור הגעה: instagram",
  inquiry: true,
  quiet: true,
};

describe("a website form also goes into the CRM", () => {
  it("the CRM gets the lead with her answers as a note, and Monday gets exactly what it got before", async () => {
    const result = await handleFormSubmission(lead());
    await crmWritesSettled();

    expect(receiveLead).toHaveBeenCalledTimes(1);
    expect(receiveLead).toHaveBeenCalledWith(CRM_INPUT);
    // Monday, as before: one new row with every answer, the welcome, the result.
    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
    expect(monday.createLeadRow).toHaveBeenCalledWith({
      name: "Test Lead",
      phone: "0500000101",
      service: "uman",
      source: "website",
      age: 34,
      birth_date: "1992-05-17",
      city: "עיר בדיקה",
      occupation: "בדיקות",
      email: "test@example.com",
      phone_type: "kosher",
      passport: "yes",
    });
    expect(maybeSendUmanWelcome).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ itemId: "item-1", action: "created_new", boardId: env.MONDAY_BOARD_CRM_ID });
  });

  it("a Monday failure doesn't stop the CRM write, and the form's answer is Monday's as before", async () => {
    vi.mocked(monday.createLeadRow).mockRejectedValue(new Error("boom"));
    await expect(handleFormSubmission(lead())).rejects.toThrow("boom");

    vi.mocked(monday.createLeadRow).mockRejectedValue(new MondayRateLimitError("daily", 9000, "daily cap"));
    const queued = await handleFormSubmission(lead({ phone: "0500000102" }));
    await crmWritesSettled();

    expect(queued.action).toBe("queued_retry");
    expect(db.enqueueMondayLead).toHaveBeenCalledTimes(1);
    expect(vi.mocked(receiveLead).mock.calls.map(([input]) => input.phone)).toEqual(["0500000101", "0500000102"]);
  });

  it("a CRM failure doesn't touch the Monday write", async () => {
    vi.mocked(receiveLead).mockRejectedValueOnce(new Error("CRM bug"));
    const result = await handleFormSubmission(lead());
    await crmWritesSettled();
    expect(result.action).toBe("created_new");
    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
  });

  it("the Monday queue's replay of a form writes nothing more to the CRM", async () => {
    await submitWebsiteLeadToMonday(lead());
    await crmWritesSettled();
    expect(receiveLead).not.toHaveBeenCalled();
    expect(monday.createLeadRow).toHaveBeenCalledTimes(1);
  });

  it("the note leaves out what she didn't fill, and a form without an Instagram id has none", async () => {
    const bare = lead({ age: undefined, birth_date: undefined, city: " ", occupation: undefined, email: undefined, ig_id: null, phone_type: "regular", passport: "no", utm_source: "direct", service: null });
    expect(websiteNote(bare)).toBe("מילא/ה את הטופס באתר.\nסוג טלפון: רגיל\nדרכון: אין\nמקור הגעה: direct");
    await handleFormSubmission(bare);
    await crmWritesSettled();
    expect(receiveLead).toHaveBeenCalledWith(expect.objectContaining({ email: null, service: null, instagram: null }));
  });
});
