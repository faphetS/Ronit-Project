import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { getDb, getSetting } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { CARRY_OVER_KEY, carryOverInstagramMemory } from "./lead-intake.carry-over.js";

let db: TestDb;
let leads: { first: string; withId: string; removed: string; archived: string };

/** A lead copied from the old board, found by its row id. */
async function lead(itemId: string, phone: string, options: { instagramId?: string; archived?: boolean; removed?: boolean } = {}): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, instagram_id, status, source, archived, removed_at, created_at, updated_at)
     VALUES ($1, 'b1', 'g1', $2, $3, $4, 'new', 'instagram', $5, $6, '2026-12-01T08:00:00Z', '2026-12-01T08:00:00Z') RETURNING id`,
    [itemId, `ליד ${itemId}`, phone, options.instagramId ?? null, options.archived ?? false, options.removed ? "2026-12-02T08:00:00Z" : null],
  );
  return rows[0].id;
}

/** Rows as the old code wrote them: a board row id, no lead. */
function sender(senderId: string, itemId: string, username: string | null): void {
  getDb()
    .prepare("INSERT INTO known_senders (platform, sender_id, sender_username, monday_item_id) VALUES ('instagram', ?, ?, ?)")
    .run(senderId, username, itemId);
}
function clarification(senderId: string, itemId: string): void {
  getDb().prepare("INSERT INTO pending_clarifications (platform, sender_id, monday_item_id) VALUES ('instagram', ?, ?)").run(senderId, itemId);
}
function recording(callId: string, itemId: string, callTime: string): void {
  getDb().prepare("INSERT INTO pending_recordings (call_id, item_id, call_time) VALUES (?, ?, ?)").run(callId, itemId, callTime);
}

const senderLinks = () => getDb().prepare("SELECT sender_id, lead_id FROM known_senders ORDER BY id").all();
const clarificationLinks = () => getDb().prepare("SELECT sender_id, lead_id FROM pending_clarifications ORDER BY id").all();
const recordingLinks = () => getDb().prepare("SELECT call_id, lead_id FROM pending_recordings ORDER BY id").all();

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  getDb().exec("DELETE FROM known_senders; DELETE FROM pending_clarifications; DELETE FROM pending_recordings; DELETE FROM settings;");
  leads = {
    first: await lead("5001", "972500000101"),
    withId: await lead("5002", "972500000102", { instagramId: "ig-200" }),
    removed: await lead("5003", "972500000103", { removed: true }),
    archived: await lead("5004", "972500000104", { archived: true }),
  };
  sender("ig-100", "5001", "test.user1");
  sender("ig-101", "5001", "test.user2"); // a second sender on the same row: her lead already got ig-100
  sender("ig-200", "5004", "test.user3"); // ig-200 is already lead 5002's
  sender("ig-300", "5003", "test.user4"); // her lead was removed
  sender("ig-400", "9999", null); // no lead at all
  clarification("ig-100", "5001");
  clarification("ig-300", "5003");
  recording("call-1", "5002", "1796900000"); // Salestrail's epoch seconds: 2026-12-10T10:53:20Z
  recording("call-2", "9999", "2026-12-10T08:00:00Z");
  // A call that waits on the intake's retry list, written by the new code: not the old board's, so it's left alone.
  getDb().prepare("INSERT INTO pending_recordings (call_id, item_id, lead_id, call_time) VALUES ('call-3', '', NULL, '2026-12-14T08:00:00Z')").run();
  vi.mocked(logger.info).mockClear();
});

describe("carryOverInstagramMemory", () => {
  it("points the Instagram memory and the waiting recordings at CRM leads, and gives the leads their Instagram ids", async () => {
    const counts = await carryOverInstagramMemory(db);
    expect(counts).toEqual({
      alreadyDone: false,
      knownSenders: { linked: 3, unmatched: 2, conflicts: 2 },
      clarifications: { linked: 1, deleted: 1 },
      recordings: { linked: 1, dropped: 1 },
    });
    // The first row for a lead wins; an id already on another lead stays there.
    expect((await db.query("SELECT monday_item_id, instagram_id, instagram_username FROM leads ORDER BY monday_item_id")).rows).toEqual([
      { monday_item_id: "5001", instagram_id: "ig-100", instagram_username: "test.user1" },
      { monday_item_id: "5002", instagram_id: "ig-200", instagram_username: null },
      { monday_item_id: "5003", instagram_id: null, instagram_username: null },
      { monday_item_id: "5004", instagram_id: null, instagram_username: null },
    ]);
    // Every sender row with a live lead points at it; the others stay empty and count as new next time.
    expect(senderLinks()).toEqual([
      { sender_id: "ig-100", lead_id: leads.first },
      { sender_id: "ig-101", lead_id: leads.first },
      { sender_id: "ig-200", lead_id: leads.archived },
      { sender_id: "ig-300", lead_id: null },
      { sender_id: "ig-400", lead_id: null },
    ]);
    expect(clarificationLinks()).toEqual([{ sender_id: "ig-100", lead_id: leads.first }]);
    expect(recordingLinks()).toEqual([
      { call_id: "call-1", lead_id: leads.withId },
      { call_id: "call-3", lead_id: null },
    ]);
    // The waiting summary needs a call note to go under: one at the call's time.
    expect((await db.query("SELECT lead_id, by_user_id, at, text, category, call_id FROM lead_notes")).rows).toEqual([
      { lead_id: leads.withId, by_user_id: null, at: new Date("2026-12-10T10:53:20Z"), text: "שיחה", category: "call", call_id: "call-1" },
    ]);
    expect(getSetting(CARRY_OVER_KEY)).not.toBeNull();
    expect(vi.mocked(logger.info).mock.calls).toEqual([
      [{ knownSenders: counts.knownSenders, clarifications: counts.clarifications, recordings: counts.recordings }, "CRM leads carry-over done"],
    ]);
  });

  it("runs once: the next start changes nothing", async () => {
    await carryOverInstagramMemory(db);
    sender("ig-500", "5001", "test.user5");
    expect(await carryOverInstagramMemory(db)).toEqual({
      alreadyDone: true,
      knownSenders: { linked: 0, unmatched: 0, conflicts: 0 },
      clarifications: { linked: 0, deleted: 0 },
      recordings: { linked: 0, dropped: 0 },
    });
    expect(getDb().prepare("SELECT lead_id FROM known_senders WHERE sender_id = 'ig-500'").get()).toEqual({ lead_id: null });
  });

  it("is safe to run again: nothing is given twice and no call note is doubled", async () => {
    await carryOverInstagramMemory(db);
    getDb().exec(
      "DELETE FROM settings; UPDATE known_senders SET lead_id = NULL; UPDATE pending_clarifications SET lead_id = NULL; UPDATE pending_recordings SET lead_id = NULL WHERE item_id <> '';",
    );
    expect(await carryOverInstagramMemory(db)).toEqual({
      alreadyDone: false,
      knownSenders: { linked: 3, unmatched: 2, conflicts: 2 },
      clarifications: { linked: 1, deleted: 0 },
      recordings: { linked: 1, dropped: 0 },
    });
    expect((await db.query("SELECT count(*)::int AS n FROM lead_notes WHERE call_id = 'call-1'")).rows).toEqual([{ n: 1 }]);
    expect((await db.query("SELECT instagram_id FROM leads WHERE id = $1", [leads.first])).rows).toEqual([{ instagram_id: "ig-100" }]);
  });
});
