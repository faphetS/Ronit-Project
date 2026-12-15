import { beforeEach, describe, expect, it, vi } from "vitest";

// This file is about the CRM writes beside Monday: the real ones, not test-setup.ts's stand-ins.
vi.unmock("./lead-intake.beside.js");

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
// The worst case for the intake: the CRM can't be reached, and its retry list can't save either.
vi.mock("../../db/startup.js", () => ({ crmDatabase: vi.fn(async () => null) }));
vi.mock("./lead-intake.retry-list.js", () => ({
  queueIntake: vi.fn(() => {
    throw new Error("SQLITE_FULL");
  }),
  isCallQueued: vi.fn(() => false),
}));
vi.mock("../meta/meta.profile.service.js", () => ({ fetchIgProfile: vi.fn(async () => null) }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn(async () => undefined) }));

import { getDb } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import { upsertKnownSender } from "../../lib/dedup.js";
import { copyCallSummaryToCrm, copyCallToCrm, copyMissingSummaryToCrm } from "../calls/calls.crm.js";
import { copySheetsToCrm } from "../lead-sheet/lead-sheet.crm.js";
import { copyCommentRefreshToCrm, copyUmanCommentToCrm } from "../meta/meta.comment.crm.js";
import { copyDmToCrm, copyTripCommentToCrm } from "../meta/meta.crm.js";
import { copyFallbackLeadToCrm } from "../monday/monday.fallback.crm.js";
import { copyWebsiteLeadToCrm } from "../website/website.crm.js";
import { crmWritesSettled } from "./lead-intake.beside.js";
import { queueIntake } from "./lead-intake.retry-list.js";

/**
 * Errors never reach main's code (review 1, earlier minor 3): every source hook starts its CRM write and returns, and
 * whatever the intake throws, including its retry list failing to save, ends in one logged error per write.
 */

const HEADER = ["id", "created_time", "ad_id", "ad_name", "adset_id", "adset_name", "campaign_id", "campaign_name", "form_id", "form_name", "is_organic", "platform", "האם_התאריכים_מתאימים_לך?", "full_name", "phone_number", "email", "inbox_url", "lead_status"];
const sheet = [
  HEADER,
  ["l-1", new Date().toISOString(), "ad", "Ad", "set", "Set", "camp", "Campaign", "form", "טופס", "false", "fb", "כן", "דנה טסט", "0500000102", "test@example.com", "", "CREATED"],
]
  .map((row) => row.join(","))
  .join("\r\n");

beforeEach(() => {
  vi.mocked(logger.error).mockClear();
  getDb().exec("DELETE FROM processed_webhooks; DELETE FROM known_senders;");
});

describe("every source hook keeps the intake's errors from main's code", () => {
  it("starts its write, returns, and logs the failure, even when the retry list can't save", async () => {
    upsertKnownSender({ platform: "instagram", senderId: "ig-test-2", mondayItemId: "item-2", phone: null });
    const interested = { interested: true, service: "uman" as const, extractedName: null, extractedPhone: "0500000101", confidence: 1, rawResponse: "" };
    const hooks: Array<[string, () => unknown]> = [
      ["instagram message", () => copyDmToCrm({ messageText: "אשמח לפרטים 0500000101", senderId: "ig-test-1" }, interested)],
      ["instagram message", () => copyTripCommentToCrm({ senderId: "ig-test-3", commentText: "אומן", trip: "hanukkah" })],
      ["instagram comment", () => copyUmanCommentToCrm({ commentText: "אומן", commenterId: "ig-test-4", commenterUsername: "test.user4" })],
      ["instagram comment", () => copyCommentRefreshToCrm("ig-test-2", "אומן")],
      ["form lead", () => copySheetsToCrm(["https://sheets.test/form.csv"], async () => sheet, "uman")],
      ["website form", () => copyWebsiteLeadToCrm({ name: "דנה טסט", phone: "0500000103", phone_type: "kosher", passport: "yes", utm_source: "instagram" })],
      ["lead-ad fallback", () => copyFallbackLeadToCrm({ full_name: "דנה טסט", phone972: "972500000104" })],
      [
        "salestrail call",
        () =>
          copyCallToCrm(
            {
              userId: "user-1",
              userName: "test.agent",
              userEmail: "agent@example.com",
              userPhone: "+972500000002",
              callId: "call-1",
              source: "android",
              sourceDetail: "SIM",
              startTime: new Date().toISOString(),
              duration: 30,
              answered: true,
              inbound: true,
              number: "0500000101",
              formattedNumber: "+972500000101",
              createdAt: new Date().toISOString(),
            },
            Date.now(),
          ),
      ],
      ["call summary", () => copyCallSummaryToCrm("call-2", "סיכום")],
      ["missing call summary", () => copyMissingSummaryToCrm("call-3")],
    ];

    for (const [, hook] of hooks) {
      let started: unknown;
      expect(() => (started = hook())).not.toThrow();
      // The sheets' hook hands back the sheets it read; it never rejects.
      if (started instanceof Promise) await expect(started).resolves.toBeDefined();
    }
    await crmWritesSettled();

    const failures = vi
      .mocked(logger.error)
      .mock.calls.filter(([, message]) => message === "CRM write beside Monday failed")
      .map(([fields]) => fields as { err: Error; what: string });
    // The writes run side by side, so they fail in their own order.
    expect(failures.map((failure) => failure.what).sort()).toEqual(hooks.map(([what]) => what).sort());
    expect(failures.every((failure) => failure.err.message === "SQLITE_FULL")).toBe(true);
    expect(vi.mocked(queueIntake).mock.calls.map(([kind]) => kind).sort()).toEqual(
      ["call", "no-summary", "receive", "receive", "receive", "receive", "receive", "receive", "receive", "summary"],
    );
  });
});
