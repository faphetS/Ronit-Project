import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../../db/startup.js", () => ({ crmDatabase: vi.fn(async () => null) }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn(async () => undefined) }));

import type { Db } from "../../config/pg.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { instagramLeadIsActive, isBookedCustomer, leadIsLive } from "./lead-intake.service.js";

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

const UNKNOWN_ID = "7f1c1a52-0000-4000-8000-000000000000";

describe("leadIsLive", () => {
  it("says whether her lead is still there, archived or not", async () => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO leads (name, phone, status, source, archived, removed_at) VALUES
         ('חיה', '972500000101', 'new', 'manual', false, NULL),
         ('בארכיון', '972500000102', 'new', 'manual', true, NULL),
         ('הוסרה', '972500000103', 'new', 'manual', false, now())
       RETURNING id`,
    );
    expect(await leadIsLive(rows[0].id, { db })).toBe(true);
    expect(await leadIsLive(rows[1].id, { db })).toBe(true);
    expect(await leadIsLive(rows[2].id, { db })).toBe(false);
    expect(await leadIsLive(UNKNOWN_ID, { db })).toBe(false);
    expect(await leadIsLive("5001", { db })).toBe(false);
  });

  it("answers null when the CRM can't be reached", async () => {
    expect(await leadIsLive(UNKNOWN_ID)).toBeNull();
    const broken: Db = { ...db, query: () => Promise.reject(new Error("connection refused")) };
    expect(await leadIsLive(UNKNOWN_ID, { db: broken })).toBeNull();
  });
});

describe("isBookedCustomer", () => {
  async function booked(startsOn: string, kind = "flight", removed = false): Promise<void> {
    const group = await db.query<{ id: string }>(
      "INSERT INTO groups (name, kind, starts_on, removed_at) VALUES ('טיסה לבדיקה', $1, $2, $3) RETURNING id",
      [kind, startsOn, removed ? new Date() : null],
    );
    const customer = await db.query<{ id: string }>("INSERT INTO customers (first_name, phone) VALUES ('דנה', '972500000101') RETURNING id");
    await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [group.rows[0].id, customer.rows[0].id]);
  }

  it("finds her on a flight that hasn't left yet, by any of her numbers", async () => {
    await booked("2099-01-01");
    expect(await isBookedCustomer(["0500000199", "050-000-0101"], { db })).toBe(true);
    expect(await isBookedCustomer(["0500000199"], { db })).toBe(false);
  });

  it("doesn't count a past flight, an event or a removed group", async () => {
    await booked("2000-01-01");
    await booked("2099-01-01", "event");
    await booked("2099-01-01", "flight", true);
    expect(await isBookedCustomer(["0500000101"], { db })).toBe(false);
  });

  it("can't match without a number, and answers null when the CRM can't be reached", async () => {
    expect(await isBookedCustomer([], { db })).toBe(false);
    expect(await isBookedCustomer(["12"], { db })).toBe(false);
    expect(await isBookedCustomer(["0500000101"])).toBeNull();
  });
});

describe("instagramLeadIsActive", () => {
  it("says whether a lead with her Instagram id is in the leads: not archived, not removed", async () => {
    await db.query(
      `INSERT INTO leads (name, status, source, instagram_id, archived, removed_at) VALUES
         ('פעילה', 'new', 'instagram', 'ig-test-active', false, NULL),
         ('בארכיון', 'new', 'instagram', 'ig-test-archived', true, NULL),
         ('הוסרה', 'new', 'instagram', 'ig-test-removed', false, now())`,
    );
    expect(await instagramLeadIsActive("ig-test-active", { db })).toBe(true);
    expect(await instagramLeadIsActive("ig-test-archived", { db })).toBe(false);
    expect(await instagramLeadIsActive("ig-test-removed", { db })).toBe(false);
    expect(await instagramLeadIsActive("ig-test-unknown", { db })).toBe(false);
  });

  it("answers null when the CRM can't be reached", async () => {
    expect(await instagramLeadIsActive("ig-test-active")).toBeNull();
    const broken: Db = { ...db, query: () => Promise.reject(new Error("connection refused")) };
    expect(await instagramLeadIsActive("ig-test-active", { db: broken })).toBeNull();
  });
});
