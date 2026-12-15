import { describe, expect, it, vi } from "vitest";
import type { Lead } from "../types";
import { ApiError, createApiClient } from "./client";
import { createHttpLeadsService } from "./leads";

const ORIGIN = "https://api.example.com";

/** A lead added by hand, as the API answers it. Made up. */
const API_LEAD = {
  id: "lead-7",
  name: "דנה טסט",
  phone: null,
  instagramUsername: "test.user1",
  source: "manual",
  status: "new",
  service: "uman",
  groupId: null,
  assigneeId: null,
  createdAt: "2026-10-28T13:30:00.000Z",
  updatedAt: "2026-10-28T13:30:00.000Z",
  lastNote: "פנתה בטלפון למשרד",
  lastNoteCategory: "note",
  archived: false,
  calls: 0,
  lastCallOn: null,
  inquiryOn: "2026-10-28",
  lastMessage: null,
  nextStep: null,
  customerId: null,
  tagged: [],
  history: [],
} satisfies Lead;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** The leads service on a fetch that answers with `responses` in order, and records what was asked. */
function setup(...responses: Response[]) {
  const send = vi.fn<typeof fetch>();
  for (const response of responses) send.mockResolvedValueOnce(response);
  return { send, leads: createHttpLeadsService(createApiClient({ baseUrl: ORIGIN, fetch: send })) };
}

describe("adding leads and phones over HTTP", () => {
  it("posts a new lead and a phone to their own paths, and reads the lead from the answer", async () => {
    const { send, leads } = setup(
      json(201, { status: "ok", data: { lead: API_LEAD } }),
      json(200, { status: "ok", data: { lead: { ...API_LEAD, phone: "0500000101" } } }),
    );
    expect(await leads.add({ name: "דנה טסט", instagramUsername: "test.user1", source: "manual" })).toEqual(API_LEAD);
    expect((await leads.addPhone("lead-7", "050-000-0101")).phone).toBe("0500000101");
    expect(send.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
      [`${ORIGIN}/api/dashboard/leads`, "POST", JSON.stringify({ name: "דנה טסט", instagramUsername: "test.user1", source: "manual" })],
      [`${ORIGIN}/api/dashboard/leads/lead-7/phone`, "POST", JSON.stringify({ phone: "050-000-0101" })],
    ]);
  });

  it("refuses a lead that exists, with the existing lead's id", async () => {
    const { leads } = setup(json(409, { status: "error", code: "LEAD_EXISTS", message: "A lead with these details already exists", leadId: "lead-3" }));
    const refused = await leads.add({ name: "דנה טסט", phone: "0500000101" }).catch((caught: unknown) => caught);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).code).toBe("LEAD_EXISTS");
    expect((refused as ApiError).details).toEqual({ leadId: "lead-3" });
  });

  it("reads a lead from a server from before Instagram usernames as having none", async () => {
    const older: Record<string, unknown> = { ...API_LEAD };
    delete older.instagramUsername;
    const { leads } = setup(json(200, { status: "ok", data: older }));
    expect((await leads.get("lead-7")).instagramUsername).toBeNull();
  });
});
