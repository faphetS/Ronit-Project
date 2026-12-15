import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../../db/startup.js", () => ({ crmDatabase: vi.fn(async () => null) }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn(async () => undefined) }));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { receiveLead } from "./lead-intake.service.js";
import type { ReceiveLeadInput } from "./lead-intake.types.js";

// One person, one lead (2026-12-15): her Instagram-only lead joins the lead that already has the number she sends.

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
});

async function receive(input: ReceiveLeadInput): Promise<{ leadId: string; created: boolean }> {
  const result = await receiveLead(input, { db });
  if (result.queued) throw new Error("the arrival was queued");
  return { leadId: result.leadId, created: result.created };
}

/** Her lead with her number, copied from the leads board: no Instagram id. */
async function leadWithHerNumber(fields: { instagramId?: string; statusChangedAt?: string; itemId?: string } = {}): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, instagram_id, status, status_changed_at, source,
                        last_message, created_at, updated_at)
     VALUES ($1, 'live', 'g', 'דנה טסט', '972500000101', $2, 'talking', $3, 'facebook', 'הודעה 1: שלום מהטופס',
             '2026-12-01T08:00:00Z', '2026-12-01T08:00:00Z')
     RETURNING id`,
    [fields.itemId ?? "m-1", fields.instagramId ?? null, fields.statusChangedAt ?? null],
  );
  return rows[0].id;
}

/** Her first DM, without a number: a lead with only her Instagram id. */
async function instagramOnlyLead(): Promise<string> {
  const { leadId, created } = await receive({
    source: "instagram",
    name: "test_profile",
    service: "uman",
    instagram: { id: "ig-100", username: "test_profile" },
    message: "אומן",
    inquiry: true,
    quiet: true,
  });
  expect(created).toBe(true);
  return leadId;
}

/** She sends her number (the tracked write of meta.crm.ts). */
const herNumber = () =>
  receive({ source: "instagram", instagram: { id: "ig-100", username: null }, phone: "0500000101", message: "0500000101", inquiry: false, quiet: true });

async function liveLeads(): Promise<string[]> {
  return (await db.query<{ id: string }>("SELECT id FROM leads WHERE removed_at IS NULL ORDER BY created_at")).rows.map((row) => row.id);
}

async function noteTexts(leadId: string): Promise<string[]> {
  const { rows } = await db.query<{ text: string }>("SELECT text FROM lead_notes WHERE lead_id = $1 ORDER BY at", [leadId]);
  return rows.map((row) => row.text);
}

describe("her Instagram-only lead joins the lead that has her number", () => {
  it("when that lead has no Instagram id: one lead, with everything that was on hers", async () => {
    const withNumber = await leadWithHerNumber();
    const instagram = await instagramOnlyLead();
    // The office worked on her Instagram lead: a note with a tag, a status, a hand-picked message, a group's customer card.
    const staff = (await db.query<{ id: string }>("INSERT INTO staff_users (email, name, role) VALUES ('test1@example.com', 'טל טסט', 'office') RETURNING id"))
      .rows[0].id;
    const note = (
      await db.query<{ id: string }>("INSERT INTO lead_notes (lead_id, by_user_id, text) VALUES ($1, $2, 'דיברנו באינסטגרם') RETURNING id", [
        instagram,
        staff,
      ])
    ).rows[0].id;
    await db.query("INSERT INTO lead_note_mentions (note_id, user_id) VALUES ($1, $2)", [note, staff]);
    await db.query("UPDATE leads SET status = 'no-answer', status_changed_at = '2026-12-14T09:00:00Z', status_changed_by = $2 WHERE id = $1", [
      instagram,
      staff,
    ]);
    await db.query(
      `INSERT INTO audit_log (by_user_id, action, details)
       VALUES ($1, 'lead-status-changed', jsonb_build_object('leadId', $2::text, 'from', 'new', 'to', 'no-answer'))`,
      [staff, instagram],
    );
    const customer = (await db.query<{ id: string }>("INSERT INTO customers (first_name) VALUES ('דנה') RETURNING id")).rows[0].id;
    await db.query("UPDATE leads SET customer_id = $2 WHERE id = $1", [instagram, customer]);
    await db.query(
      "INSERT INTO campaigns (kind, title, message, audience_kind, audience_lead_ids) VALUES ('custom', 'בדיקה', 'שלום', 'mixed', ARRAY[$1]::uuid[])",
      [instagram],
    );
    await db.query(
      "INSERT INTO messages (kind, dedup_key, to_phone, body, send_at, lead_id) VALUES ('custom', 'test-1', '972500000199', 'שלום', now(), $1)",
      [instagram],
    );

    expect(await herNumber()).toEqual({ leadId: withNumber, created: false });

    expect(await liveLeads()).toEqual([withNumber]);
    const joined = await db.query(
      `SELECT name, phone, instagram_id, instagram_username, service, status, status_changed_by, customer_id, last_message, monday_item_id, archived
       FROM leads WHERE id = $1`,
      [withNumber],
    );
    expect(joined.rows[0]).toEqual({
      name: "דנה טסט",
      phone: "972500000101",
      instagram_id: "ig-100",
      instagram_username: "test_profile",
      service: "uman",
      // Hers changed last, in the CRM.
      status: "no-answer",
      status_changed_by: staff,
      customer_id: customer,
      last_message: "הודעה 1: 0500000101\nהודעה 2: אומן\nהודעה 3: שלום מהטופס",
      monday_item_id: "m-1",
      archived: false,
    });
    // Her Instagram-only lead is hidden, never deleted: nothing of it cascades away.
    expect((await db.query("SELECT removed_at IS NOT NULL AS hidden FROM leads WHERE id = $1", [instagram])).rows).toEqual([{ hidden: true }]);
    expect(await noteTexts(withNumber)).toEqual(["דיברנו באינסטגרם"]);
    expect(await noteTexts(instagram)).toEqual([]);
    expect((await db.query("SELECT note_id, user_id FROM lead_note_mentions")).rows).toEqual([{ note_id: note, user_id: staff }]);
    expect((await db.query("SELECT details->>'leadId' AS lead FROM audit_log")).rows).toEqual([{ lead: withNumber }]);
    expect((await db.query("SELECT lead_id FROM messages")).rows).toEqual([{ lead_id: withNumber }]);
    expect((await db.query("SELECT audience_lead_ids::text[] AS ids FROM campaigns")).rows).toEqual([{ ids: [withNumber] }]);

    // Her next DM, by her Instagram id alone, finds the one lead.
    expect(await receive({ source: "instagram", instagram: { id: "ig-100" }, message: "תודה" })).toEqual({ leadId: withNumber, created: false });
  });

  it("keeps the status of the lead with her number when the office changed that one last", async () => {
    const withNumber = await leadWithHerNumber({ statusChangedAt: "2026-12-14T10:00:00Z" });
    const instagram = await instagramOnlyLead();
    await db.query("UPDATE leads SET status = 'no-answer', status_changed_at = '2026-12-14T09:00:00Z' WHERE id = $1", [instagram]);

    await herNumber();

    expect((await db.query("SELECT status FROM leads WHERE id = $1", [withNumber])).rows).toEqual([{ status: "talking" }]);
    expect(await liveLeads()).toEqual([withNumber]);
  });

  it("when that lead was added by hand with her username: it takes her real Instagram id", async () => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO leads (name, phone, instagram_id, instagram_username, status, source, created_at, updated_at)
       VALUES ('דנה טסט', '972500000101', '@test_profile', 'test_profile', 'new', 'manual', '2026-12-01T08:00:00Z', '2026-12-01T08:00:00Z')
       RETURNING id`,
    );
    // Her Instagram-only lead under the same username: the stand-in is hers.
    await db.query(
      `INSERT INTO leads (name, instagram_id, instagram_username, status, source, created_at, updated_at)
       VALUES ('test_profile', 'ig-100', 'test_profile', 'new', 'instagram', '2026-12-14T08:00:00Z', '2026-12-14T08:00:00Z')`,
    );

    expect(await herNumber()).toEqual({ leadId: rows[0].id, created: false });
    expect((await db.query("SELECT instagram_id FROM leads WHERE id = $1", [rows[0].id])).rows).toEqual([{ instagram_id: "ig-100" }]);
    expect(await liveLeads()).toEqual([rows[0].id]);
  });
});

