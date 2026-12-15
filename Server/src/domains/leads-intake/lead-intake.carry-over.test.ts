import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn(async () => undefined) }));

import { getDb, getSetting } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { maybeSendUmanWelcome } from "../whatsapp/uman-welcome.service.js";
import { CARRY_OVER_KEY, carryOverInstagramMemory } from "./lead-intake.carry-over.js";

let db: TestDb;
let leads: { first: string; withId: string; removed: string; archived: string };

/** A lead copied from the Monday board, found by its row id. */
async function lead(itemId: string, phone: string, options: { instagramId?: string; archived?: boolean; removed?: boolean } = {}): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, instagram_id, status, source, archived, removed_at, created_at, updated_at)
     VALUES ($1, 'b1', 'g1', $2, $3, $4, 'new', 'instagram', $5, $6, '2026-12-01T08:00:00Z', '2026-12-01T08:00:00Z') RETURNING id`,
    [itemId, `ליד ${itemId}`, phone, options.instagramId ?? null, options.archived ?? false, options.removed ? "2026-12-02T08:00:00Z" : null],
  );
  return rows[0].id;
}

/** The server's Instagram memory, as main writes it: a sender and her Monday row. */
function sender(senderId: string, itemId: string, username: string | null): void {
  getDb()
    .prepare("INSERT INTO known_senders (platform, sender_id, sender_username, monday_item_id) VALUES ('instagram', ?, ?, ?)")
    .run(senderId, username, itemId);
}

/** An interested sender main holds without a phone (not on Monday): messages oldest first. */
function held(senderId: string, fields: { username: string | null; displayName: string; service: string | null; messages: string[]; firstContactAt: string }): void {
  getDb()
    .prepare(
      "INSERT INTO held_leads (platform, sender_id, sender_username, display_name, service, messages, first_contact_at) VALUES ('instagram', ?, ?, ?, ?, ?, ?)",
    )
    .run(senderId, fields.username, fields.displayName, fields.service, JSON.stringify(fields.messages), fields.firstContactAt);
}

/** Everything main keeps about Instagram people, to check the carry-over leaves it as it was. */
function memory(): Record<string, unknown[]> {
  const sqlite = getDb();
  return Object.fromEntries(
    ["known_senders", "pending_clarifications", "pending_recordings", "held_leads"].map((table) => [
      table,
      sqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all(),
    ]),
  );
}

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  getDb().exec(
    "DELETE FROM known_senders; DELETE FROM pending_clarifications; DELETE FROM pending_recordings; DELETE FROM held_leads; DELETE FROM settings; DELETE FROM processed_webhooks;",
  );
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
  sender("ig-500", "5004", "test.user5"); // the archived lead takes this one
  getDb().prepare("INSERT INTO pending_clarifications (platform, sender_id, monday_item_id) VALUES ('instagram', 'ig-100', '5001')").run();
  getDb().prepare("INSERT INTO pending_recordings (call_id, item_id, call_time) VALUES ('call-1', '5002', '1796900000')").run();
  held("ig-600", {
    username: "test.user6",
    displayName: "test.user6",
    service: "uman",
    messages: ["היי", "מתי הטיסה?", "אשמח לפרטים"],
    firstContactAt: "2026-12-14 20:30:00",
  });
  held("ig-700", { username: null, displayName: "Unknown IG lead", service: null, messages: ["שלום"], firstContactAt: "2026-12-15 06:00:00" });
  vi.mocked(logger.info).mockClear();
  vi.mocked(maybeSendUmanWelcome).mockClear();
});

const crmLeads = async () =>
  (
    await db.query(
      `SELECT name, phone, instagram_id, instagram_username, service, status, source, last_message, inquiry_on, created_at, monday_item_id
       FROM leads WHERE monday_item_id IS NULL ORDER BY created_at`,
    )
  ).rows;

describe("carryOverInstagramMemory", () => {
  it("gives CRM leads the Instagram ids the server's memory ties to their Monday rows, and leaves that memory as it was", async () => {
    const before = memory();
    const counts = await carryOverInstagramMemory(db);

    expect(counts.alreadyDone).toBe(false);
    expect(counts.instagramIds).toEqual({ given: 2, conflicts: 2, unmatched: 2 });
    // The first row for a lead wins; an id already on another lead stays there; a removed lead gets nothing.
    expect(
      (await db.query("SELECT monday_item_id, instagram_id, instagram_username FROM leads WHERE monday_item_id IS NOT NULL ORDER BY monday_item_id"))
        .rows,
    ).toEqual([
      { monday_item_id: "5001", instagram_id: "ig-100", instagram_username: "test.user1" },
      { monday_item_id: "5002", instagram_id: "ig-200", instagram_username: null },
      { monday_item_id: "5003", instagram_id: null, instagram_username: null },
      { monday_item_id: "5004", instagram_id: "ig-500", instagram_username: "test.user5" },
    ]);
    // Main's flows keep their own memory, keyed by Monday rows: nothing there changes.
    expect(memory()).toEqual(before);
    expect(getSetting(CARRY_OVER_KEY)).not.toBeNull();
  });

  it("makes each held Instagram lead a quiet CRM lead without a phone, with what she wrote, dated when she first wrote", async () => {
    const counts = await carryOverInstagramMemory(db);

    expect(counts.heldLeads).toEqual({ added: 2, found: 0, failed: 0 });
    expect(await crmLeads()).toEqual([
      {
        name: "test.user6",
        phone: null,
        instagram_id: "ig-600",
        instagram_username: "test.user6",
        service: "uman",
        status: "new",
        source: "instagram",
        last_message: "הודעה 1: אשמח לפרטים\nהודעה 2: מתי הטיסה?\nהודעה 3: היי",
        inquiry_on: "2026-12-14",
        created_at: new Date("2026-12-14T20:30:00Z"),
        monday_item_id: null,
      },
      {
        name: "פנייה מאינסטגרם",
        phone: null,
        instagram_id: "ig-700",
        instagram_username: null,
        service: null,
        status: "new",
        source: "instagram",
        last_message: "הודעה 1: שלום",
        inquiry_on: "2026-12-15",
        created_at: new Date("2026-12-15T06:00:00Z"),
        monday_item_id: null,
      },
    ]);
    // Quiet: no welcome, and no notes of their own.
    expect(maybeSendUmanWelcome).not.toHaveBeenCalled();
    expect((await db.query("SELECT count(*)::int AS n FROM lead_notes")).rows).toEqual([{ n: 0 }]);
    expect(vi.mocked(logger.info).mock.calls.at(-1)).toEqual([
      { instagramIds: counts.instagramIds, heldLeads: counts.heldLeads },
      "CRM leads carry-over done",
    ]);
  });

  it("a held lead the CRM already has, by her Instagram id, goes onto that lead", async () => {
    await db.query("UPDATE leads SET instagram_id = 'ig-600' WHERE id = $1", [leads.first]);
    getDb().exec("DELETE FROM known_senders WHERE sender_id IN ('ig-100', 'ig-101')");

    const counts = await carryOverInstagramMemory(db);

    expect(counts.heldLeads).toEqual({ added: 1, found: 1, failed: 0 });
    expect((await db.query("SELECT phone, instagram_username, service, last_message FROM leads WHERE id = $1", [leads.first])).rows).toEqual([
      {
        phone: "972500000101",
        instagram_username: "test.user6",
        service: "uman",
        last_message: "הודעה 1: אשמח לפרטים\nהודעה 2: מתי הטיסה?\nהודעה 3: היי",
      },
    ]);
  });

  it("runs once: the next start changes nothing", async () => {
    await carryOverInstagramMemory(db);
    sender("ig-800", "5001", "test.user8");
    held("ig-900", { username: "test.user9", displayName: "test.user9", service: null, messages: ["היי"], firstContactAt: "2026-12-15 07:00:00" });

    expect(await carryOverInstagramMemory(db)).toEqual({
      alreadyDone: true,
      instagramIds: { given: 0, conflicts: 0, unmatched: 0 },
      heldLeads: { added: 0, found: 0, failed: 0 },
    });
    expect((await db.query("SELECT count(*)::int AS n FROM leads WHERE instagram_id = 'ig-900'")).rows).toEqual([{ n: 0 }]);
  });

  it("a held lead that fails is tried again at the next start, and the ones already saved are not saved twice", async () => {
    await db.exec(`
      CREATE FUNCTION refuse_ig_700() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.instagram_id = 'ig-700' THEN RAISE EXCEPTION 'refused'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER refuse_ig_700 BEFORE INSERT ON leads FOR EACH ROW EXECUTE FUNCTION refuse_ig_700();
    `);
    try {
      const first = await carryOverInstagramMemory(db);
      expect(first.heldLeads).toEqual({ added: 1, found: 0, failed: 1 });
      expect(getSetting(CARRY_OVER_KEY)).toBeNull();
    } finally {
      await db.exec("DROP TRIGGER refuse_ig_700 ON leads; DROP FUNCTION refuse_ig_700();");
    }

    const second = await carryOverInstagramMemory(db);

    expect(second.heldLeads).toEqual({ added: 1, found: 0, failed: 0 });
    expect(getSetting(CARRY_OVER_KEY)).not.toBeNull();
    expect((await crmLeads()).map((row) => [row.instagram_id, row.last_message])).toEqual([
      ["ig-600", "הודעה 1: אשמח לפרטים\nהודעה 2: מתי הטיסה?\nהודעה 3: היי"],
      ["ig-700", "הודעה 1: שלום"],
    ]);
    expect((await db.query("SELECT count(*)::int AS n FROM lead_notes")).rows).toEqual([{ n: 0 }]);
  });

  it("a held lead whose later message fails half-way is not half saved: the next start saves her whole, once", async () => {
    // Her first message makes her lead; the second one fails. One transaction per held lead (review 1 M4).
    await db.exec(`
      CREATE FUNCTION refuse_second_message() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.last_message LIKE '%מתי הטיסה?%' THEN RAISE EXCEPTION 'refused'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER refuse_second_message BEFORE UPDATE ON leads FOR EACH ROW EXECUTE FUNCTION refuse_second_message();
    `);
    try {
      const first = await carryOverInstagramMemory(db);
      expect(first.heldLeads).toEqual({ added: 1, found: 0, failed: 1 });
      expect((await crmLeads()).map((row) => row.instagram_id)).toEqual(["ig-700"]);
      expect(getSetting(CARRY_OVER_KEY)).toBeNull();
    } finally {
      await db.exec("DROP TRIGGER refuse_second_message ON leads; DROP FUNCTION refuse_second_message();");
    }

    const second = await carryOverInstagramMemory(db);

    expect(second.heldLeads).toEqual({ added: 1, found: 0, failed: 0 });
    expect((await crmLeads()).map((row) => [row.instagram_id, row.last_message])).toEqual([
      ["ig-600", "הודעה 1: אשמח לפרטים\nהודעה 2: מתי הטיסה?\nהודעה 3: היי"],
      ["ig-700", "הודעה 1: שלום"],
    ]);
    expect((await db.query("SELECT count(*)::int AS n FROM lead_notes")).rows).toEqual([{ n: 0 }]);
  });
});
