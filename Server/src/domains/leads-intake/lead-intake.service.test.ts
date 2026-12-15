import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../../db/startup.js", () => ({ crmDatabase: vi.fn(async () => null) }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn(async () => undefined) }));
vi.mock("../monday/monday.client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../monday/monday.client.js")>()),
  gql: vi.fn(),
}));

import { getDb } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { ValidationError } from "../../lib/errors.js";
import { gql } from "../monday/monday.client.js";
import { maybeSendUmanWelcome } from "../whatsapp/uman-welcome.service.js";
import { findLiveLeadId } from "./lead-intake.repository.js";
import { receiveLead } from "./lead-intake.service.js";
import type { ReceiveLeadInput } from "./lead-intake.types.js";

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
  vi.mocked(maybeSendUmanWelcome).mockClear();
  vi.mocked(logger.info).mockClear();
});

const receive = (input: ReceiveLeadInput) => receiveLead(input, { db });
/** A first arrival long enough ago that a new inquiry counts as her coming back. */
const DAYS_AGO = new Date("2026-12-01T08:00:00Z");

async function savedId(input: ReceiveLeadInput): Promise<string> {
  const result = await receive(input);
  if (result.queued) throw new Error("the arrival was queued");
  return result.leadId;
}

async function lead(id: string): Promise<Record<string, unknown>> {
  const { rows } = await db.query(
    `SELECT name, phone, email, service, status, source, instagram_id, instagram_username, last_message, archived, inquiry_on
     FROM leads WHERE id = $1`,
    [id],
  );
  return rows[0];
}

/** Her notes as "category:text", sorted. Every one of them is automatic: no author. */
async function notes(id: string): Promise<string[]> {
  const { rows } = await db.query<{ category: string; text: string; by_user_id: string | null }>(
    "SELECT category, text, by_user_id FROM lead_notes WHERE lead_id = $1",
    [id],
  );
  expect(rows.every((note) => note.by_user_id === null)).toBe(true);
  return rows.map((note) => `${note.category}:${note.text}`).sort();
}

