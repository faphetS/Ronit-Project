import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Response } from "express";

// This file is about the CRM writes beside Monday: the real ones, not test-setup.ts's stand-ins.
vi.unmock("../leads-intake/lead-intake.beside.js");

vi.mock("../../config/env.js", () => ({ env: { MONDAY_WEBHOOK_SECRET: "" } }));
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("./monday.client.js", () => ({ gql: vi.fn() }));
vi.mock("./monday.webhook.service.js", () => ({ moveClosedItem: vi.fn() }));
vi.mock("./monday.service.js", () => ({ getItemServiceAndPhone: vi.fn() }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../../config/db.js", () => ({ enqueueMondayLead: vi.fn() }));
vi.mock("../monday-copy/monday-copy.cron.js", () => ({ leadChangedInMonday: vi.fn() }));
// The CRM's intake: what the fallback hands it is the point here.
vi.mock("../leads-intake/lead-intake.service.js", () => ({
  receiveLead: vi.fn(async () => ({ queued: false, leadId: "lead-1", created: true })),
}));

import { enqueueMondayLead } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import { crmWritesSettled } from "../leads-intake/lead-intake.beside.js";
import { receiveLead } from "../leads-intake/lead-intake.service.js";
import { handleLeadFallback } from "./monday.controller.js";

/**
 * The n8n Facebook lead-ad fallback (review 2, minor 11): when n8n's own Monday create fails it posts the lead here, and
 * main queues it for Monday. The CRM now gets it too, beside that, quiet like the other sources.
 */

function res(): Response & { json: ReturnType<typeof vi.fn>; status: ReturnType<typeof vi.fn> } {
  const response = { json: vi.fn(), status: vi.fn() } as unknown as Response & {
    json: ReturnType<typeof vi.fn>;
    status: ReturnType<typeof vi.fn>;
  };
  response.status.mockReturnValue(response);
  return response;
}

async function post(body: Record<string, unknown>) {
  const response = res();
  await handleLeadFallback({ body } as unknown as Parameters<typeof handleLeadFallback>[0], response);
  await crmWritesSettled();
  return response;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(receiveLead).mockResolvedValue({ queued: false, leadId: "lead-1", created: true });
});

describe("the n8n lead-ad fallback also writes to the CRM", () => {
  it("a lead with a phone goes into the CRM, quiet, and Monday's queue gets exactly what it got before", async () => {
    const body = { full_name: "דנה טסט", phone972: "972500000101", email: "test1@example.com", inquiryDate: "2026-12-15" };
    const response = await post(body);

    expect(receiveLead).toHaveBeenCalledTimes(1);
    expect(receiveLead).toHaveBeenCalledWith({
      source: "facebook",
      name: "דנה טסט",
      phone: "972500000101",
      email: "test1@example.com",
      service: "uman",
      inquiry: true,
      quiet: true,
    });
    expect(enqueueMondayLead).toHaveBeenCalledWith({
      platform: "n8n",
      senderId: "n8n:972500000101",
      displayName: "דנה טסט",
      phone: "972500000101",
      service: "uman",
      messageText: "FB lead-ad fallback (n8n direct create failed)",
      source: "n8n",
      payload: JSON.stringify(body),
    });
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith({ status: "queued" });
  });

  it("the form's stand-in name isn't her name: the CRM names her itself", async () => {
    await post({ full_name: "ליד חדש", phone972: "972500000101", email: null });
    expect(receiveLead).toHaveBeenCalledWith(expect.objectContaining({ name: null, email: null }));
  });

  it("a lead with only an email can't be found again by the CRM: Monday only, as before", async () => {
    await post({ full_name: "דנה טסט", phone972: null, email: "test1@example.com" });
    expect(receiveLead).not.toHaveBeenCalled();
    expect(enqueueMondayLead).toHaveBeenCalledWith(expect.objectContaining({ senderId: "n8n:test1@example.com", phone: null }));
  });

  it("a CRM failure changes nothing for Monday or the answer to n8n", async () => {
    vi.mocked(receiveLead).mockRejectedValueOnce(new Error("CRM down"));
    const response = await post({ full_name: "דנה טסט", phone972: "972500000101" });
    expect(enqueueMondayLead).toHaveBeenCalledTimes(1);
    expect(response.json).toHaveBeenCalledWith({ status: "queued" });
    expect(logger.error).toHaveBeenCalledWith({ err: expect.any(Error), what: "lead-ad fallback" }, "CRM write beside Monday failed");
  });
});
