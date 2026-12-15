import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { EMPTY_AUDIENCE, firstWordName, isEmptyAudience, resolveAudience, singleGroupId, type Audience } from "./audience.js";
import { optOut } from "./opt-outs.js";

const NOW = new Date("2026-12-08T10:00:00Z");
let db: TestDb;
let item = 0;

async function customer(firstName: string, phone: string | null, createdAt: string, optedOut = false): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO customers (first_name, last_name, phone, greetings_opt_out, created_at) VALUES ($1, 'כהן', $2, $3, $4) RETURNING id",
    [firstName, phone, optedOut, createdAt],
  );
  return rows[0]!.id;
}

async function lead(name: string, phone: string, status: string, options: { archived?: boolean; removed?: boolean } = {}): Promise<string> {
  item += 1;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, status, source, archived, removed_at, created_at, updated_at)
     VALUES ($1, 'b1', 'g1', $2, $3, $4, 'landing-page', $5, $6, $7, $7) RETURNING id`,
    [`item-${item}`, name, phone, status, options.archived ?? false, options.removed ? NOW : null, `2026-11-${String(item).padStart(2, "0")}T10:00:00Z`],
  );
  return rows[0]!.id;
}

async function group(name: string, members: string[]): Promise<string> {
  const { rows } = await db.query<{ id: string }>("INSERT INTO groups (name, kind) VALUES ($1, 'flight') RETURNING id", [name]);
  for (const id of members) await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [rows[0]!.id, id]);
  return rows[0]!.id;
}

const audience = (parts: Partial<Audience>): Audience => ({ ...EMPTY_AUDIENCE, ...parts });

let sara: string, dana: string, rachel: string, noa: string, uman: string, avi: string, nameless: string, danaLead: string;

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  item = 0;
  sara = await customer("שרה", "0501111111", "2026-01-01T10:00:00Z");
  dana = await customer("דנה", "0502222222", "2026-01-02T10:00:00Z");
  // A family: two cards share one number; the older card's name is used.
  rachel = await customer("רחל", "0503333333", "2026-01-03T10:00:00Z");
  noa = await customer("נועה", "972503333333", "2026-01-04T10:00:00Z");
  await customer("משה", null, "2026-01-05T10:00:00Z");
  await customer("יוסי", "03-5555555", "2026-01-06T10:00:00Z");
  await customer("אורי", "0504444444", "2026-01-07T10:00:00Z", true);
  uman = await group("טיסה לאומן", [dana]);
  avi = await lead("אבי לוי", "0505555555", "new");
  nameless = await lead("123 456", "0506666666", "new");
  danaLead = await lead("דנה כהן", "0502222222", "talking");
  await lead("ארכיון", "0507777777", "new", { archived: true });
  await lead("נמחק", "0508888888", "new", { removed: true });
});

describe("resolveAudience", () => {
  it("sends to all customers once per number, oldest card first, and counts who's left out", async () => {
    const { recipients, leftOut } = await resolveAudience(db, audience({ allCustomers: true }), { needsFirstName: false });
    expect(recipients).toEqual([
      { phone: "972501111111", firstName: "שרה", customerId: sara, leadId: null },
      { phone: "972502222222", firstName: "דנה", customerId: dana, leadId: null },
      { phone: "972503333333", firstName: "רחל", customerId: rachel, leadId: null },
    ]);
    // Noa shares Rachel's number; Moshe has no phone and Yossi a landline; Uri opted out.
    expect(leftOut).toEqual({ noPhone: 2, optedOut: 1, noFirstName: 0, duplicates: 1 });
  });

  it("sends to a trip's members", async () => {
    const { recipients } = await resolveAudience(db, audience({ groupIds: [uman] }), { needsFirstName: true });
    expect(recipients.map((r) => r.customerId)).toEqual([dana]);
  });

  it("sends to leads by status, never archived or removed ones, and leaves out leads without a first name when the text needs one", async () => {
    const withName = await resolveAudience(db, audience({ leadStatuses: ["new"] }), { needsFirstName: true });
    expect(withName.recipients).toEqual([{ phone: "972505555555", firstName: "אבי", customerId: null, leadId: avi }]);
    expect(withName.leftOut.noFirstName).toBe(1);
    const anyName = await resolveAudience(db, audience({ leadStatuses: ["new"] }), { needsFirstName: false });
    expect(anyName.recipients.map((r) => r.leadId)).toEqual([avi, nameless]);
  });

  it("sends once to a lead who is also a customer, by the customer's name", async () => {
    const { recipients, leftOut } = await resolveAudience(db, audience({ groupIds: [uman], leadStatuses: ["talking"] }), { needsFirstName: true });
    expect(recipients).toEqual([{ phone: "972502222222", firstName: "דנה", customerId: dana, leadId: null }]);
    expect(leftOut.duplicates).toBe(1);
    const leadOnly = await resolveAudience(db, audience({ leadIds: [danaLead] }), { needsFirstName: true });
    expect(leadOnly.recipients).toEqual([{ phone: "972502222222", firstName: "דנה", customerId: dana, leadId: danaLead }]);
  });

  it("names a family's number by its oldest card, even when a newer card is picked", async () => {
    const { recipients } = await resolveAudience(db, audience({ customerIds: [noa] }), { needsFirstName: true });
    expect(recipients).toEqual([{ phone: "972503333333", firstName: "רחל", customerId: rachel, leadId: null }]);
  });

  it("leaves out numbers on the opt-out list, leads' too", async () => {
    await optOut(db, "0505555555", "replied-stop", null, NOW);
    const { recipients, leftOut } = await resolveAudience(db, audience({ leadIds: [avi], customerIds: [sara] }), { needsFirstName: false });
    expect(recipients.map((r) => r.phone)).toEqual(["972501111111"]);
    expect(leftOut.optedOut).toBe(1);
  });

  it("leaves out a lead known only on Instagram, as one without a phone", async () => {
    await db.query(
      `INSERT INTO leads (name, phone, instagram_id, instagram_username, status, source, created_at, updated_at)
       VALUES ('ליד בדיקה', NULL, 'ig-100', 'test.user1', 'new', 'instagram', $1, $1)`,
      [NOW],
    );
    const { recipients, leftOut } = await resolveAudience(db, audience({ leadStatuses: ["new"] }), { needsFirstName: false });
    expect(recipients.map((r) => r.leadId)).toEqual([avi, nameless]);
    expect(leftOut).toEqual({ noPhone: 1, optedOut: 0, noFirstName: 0, duplicates: 0 });
  });
});

describe("audience helpers", () => {
  it("knows an empty audience and one made of a single group", () => {
    expect(isEmptyAudience(EMPTY_AUDIENCE)).toBe(true);
    expect(isEmptyAudience(audience({ leadStatuses: ["new"] }))).toBe(false);
    expect(singleGroupId(audience({ groupIds: ["g1"] }))).toBe("g1");
    expect(singleGroupId(audience({ groupIds: ["g1"], leadIds: ["l1"] }))).toBeNull();
    expect(singleGroupId(audience({ groupIds: ["g1", "g2"] }))).toBeNull();
  });

  it("takes a lead's first word that has a letter in it", () => {
    expect(firstWordName("  אבי לוי ")).toBe("אבי");
    expect(firstWordName("123 Dana")).toBe("Dana");
    expect(firstWordName("123 456")).toBeNull();
  });
});
