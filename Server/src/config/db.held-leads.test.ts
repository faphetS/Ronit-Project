import { describe, it, expect, vi, beforeEach } from "vitest";

// better-sqlite3's native binding is not built on every machine that runs this suite, and every
// other db test fakes it, which cannot prove the SQL works. Node's own SQLite runs the real
// statements here, behind the three methods db.ts uses.
vi.mock("better-sqlite3", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  return {
    default: class RealSqlite {
      private readonly inner = new DatabaseSync(":memory:");
      exec(sql: string): void {
        this.inner.exec(sql);
      }
      prepare(sql: string) {
        const statement = this.inner.prepare(sql);
        return {
          run: (...args: never[]) => statement.run(...args),
          get: (...args: never[]) => statement.get(...args),
          all: (...args: never[]) => statement.all(...args),
        };
      }
    },
  };
});

vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  mkdirSync: vi.fn(),
}));

vi.mock("./env.js", () => ({ env: { DB_FILE_PATH: "/fake/crm.sqlite" } }));
vi.mock("./logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  getDb,
  claimUmanPhoneAsk,
  markUmanCommentDm,
  markPhoneGivenByDm,
  wasPhoneGivenByDmRecently,
  wasUmanTextEverSent,
  enqueueMondayLead,
  findQueuedLeadBySender,
} from "./db.js";
import { findHeldLead, holdLead, deleteHeldLead, inquiryDateOf } from "../lib/held-leads.js";
import { upsertKnownSender, updateSenderPhone, findKnownSender } from "../lib/dedup.js";
import {
  upsertPendingClarification,
  getPendingClarification,
  setPendingItemId,
  incrementReaskCount,
  deletePendingByItemId,
} from "../lib/conversation.js";
import { parseIgLeadPayload } from "../lib/ig-lead-payload.js";

function wipe(): void {
  const db = getDb();
  for (const table of ["held_leads", "known_senders", "processed_webhooks", "monday_lead_queue", "pending_clarifications"]) {
    db.prepare(`DELETE FROM ${table}`).run();
  }
}

beforeEach(wipe);