describe("receiveLead", () => {
  it("adds a new lead with status new, her arrival time and an automatic note", async () => {
    const arrivedAt = new Date("2026-12-13T22:30:00Z"); // 00:30 on 14 Dec in Israel
    const result = await receive({
      source: "landing-page",
      name: "דנה טסט",
      phone: "050-000-0101",
      email: "test1@example.com",
      service: "challah",
      note: "גיל: 30",
      arrivedAt,
      inquiry: true,
    });
    expect(result).toEqual({ queued: false, leadId: expect.any(String), created: true });
    const id = (result as { leadId: string }).leadId;
    expect(await lead(id)).toEqual({
      name: "דנה טסט",
      phone: "972500000101",
      email: "test1@example.com",
      service: "challah",
      status: "new",
      source: "landing-page",
      instagram_id: null,
      instagram_username: null,
      last_message: null,
      archived: false,
      inquiry_on: "2026-12-14",
    });
    const { rows } = await db.query<{ created_at: Date; updated_at: Date; monday_item_id: string | null }>(
      "SELECT created_at, updated_at, monday_item_id FROM leads WHERE id = $1",
      [id],
    );
    expect(rows[0].created_at.toISOString()).toBe(arrivedAt.toISOString());
    expect(rows[0].updated_at.toISOString()).toBe(arrivedAt.toISOString());
    expect(rows[0].monday_item_id).toBeNull();
    expect(await notes(id)).toEqual(["auto:גיל: 30"]);
    expect(logger.info).toHaveBeenCalledWith({ source: "landing-page", leadId: id, created: true }, "Lead received");
    expect(gql).not.toHaveBeenCalled();
  });

  it("names a new lead by her username, else her number, else the placeholder", async () => {
    const a = await savedId({ source: "instagram", instagram: { id: "ig-100", username: "@test.user1" }, message: "היי" });
    expect(await lead(a)).toMatchObject({
      name: "test.user1",
      phone: null,
      instagram_id: "ig-100",
      instagram_username: "test.user1",
      last_message: "הודעה 1: היי",
    });
    const b = await savedId({ source: "facebook", phone: "+972 50-000-0102" });
    expect(await lead(b)).toMatchObject({ name: "050-000-0102", phone: "972500000102" });
    const c = await savedId({ source: "instagram", instagram: { id: "ig-101" } });
    expect(await lead(c)).toMatchObject({ name: "פנייה מאינסטגרם", instagram_username: null });
  });

  it("finds her by any phone format, and by Instagram id first", async () => {
    const id = await savedId({ source: "landing-page", name: "דנה טסט", phone: "0500000101" });
    for (const phone of ["972500000101", "+972-50-000-0101", "050-000-0101"]) {
      expect(await receive({ source: "facebook", phone })).toEqual({ queued: false, leadId: id, created: false });
    }
    expect((await db.query("SELECT id FROM leads")).rows).toHaveLength(1);
    const ig = await savedId({ source: "instagram", instagram: { id: "ig-100" } });
    expect(await findLiveLeadId(db, { instagramId: "ig-100", phone: "0500000101" })).toBe(ig);
    expect(await findLiveLeadId(db, { phone: "+972 50 000 0101" })).toBe(id);
    expect(await findLiveLeadId(db, { phone: "0500000199" })).toBeNull();
  });

  it("lets the Instagram match win over the phone, and notes the number as an extra one", async () => {
    // The lead with the number is someone else's on Instagram, so the two stay apart (lead-intake.merge.test.ts).
    const byPhone = await savedId({ source: "landing-page", name: "רחל טסט", phone: "0500000102", instagram: { id: "ig-200" } });
    const byInstagram = await savedId({ source: "instagram", instagram: { id: "ig-100", username: "test.user1" } });
    expect(await receive({ source: "instagram", instagram: { id: "ig-100" }, phone: "0500000102" })).toEqual({
      queued: false,
      leadId: byInstagram,
      created: false,
    });
    expect(await lead(byInstagram)).toMatchObject({ phone: null });
    expect(await notes(byInstagram)).toEqual(["auto:מספר נוסף: 050-000-0102"]);
    expect(await notes(byPhone)).toEqual([]);
  });

  it("fills only empty fields, replaces a placeholder name and notes a different number", async () => {
    const id = await savedId({ source: "instagram", instagram: { id: "ig-100", username: "test.user1" }, arrivedAt: DAYS_AGO });
    await receive({
      source: "landing-page",
      name: "דנה טסט",
      phone: "0500000101",
      email: "test1@example.com",
      service: "uman",
      instagram: { id: "ig-100" },
      inquiry: true,
    });
    expect(await lead(id)).toMatchObject({
      name: "דנה טסט",
      phone: "972500000101",
      email: "test1@example.com",
      service: "uman",
      source: "instagram",
      instagram_username: "test.user1",
    });
    await receive({
      source: "facebook",
      name: "שם אחר",
      phone: "0500000109",
      email: "other@example.com",
      service: "challah",
      instagram: { id: "ig-100", username: "test.other" },
    });
    expect(await lead(id)).toMatchObject({
      name: "דנה טסט",
      phone: "972500000101",
      email: "test1@example.com",
      service: "uman",
      instagram_username: "test.user1",
    });
    expect(await notes(id)).toEqual(["auto:מספר נוסף: 050-000-0109", "auto:פנתה שוב דרך האתר"].sort());
  });

  it("swaps a hand-added username for her real Instagram id", async () => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO leads (name, instagram_id, instagram_username, status, source)
       VALUES ('דנה טסט', '@test.user1', 'test.user1', 'talking', 'manual') RETURNING id`,
    );
    expect(await receive({ source: "instagram", instagram: { id: "ig-100", username: "Test.User1" }, message: "היי" })).toEqual({
      queued: false,
      leadId: rows[0].id,
      created: false,
    });
    expect(await lead(rows[0].id)).toMatchObject({ name: "דנה טסט", instagram_id: "ig-100", instagram_username: "test.user1", status: "talking" });
  });

  it("keeps her status, brings her out of the archive and moves her to the top", async () => {
    const id = await savedId({ source: "landing-page", name: "דנה טסט", phone: "0500000101", arrivedAt: new Date("2026-12-01T08:00:00Z") });
    await db.query("UPDATE leads SET status = 'talking', archived = true WHERE id = $1", [id]);
    await receive({ source: "landing-page", phone: "0500000101", message: "שוב אני", inquiry: true });
    const { rows } = await db.query<{ status: string; archived: boolean; created_at: Date; updated_at: Date; last_message: string }>(
      "SELECT status, archived, created_at, updated_at, last_message FROM leads WHERE id = $1",
      [id],
    );
    expect(rows[0]).toMatchObject({ status: "talking", archived: false, last_message: "הודעה 1: שוב אני" });
    expect(rows[0].created_at.toISOString()).toBe("2026-12-01T08:00:00.000Z");
    expect(rows[0].updated_at.getTime()).toBeGreaterThan(new Date("2026-12-02T00:00:00Z").getTime());
  });

  it("says she came back only for a new inquiry", async () => {
    const id = await savedId({ source: "instagram", instagram: { id: "ig-100", username: "test.user1" }, message: "שלום", arrivedAt: DAYS_AGO });
    await receive({ source: "instagram", instagram: { id: "ig-100" }, message: "עוד הודעה" });
    expect(await notes(id)).toEqual([]);
    expect(await lead(id)).toMatchObject({ last_message: "הודעה 1: עוד הודעה\nהודעה 2: שלום" });
    await receive({ source: "instagram", instagram: { id: "ig-100" }, inquiry: true });
    expect(await notes(id)).toEqual(["auto:פנתה שוב דרך אינסטגרם"]);
  });

  it("doesn't say she came back when her lead was made less than an hour before", async () => {
    // A DM, then the form a few minutes later: one first inquiry, not a return (review 2, minor 5).
    const madeAt = new Date("2026-12-14T08:00:00Z");
    const minutes = (n: number) => new Date(madeAt.getTime() + n * 60_000);
    const id = await savedId({ source: "instagram", instagram: { id: "ig-100", username: "test.user1" }, phone: "0500000101", arrivedAt: madeAt });
    await receive({ source: "facebook", phone: "0500000101", arrivedAt: minutes(59), inquiry: true });
    // A row older than her lead that comes in late (a retry, the forms sheet): not a return either.
    await receive({ source: "landing-page", phone: "0500000101", arrivedAt: minutes(-30), inquiry: true });
    expect(await notes(id)).toEqual([]);
    await receive({ source: "facebook", phone: "0500000101", arrivedAt: minutes(61), inquiry: true });
    expect(await notes(id)).toEqual(["auto:פנתה שוב דרך פייסבוק"]);
  });

  it("doesn't count a removed lead", async () => {
    const old = await savedId({ source: "landing-page", name: "דנה טסט", phone: "0500000101" });
    await db.query("UPDATE leads SET removed_at = now() WHERE id = $1", [old]);
    expect(await receive({ source: "landing-page", name: "דנה טסט", phone: "0500000101" })).toMatchObject({ queued: false, created: true });
  });

  it("makes one lead when two arrivals for her come at once", async () => {
    const results = await Promise.all([
      receive({ source: "instagram", instagram: { id: "ig-100", username: "test.user1" }, message: "אחת" }),
      receive({ source: "instagram", instagram: { id: "ig-100", username: "test.user1" }, message: "שתיים" }),
    ]);
    expect(results.map((result) => result.queued)).toEqual([false, false]);
    expect((await db.query("SELECT id FROM leads")).rows).toHaveLength(1);
  });

  it("locks every key she can be found by, in a fixed order, before looking", async () => {
    const calls: string[] = [];
    const watched: Db = {
      async query<R>(text: string, values?: unknown[]) {
        return db.query<R>(text, values);
      },
      exec: (sql: string) => db.exec(sql),
      transaction: (fn) =>
        db.transaction((tx) =>
          fn({
            async query<R>(text: string, values?: unknown[]) {
              calls.push(text.includes("pg_advisory_xact_lock") ? `lock ${String(values?.[0])}` : "read or write");
              return tx.query<R>(text, values);
            },
            exec: (sql: string) => tx.exec(sql),
          }),
        ),
    };
    await receiveLead({ source: "instagram", phone: "0500000101", instagram: { id: "ig-100", username: "Test.User1" } }, { db: watched });
    expect(calls.slice(0, 3)).toEqual(["lock lead-ig:@test.user1", "lock lead-ig:ig-100", "lock lead-phone:972500000101"]);
    expect(calls.slice(3).every((call) => call === "read or write")).toBe(true);
  });

  it("sends the Uman welcome once for a new Uman lead with a phone, and never when quiet", async () => {
    const id = await savedId({ source: "landing-page", name: "דנה טסט", phone: "0500000101", service: "uman" });
    expect(maybeSendUmanWelcome).toHaveBeenCalledTimes(1);
    expect(maybeSendUmanWelcome).toHaveBeenCalledWith({ senderId: id, service: "uman", phone: "972500000101", mondayItemId: undefined });
    await receive({ source: "landing-page", phone: "0500000101", service: "uman", inquiry: true });
    expect(maybeSendUmanWelcome).toHaveBeenCalledTimes(1);
    await receive({ source: "instagram", instagram: { id: "ig-100" }, service: "uman", quiet: true });
    await receive({ source: "instagram", instagram: { id: "ig-100" }, phone: "0500000102", quiet: true });
    expect(maybeSendUmanWelcome).toHaveBeenCalledTimes(1);
  });

  it("sends the welcome when a lead gains her phone, marked by her old board row", async () => {
    await db.query(
      `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, instagram_id, status, source, service)
       VALUES ('m-1', 'b-1', 'g-1', 'test.user1', 'ig-100', 'talking', 'instagram', 'uman')`,
    );
    const id = await savedId({ source: "instagram", instagram: { id: "ig-100" }, phone: "0500000101" });
    expect(maybeSendUmanWelcome).toHaveBeenCalledWith({ senderId: id, service: "uman", phone: "972500000101", mondayItemId: "m-1" });
  });

  it("puts the arrival on the retry list when the CRM fails or can't be reached", async () => {
    const broken: Db = { ...db, transaction: () => Promise.reject(new Error("connection refused")) };
    const arrivedAt = new Date("2026-12-14T08:00:00Z");
    expect(await receiveLead({ source: "landing-page", phone: "0500000101", arrivedAt }, { db: broken })).toEqual({ queued: true });
    expect(await receiveLead({ source: "instagram", instagram: { id: "ig-100" } })).toEqual({ queued: true });
    const rows = getDb().prepare("SELECT kind, payload, last_error FROM lead_intake_retry ORDER BY id").all() as Array<{
      kind: string;
      payload: string;
      last_error: string;
    }>;
    expect(rows.map((row) => [row.kind, row.last_error])).toEqual([
      ["receive", "connection refused"],
      ["receive", "CRM database unreachable"],
    ]);
    expect(JSON.parse(rows[0].payload)).toEqual({ source: "landing-page", phone: "0500000101", arrivedAt: "2026-12-14T08:00:00.000Z" });
    expect(JSON.parse(rows[1].payload)).toMatchObject({ source: "instagram", instagram: { id: "ig-100" }, arrivedAt: expect.any(String) });
    expect((await db.query("SELECT id FROM leads")).rows).toEqual([]);
  });

  it("refuses an arrival with neither a phone nor an Instagram id", async () => {
    await expect(receive({ source: "landing-page", name: "דנה טסט", phone: "123" })).rejects.toThrow(ValidationError);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM lead_intake_retry").get()).toEqual({ n: 0 });
  });
});