describe("her number stays an extra number on her Instagram lead", () => {
  it("when the lead with her number has another Instagram id", async () => {
    const withNumber = await leadWithHerNumber({ instagramId: "ig-999" });
    const instagram = await instagramOnlyLead();

    expect(await herNumber()).toEqual({ leadId: instagram, created: false });

    expect(await liveLeads()).toEqual([withNumber, instagram]);
    expect(await noteTexts(instagram)).toEqual(["מספר נוסף: 050-000-0101"]);
    expect((await db.query("SELECT phone, instagram_id FROM leads WHERE id = $1", [instagram])).rows).toEqual([{ phone: null, instagram_id: "ig-100" }]);
    expect((await db.query("SELECT instagram_id, status FROM leads WHERE id = $1", [withNumber])).rows).toEqual([
      { instagram_id: "ig-999", status: "talking" },
    ]);
  });

  it("when two other leads have her number", async () => {
    const first = await leadWithHerNumber({ itemId: "m-1" });
    const second = await leadWithHerNumber({ itemId: "m-2" });
    const instagram = await instagramOnlyLead();

    expect(await herNumber()).toEqual({ leadId: instagram, created: false });

    expect((await liveLeads()).sort()).toEqual([first, second, instagram].sort());
    expect(await noteTexts(instagram)).toEqual(["מספר נוסף: 050-000-0101"]);
  });
});

describe("the tables that refer to a lead", () => {
  it("are the ones the join moves (a new one must be added to lead-intake.merge.ts)", async () => {
    const { rows } = await db.query<{ table_name: string }>(
      "SELECT conrelid::regclass::text AS table_name FROM pg_constraint WHERE contype = 'f' AND confrelid = 'leads'::regclass ORDER BY 1",
    );
    expect(rows.map((row) => row.table_name)).toEqual(["lead_notes", "messages"]);
  });
});