describe("held leads", () => {
  const person = { platform: "instagram", senderId: "s1", senderUsername: "dina", displayName: "dina" };

  it("a new one is saved with her service, her message and the time she first wrote", () => {
    const held = holdLead({ ...person, service: "uman", messages: ["אומן"] });

    expect(held).toMatchObject({
      sender_id: "s1",
      sender_username: "dina",
      display_name: "dina",
      service: "uman",
      messages: ["אומן"],
    });
    expect(held.first_contact_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it("holding her again appends the message, fills the service only when it is empty, and keeps the first time", () => {
    getDb().prepare("UPDATE held_leads SET first_contact_at = '2026-12-01 08:00:00'").run();
    holdLead({ ...person, service: null, messages: ["היי"] });
    getDb().prepare("UPDATE held_leads SET first_contact_at = '2026-12-01 08:00:00'").run();

    holdLead({ ...person, service: "uman", messages: ["אומן"] });
    const held = holdLead({ ...person, service: "challah", messages: ["חלה"] });

    expect(held.messages).toEqual(["היי", "אומן", "חלה"]);
    expect(held.service).toBe("uman");
    expect(held.first_contact_at).toBe("2026-12-01 08:00:00");
  });

  it("keeps only her three newest messages", () => {
    for (const message of ["1", "2", "3", "4"]) holdLead({ ...person, service: null, messages: [message] });
    expect(findHeldLead("instagram", "s1")?.messages).toEqual(["2", "3", "4"]);
  });

  it("a lead that waited elsewhere first keeps the time she first wrote, and all her messages", () => {
    const held = holdLead({
      ...person,
      service: "uman",
      messages: ["אומן", "היי"],
      firstContactAt: "2026-12-10 07:00:00",
    });

    expect(held.messages).toEqual(["אומן", "היי"]);
    expect(held.first_contact_at).toBe("2026-12-10 07:00:00");
  });

  it("a given first-contact time does not rewrite the time of someone already held", () => {
    holdLead({ ...person, service: null, messages: ["a"], firstContactAt: "2026-12-01 08:00:00" });
    const held = holdLead({ ...person, service: null, messages: ["b"], firstContactAt: "2026-12-09 08:00:00" });
    expect(held.first_contact_at).toBe("2026-12-01 08:00:00");
  });

  it("is per sender, and can be removed", () => {
    holdLead({ ...person, service: null, messages: ["a"] });
    holdLead({ ...person, senderId: "s2", service: null, messages: ["b"] });

    deleteHeldLead("instagram", "s1");

    expect(findHeldLead("instagram", "s1")).toBeNull();
    expect(findHeldLead("instagram", "s2")?.messages).toEqual(["b"]);
  });

  it("is gone the moment the sender is saved as a known sender", () => {
    holdLead({ ...person, service: "uman", messages: ["אומן"] });

    upsertKnownSender({ platform: "instagram", senderId: "s1", mondayItemId: "item-1", phone: "0501234567" });

    expect(findHeldLead("instagram", "s1")).toBeNull();
  });

  it("saving someone else as a known sender leaves her held", () => {
    holdLead({ ...person, service: "uman", messages: ["אומן"] });
    upsertKnownSender({ platform: "instagram", senderId: "other", mondayItemId: "item-2" });
    expect(findHeldLead("instagram", "s1")).not.toBeNull();
  });

  it("the day she first wrote is the Israeli calendar day, not the UTC one", () => {
    expect(inquiryDateOf("2026-12-14 22:30:00")).toBe("2026-12-15");
    expect(inquiryDateOf("2026-12-15 10:00:00")).toBe("2026-12-15");
  });
});

describe("the phone-given mark and the 'was ever sent the Uman text' check", () => {
  it("a phone handed over by DM counts for 7 days, not longer", () => {
    expect(wasPhoneGivenByDmRecently("s1")).toBe(false);

    markPhoneGivenByDm("s1");
    expect(wasPhoneGivenByDmRecently("s1")).toBe(true);

    getDb().prepare("UPDATE processed_webhooks SET processed_at = datetime('now','-8 days')").run();
    expect(wasPhoneGivenByDmRecently("s1")).toBe(false);
  });

  it("marking again refreshes the window", () => {
    markPhoneGivenByDm("s1");
    getDb().prepare("UPDATE processed_webhooks SET processed_at = datetime('now','-8 days')").run();

    markPhoneGivenByDm("s1");

    expect(wasPhoneGivenByDmRecently("s1")).toBe(true);
  });

  it("is a different mark from the Uman comment DM (the comment flow must not read it)", () => {
    markUmanCommentDm("s1");
    expect(wasPhoneGivenByDmRecently("s1")).toBe(false);
  });

  it("the Uman text counts as sent whatever its age, whether it went to a comment or a DM", () => {
    expect(wasUmanTextEverSent("s1")).toBe(false);

    markUmanCommentDm("s1");
    getDb().prepare("UPDATE processed_webhooks SET processed_at = datetime('now','-400 days')").run();
    expect(wasUmanTextEverSent("s1")).toBe(true);

    expect(claimUmanPhoneAsk("s2")).toBe(true);
    expect(wasUmanTextEverSent("s2")).toBe(true);
  });
});

describe("monday_lead_queue — an Instagram lead's messages and first day", () => {
  const base = { platform: "instagram", senderId: "s1", displayName: "dina", messageText: "x", source: "instagram" };

  it("stores them in the payload", () => {
    enqueueMondayLead({ ...base, phone: "0501234567", service: "uman", igMessages: ["אומן", "0501234567"], inquiryDate: "2026-12-14" });

    const row = findQueuedLeadBySender("instagram", "s1");
    expect(parseIgLeadPayload(row?.payload ?? null)).toEqual({
      messages: ["אומן", "0501234567"],
      inquiryDate: "2026-12-14",
    });
  });

  it("a later message is appended and the first day is kept", () => {
    enqueueMondayLead({ ...base, phone: "0501234567", igMessages: ["אומן"], inquiryDate: "2026-12-14" });
    enqueueMondayLead({ ...base, phone: "0501234567", igMessages: ["תודה"], inquiryDate: "2026-12-15" });

    const row = findQueuedLeadBySender("instagram", "s1");
    expect(parseIgLeadPayload(row?.payload ?? null)).toEqual({
      messages: ["אומן", "תודה"],
      inquiryDate: "2026-12-14",
    });
  });

  it("an older row without a payload keeps its message when the first one is appended", () => {
    enqueueMondayLead({ ...base, messageText: "הודעה ישנה", phone: "0501234567" });
    enqueueMondayLead({ ...base, phone: "0501234567", igMessages: ["חדשה"] });

    const row = findQueuedLeadBySender("instagram", "s1");
    expect(parseIgLeadPayload(row?.payload ?? null)?.messages).toEqual(["הודעה ישנה", "חדשה"]);
  });

  it("leaves another platform's own payload alone", () => {
    enqueueMondayLead({ platform: "website", senderId: "w1", displayName: "w", messageText: "x", payload: '{"a":1}' });
    expect(findQueuedLeadBySender("website", "w1")?.payload).toBe('{"a":1}');
  });
});

describe("a replaced phone really overwrites", () => {
  it("known_senders.phone and the queued row's phone take the new number", () => {
    upsertKnownSender({ platform: "instagram", senderId: "s1", mondayItemId: "item-1", phone: "0501111111" });
    expect(updateSenderPhone("instagram", "s1", "0522222222")).toBe("item-1");
    expect(findKnownSender("instagram", "s1")?.phone).toBe("0522222222");

    enqueueMondayLead({ platform: "instagram", senderId: "s1", displayName: "d", messageText: "x", phone: "0501111111" });
    enqueueMondayLead({ platform: "instagram", senderId: "s1", displayName: "d", messageText: "y", phone: "0522222222" });
    expect(findQueuedLeadBySender("instagram", "s1")?.phone).toBe("0522222222");

    enqueueMondayLead({ platform: "instagram", senderId: "s1", displayName: "d", messageText: "z", phone: null });
    expect(findQueuedLeadBySender("instagram", "s1")?.phone).toBe("0522222222");
  });
});

describe("the schema", () => {
  it("creates held_leads (IF NOT EXISTS, so an existing production database picks it up on start)", () => {
    const row = getDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'held_leads'").get();
    expect(row).toBeDefined();
  });
});

describe("a held lead's open question (monday_item_id is empty)", () => {
  it("is stored, then pointed at her Monday item without touching its counter or its time", () => {
    upsertPendingClarification({ platform: "instagram", senderId: "s1", mondayItemId: "", stage: "trip" });
    incrementReaskCount("instagram", "s1");
    getDb().prepare("UPDATE pending_clarifications SET updated_at = '2026-12-01 08:00:00'").run();

    setPendingItemId("instagram", "s1", "item-7", "0501234567");

    expect(getPendingClarification("instagram", "s1")).toMatchObject({
      monday_item_id: "item-7",
      phone: "0501234567",
      stage: "trip",
      reask_count: 1,
      updated_at: "2026-12-01 08:00:00",
    });
  });

  it("another path saving her (the website form) points her open question at the new item", () => {
    upsertPendingClarification({ platform: "instagram", senderId: "s1", mondayItemId: "", stage: "trip" });
    upsertPendingClarification({ platform: "instagram", senderId: "s2", mondayItemId: "" });
    upsertPendingClarification({ platform: "instagram", senderId: "s3", mondayItemId: "item-3" });
    holdLead({ platform: "instagram", senderId: "s1", displayName: "a", service: "uman", messages: ["אומן"] });

    upsertKnownSender({ platform: "instagram", senderId: "s1", mondayItemId: "item-9", phone: "0501234567" });
    upsertKnownSender({ platform: "instagram", senderId: "s3", mondayItemId: "item-NEW" });

    expect(getPendingClarification("instagram", "s1")).toMatchObject({ monday_item_id: "item-9", stage: "trip" });
    expect(findHeldLead("instagram", "s1")).toBeNull();
    // someone else's held question, and a question that already has an item, are left alone
    expect(getPendingClarification("instagram", "s2")?.monday_item_id).toBe("");
    expect(getPendingClarification("instagram", "s3")?.monday_item_id).toBe("item-3");
  });

  it("deleting by an empty item id removes nobody's question", () => {
    upsertPendingClarification({ platform: "instagram", senderId: "s1", mondayItemId: "" });
    upsertPendingClarification({ platform: "instagram", senderId: "s2", mondayItemId: "" });

    deletePendingByItemId("");

    expect(getPendingClarification("instagram", "s1")).not.toBeNull();
    expect(getPendingClarification("instagram", "s2")).not.toBeNull();
  });
});
