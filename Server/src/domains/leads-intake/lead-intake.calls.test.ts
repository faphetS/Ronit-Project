import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../../db/startup.js", () => ({ crmDatabase: vi.fn(async () => null) }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn(async () => undefined) }));

import { getDb } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { addCallSummary, markCallSummaryMissing, recordCall } from "./lead-intake.service.js";
import type { CallInput } from "./lead-intake.types.js";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  getDb().exec("DELETE FROM lead_intake_retry");
});

const call: CallInput = {
  callId: "call-1",
  phone: "050-000-0101",
  at: new Date("2026-12-14T08:00:00Z"),
  inbound: false,
  answered: true,
  durationSec: 252,
  agentName: "test.agent",
};

async function addLead(): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO leads (name, phone, status, source, calls, last_call_on)
     VALUES ('דנה טסט', '972500000101', 'talking', 'landing-page', 2, '2026-12-01') RETURNING id`,
  );
  return rows[0].id;
}

async function callNotes(leadId: string) {
  const { rows } = await db.query<{ text: string; category: string; call_id: string; by_user_id: string | null; at: Date }>(
    "SELECT text, category, call_id, by_user_id, at FROM lead_notes WHERE lead_id = $1 ORDER BY at",
    [leadId],
  );
  return rows;
}

async function counts(leadId: string) {
  const { rows } = await db.query<{ calls: number; last_call_on: string }>("SELECT calls, last_call_on FROM leads WHERE id = $1", [leadId]);
  return rows[0];
}

describe("recordCall", () => {
  it("counts the call and gives an answered one its own note at the call's time", async () => {
    const id = await addLead();
    expect(await recordCall(call, { db })).toEqual({ queued: false, leadId: id });
    expect(await counts(id)).toEqual({ calls: 3, last_call_on: "2026-12-14" });
    const notes = await callNotes(id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ text: "שיחה יוצאת · 4:12 · test.agent", category: "call", call_id: "call-1", by_user_id: null });
    expect(notes[0].at.toISOString()).toBe("2026-12-14T08:00:00.000Z");
    expect(logger.info).toHaveBeenCalledWith({ callId: "call-1", leadId: id }, "Call recorded");
  });

  it("counts an unanswered call without a note, and never moves the last call day back", async () => {
    const id = await addLead();
    await recordCall({ ...call, answered: false, at: new Date("2026-11-20T08:00:00Z") }, { db });
    expect(await counts(id)).toEqual({ calls: 3, last_call_on: "2026-12-01" });
    expect(await callNotes(id)).toEqual([]);
  });

  it("never counts or notes the same answered call twice", async () => {
    const id = await addLead();
    await recordCall(call, { db });
    await recordCall(call, { db });
    expect(await counts(id)).toMatchObject({ calls: 3 });
    expect(await callNotes(id)).toHaveLength(1);
  });

  it("skips a number that isn't a lead's", async () => {
    await addLead();
    expect(await recordCall({ ...call, phone: "0500000199" }, { db })).toEqual({ queued: false, leadId: null });
  });

  it("puts the call on the retry list when the CRM fails or can't be reached", async () => {
    const broken: Db = { ...db, transaction: () => Promise.reject(new Error("connection refused")) };
    expect(await recordCall(call, { db: broken })).toEqual({ queued: true });
    expect(await recordCall({ ...call, callId: "call-2" })).toEqual({ queued: true });
    expect(getDb().prepare("SELECT kind, last_error FROM lead_intake_retry ORDER BY id").all()).toEqual([
      { kind: "call", last_error: "connection refused" },
      { kind: "call", last_error: "CRM database unreachable" },
    ]);
  });
});

describe("the call's summary", () => {
  it("goes under the header line, replacing an earlier one, cut to 2000 characters", async () => {
    const id = await addLead();
    await recordCall(call, { db });
    await addCallSummary("call-1", "  סיכום השיחה  ", { db });
    expect((await callNotes(id))[0].text).toBe("שיחה יוצאת · 4:12 · test.agent\n\nסיכום השיחה");
    await addCallSummary("call-1", "ב".repeat(2500), { db });
    const text = (await callNotes(id))[0].text;
    expect(text.startsWith("שיחה יוצאת · 4:12 · test.agent\n\nבב")).toBe(true);
    expect(Array.from(text)).toHaveLength(2000);
    expect(text.endsWith("…")).toBe(true);
  });

  it("does nothing for a call without a note", async () => {
    await addLead();
    await addCallSummary("call-unknown", "סיכום", { db });
    expect((await db.query("SELECT id FROM lead_notes")).rows).toEqual([]);
  });

  it("says when it never came, once, and not after a real one", async () => {
    const id = await addLead();
    await recordCall(call, { db });
    await recordCall({ ...call, callId: "call-2" }, { db });
    await markCallSummaryMissing("call-1", { db });
    await markCallSummaryMissing("call-1", { db });
    await addCallSummary("call-2", "סיכום", { db });
    await markCallSummaryMissing("call-2", { db });
    expect((await callNotes(id)).map((note) => note.text).sort()).toEqual(
      ["שיחה יוצאת · 4:12 · test.agent\n\n(ללא סיכום)", "שיחה יוצאת · 4:12 · test.agent\n\nסיכום"].sort(),
    );
  });

  it("throws without the CRM, so the recording job tries again later", async () => {
    await expect(addCallSummary("call-1", "סיכום")).rejects.toThrow("CRM database unreachable");
    await expect(markCallSummaryMissing("call-1")).rejects.toThrow("CRM database unreachable");
  });
});
