import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("../../db/startup.js", () => ({ crmDatabase: vi.fn(async () => null) }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn(async () => undefined) }));

import type { Db } from "../../config/pg.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { getLead, listLeads } from "../dashboard/leads.service.js";
import { findLiveLeadId } from "../leads-intake/lead-intake.repository.js";
import { receiveLead } from "../leads-intake/lead-intake.service.js";
import type { ReceiveLeadInput, ReceiveLeadResult } from "../leads-intake/lead-intake.types.js";
import { ARCHIVE, CRM, FLIGHT, fakeAccount, fakeMonday, type FakeMonday } from "./monday-copy.fake.js";
import { copyTotals, followClosedRow } from "./monday-copy.repository.js";
import { copyFromMonday, copyRecentLeads, type CopyDeps } from "./monday-copy.service.js";

/**
 * One person, one lead (spec 2026-12-15, "The CRM follows the leads board"): every source saves a lead in the CRM through
 * the intake and writes her row on the leads board, and the copy joins that row to her lead instead of adding a second.
 */

let db: TestDb;
let clock: Date;
let monday: FakeMonday;

function deps(overrides: Partial<CopyDeps> = {}): CopyDeps {
  return { db, gql: monday.gql, boards: { crm: CRM, archive: ARCHIVE }, now: () => clock, ...overrides };
}

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  clock = new Date("2026-11-02T08:00:00Z");
  monday = fakeMonday(fakeAccount());
});

const board = (id: string) => monday.boards.find((b) => b.id === id)!;

/** A row added to the leads board now, at the top, as a source writes it. */
function addRow(id: string, name: string, phone: string, at: string) {
  board(CRM).rows.unshift({ id, name, group: "g_new", created: at, updated: at, values: { phone } });
}

async function intake(input: ReceiveLeadInput): Promise<string> {
  const result = await receiveLead(input, { db });
  if (result.queued) throw new Error("the arrival was queued");
  return result.leadId;
}

interface Row {
  id: string;
  monday_item_id: string | null;
  monday_board_id: string | null;
  earlier_monday_item_ids: string[];
  name: string;
  status: string;
  archived: boolean;
  removed: boolean;
}

/** Every lead with this phone, hidden ones too. */
async function withPhone(phone: string): Promise<Row[]> {
  const { rows } = await db.query<Row>(
    `SELECT id, monday_item_id, monday_board_id, earlier_monday_item_ids, name, status, archived, removed_at IS NOT NULL AS removed
     FROM leads WHERE phone = $1 ORDER BY created_at, monday_item_id`,
    [phone],
  );
  return rows;
}

async function leadCount(): Promise<number> {
  return (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM leads")).rows[0].n;
}

async function historyOf(id: string): Promise<string[]> {
  return (await getLead(db, id)).history.map((event) => event.text);
}

/**
 * The db, writing down what each transaction asks: "lock <key>", a SET as written, "write" (an INSERT, UPDATE or
 * DELETE) or "read".
 */
function watched(calls: string[]): Db {
  return {
    query: (text, values) => db.query(text, values),
    exec: (sql) => db.exec(sql),
    transaction: (fn) =>
      db.transaction((tx) =>
        fn({
          async query<R>(text: string, values?: unknown[]) {
            if (text.includes("pg_advisory_xact_lock")) calls.push(`lock ${String(values?.[0])}`);
            else if (/^\s*SET\b/i.test(text)) calls.push(text.trim());
            else calls.push(/^\s*(INSERT|UPDATE|DELETE)\b/i.test(text) ? "write" : "read");
            return tx.query<R>(text, values);
          },
          exec: (sql: string) => tx.exec(sql),
        }),
      ),
  };
}

describe("a new row of the leads board joins her lead", () => {
  it("joins the lead the intake made for her, through the recent copy: one lead", async () => {
    await copyFromMonday(deps(), "schedule");
    const id = await intake({ source: "landing-page", name: "דנה טסט", phone: "050-000-0101", email: "test1@example.com" });
    addRow("104", "דנה טסט", "0500000101", "2026-11-02T08:09:00Z");
    clock = new Date("2026-11-02T08:10:00Z");

    expect(await copyRecentLeads(deps())).toBe(2);

    expect(await withPhone("972500000101")).toEqual([
      { id, monday_item_id: "104", monday_board_id: CRM, earlier_monday_item_ids: [], name: "דנה טסט", status: "new", archived: false, removed: false },
    ]);
    expect(await leadCount()).toBe(4);
  });

  it("joins the lead the intake made for her, through the full copy: one lead", async () => {
    await copyFromMonday(deps(), "schedule");
    const id = await intake({ source: "landing-page", name: "דנה טסט", phone: "0500000101" });
    addRow("104", "דנה טסט", "0500000101", "2026-11-02T08:09:00Z");
    clock = new Date("2026-11-02T10:00:00Z");

    expect((await copyFromMonday(deps(), "schedule")).status).toBe("completed");

    expect(await withPhone("972500000101")).toEqual([expect.objectContaining({ id, monday_item_id: "104", monday_board_id: CRM, removed: false })]);
    expect(await leadCount()).toBe(4);
  });

  it("moves a lead on the old board to her new row: one lead, her old row's notes still show, and the old row is never a lead again", async () => {
    board(ARCHIVE).notes.push({ id: "n9", item_id: "91", created_at: "2026-07-01T10:00:00Z", text_body: "נסעה בטו באב", creator: { name: "Ronit" } });
    await copyFromMonday(deps(), "schedule");
    const [old] = await withPhone("972529998877");
    expect(old).toMatchObject({ monday_item_id: "91", monday_board_id: ARCHIVE, archived: true });
    addRow("104", "רחל לוי", "0529998877", "2026-11-02T08:09:00Z");
    clock = new Date("2026-11-02T08:10:00Z");

    await copyRecentLeads(deps());

    const moved = { ...old, monday_item_id: "104", monday_board_id: CRM, earlier_monday_item_ids: ["91"], status: "new", archived: false };
    expect(await withPhone("972529998877")).toEqual([moved]);
    expect(await historyOf(old.id)).toEqual(["נסעה בטו באב"]);
    expect((await listLeads(db)).find((lead) => lead.id === old.id)).toMatchObject({ lastNote: "נסעה בטו באב" });

    // A day later the full copy reads the old board again, and every row's notes.
    clock = new Date("2026-11-03T08:00:00Z");
    expect((await copyFromMonday(deps(), "schedule")).status).toBe("completed");
    expect(await withPhone("972529998877")).toEqual([moved]);
    expect(await historyOf(old.id)).toEqual(["נסעה בטו באב"]);
  });

  it("says on each of her notes the board it was written on: her old row's and her new row's", async () => {
    board(ARCHIVE).notes.push({ id: "n9", item_id: "91", created_at: "2026-07-01T10:00:00Z", text_body: "נסעה בטו באב", creator: { name: "Ronit" } });
    await copyFromMonday(deps(), "schedule");
    const [old] = await withPhone("972529998877");
    addRow("104", "רחל לוי", "0529998877", "2026-11-02T08:09:00Z");
    board(CRM).notes.unshift({ id: "n10", item_id: "104", created_at: "2026-11-02T08:30:00Z", text_body: "רוצה לחזור לאומן", creator: { name: "Ronit" } });
    clock = new Date("2026-11-02T10:00:00Z");

    expect((await copyFromMonday(deps(), "schedule")).status).toBe("completed");

    expect((await getLead(db, old.id)).history.map((event) => [event.text, event.mondayBoard])).toEqual([
      ["רוצה לחזור לאומן", "רונית  - CRM"],
      ["נסעה בטו באב", "רונית -CRM ישן"],
    ]);
  });

  it("prefers a lead with no row, then one whose row is gone, then one on the old board, then one in a trip; in each, the intake's choice", async () => {
    await copyFromMonday(deps(), "schedule");
    const [oldBoard] = await withPhone("972529998877");
    const add = async (rowId: string | null, boardId: string | null, archived: boolean, created: string, updated: string) =>
      (
        await db.query<{ id: string }>(
          `INSERT INTO leads (monday_item_id, monday_board_id, name, phone, status, source, archived, created_at, updated_at)
           VALUES ($1, $2, 'רחל לוי', '972529998877', 'new', 'manual', $3, $4, $5) RETURNING id`,
          [rowId, boardId, archived, created, updated],
        )
      ).rows[0].id;
    // In each tier the order is the intake's (lockLiveLeadByPhone): not archived first, then the one touched last.
    const names = new Map([
      [await add(null, null, false, "2026-11-01T08:00:00Z", "2026-11-02T07:30:00Z"), "no row, touched last"],
      [await add(null, null, false, "2026-11-02T07:00:00Z", "2026-11-02T07:00:00Z"), "no row, made last"],
      [await add(null, null, true, "2026-11-02T07:45:00Z", "2026-11-02T07:45:00Z"), "no row, archived"],
      [await add("80", null, false, "2026-09-01T08:00:00Z", "2026-10-15T08:00:00Z"), "row gone, touched last"],
      [await add("81", null, false, "2026-10-01T08:00:00Z", "2026-10-01T08:00:00Z"), "row gone, made last"],
      [oldBoard.id, "old board"],
      [await add("9001", FLIGHT, false, "2026-08-01T08:00:00Z", "2026-08-02T08:00:00Z"), "in a trip"],
    ]);
    // The intake, given her phone now, finds the same lead the copy joins her first row to.
    expect(names.get((await findLiveLeadId(db, { phone: "0529998877" }))!)).toBe("no row, touched last");
    for (const [n, id] of ["104", "105", "106", "107", "108", "109", "110", "111"].entries()) {
      addRow(id, "רחל לוי", "0529998877", `2026-11-02T08:0${n + 1}:00Z`);
    }
    clock = new Date("2026-11-02T10:00:00Z");

    await copyFromMonday(deps(), "schedule");

    const rows = await withPhone("972529998877");
    expect(rows.map((row) => [names.get(row.id) ?? "a new lead", row.monday_item_id, row.monday_board_id, row.earlier_monday_item_ids])).toEqual([
      ["no row, touched last", "104", CRM, []],
      ["no row, made last", "105", CRM, []],
      ["no row, archived", "106", CRM, []],
      ["row gone, touched last", "107", CRM, ["80"]],
      ["row gone, made last", "108", CRM, ["81"]],
      ["old board", "109", CRM, ["91"]],
      ["in a trip", "110", CRM, ["9001"]],
      ["a new lead", "111", CRM, []],
    ]);
  });

  it("joins a booked customer who comes back to her lead in the trip, the lead the intake found: one lead", async () => {
    await copyFromMonday(deps(), "schedule");
    const [yael] = await withPhone("972542212219");
    await followClosedRow(db, "101", "9001", FLIGHT);
    board(CRM).rows = board(CRM).rows.filter((row) => row.id !== "101");
    // She writes again: the intake finds her lead in the trip by her phone, and notes she's back.
    expect(await intake({ source: "landing-page", name: "יעל פרץ", phone: "0542212219", inquiry: true })).toBe(yael.id);
    // Her new row on the leads board.
    addRow("104", "יעל פרץ", "0542212219", "2026-11-02T08:09:00Z");
    clock = new Date("2026-11-02T08:10:00Z");

    await copyRecentLeads(deps());
    const back = { ...yael, monday_item_id: "104", monday_board_id: CRM, earlier_monday_item_ids: ["101", "9001"], status: "new", archived: false };
    expect(await withPhone("972542212219")).toEqual([back]);
    clock = new Date("2026-11-02T10:00:00Z");
    await copyFromMonday(deps(), "schedule");

    expect(await withPhone("972542212219")).toEqual([back]);
    expect(await historyOf(yael.id)).toEqual(["פנתה שוב דרך האתר", "שלחתי לה את המסלול", "אין מענה, לחזור מחר"]);
  });

  it("leaves a lead that follows another row of the leads board alone: a new row with her phone is a second lead, as before", async () => {
    await copyFromMonday(deps(), "schedule");
    addRow("104", "יעל פרץ", "0542212219", "2026-11-02T08:09:00Z");
    clock = new Date("2026-11-02T08:10:00Z");

    await copyRecentLeads(deps());

    expect((await withPhone("972542212219")).map((row) => [row.monday_item_id, row.earlier_monday_item_ids])).toEqual([
      ["101", []],
      ["104", []],
    ]);
  });
});

describe("the office's status when a new row joins her lead", () => {
  it("keeps the status the office gave the lead the intake made, even before her row came, until her row's status changes", async () => {
    await copyFromMonday(deps(), "schedule");
    const id = await intake({ source: "landing-page", name: "דנה טסט", phone: "0500000101" });
    await db.query("UPDATE leads SET status = 'talking', status_changed_at = $2 WHERE id = $1", [id, "2026-11-02T08:05:00Z"]);
    addRow("104", "דנה טסט", "0500000101", "2026-11-02T08:09:00Z");
    clock = new Date("2026-11-02T08:10:00Z");

    await copyRecentLeads(deps());
    expect(await withPhone("972500000101")).toEqual([expect.objectContaining({ id, monday_item_id: "104", status: "talking" })]);
    clock = new Date("2026-11-02T10:00:00Z");
    await copyFromMonday(deps(), "schedule");
    expect(await withPhone("972500000101")).toEqual([expect.objectContaining({ id, monday_item_id: "104", status: "talking" })]);

    // Her row's label changes on the board: the row's status wins again.
    const row = board(CRM).rows.find((candidate) => candidate.id === "104")!;
    row.values.contact = "אין מענה";
    row.updated = "2026-11-02T10:05:00Z";
    clock = new Date("2026-11-02T10:10:00Z");
    await copyRecentLeads(deps());
    expect(await withPhone("972500000101")).toEqual([expect.objectContaining({ id, status: "no-answer" })]);
  });

  it.each([
    ["made before her new row gives her the row's status", "2026-11-02T10:05:00Z", "new"],
    ["made after her new row stays", "2026-11-02T10:12:00Z", "not-relevant"],
  ])("on a lead on the old board, one whose row is gone or one in a trip, the office's change %s", async (_, changedAt, status) => {
    await copyFromMonday(deps(), "schedule");
    await followClosedRow(db, "101", "9001", FLIGHT);
    board(CRM).rows = board(CRM).rows.filter((row) => row.id !== "103" && row.id !== "101");
    // Her lead was worked on, so it stays when her row goes (it loses its board).
    await db.query("UPDATE leads SET status_changed_at = '2026-11-02T09:00:00Z' WHERE monday_item_id = '103'");
    clock = new Date("2026-11-02T10:00:00Z");
    await copyFromMonday(deps(), "schedule");
    await db.query("UPDATE leads SET status = 'not-relevant', status_changed_at = $1 WHERE monday_item_id IN ('103', '91', '9001')", [changedAt]);
    addRow("104", "שירה כהן", "0501112233", "2026-11-02T10:10:00Z");
    addRow("105", "רחל לוי", "0529998877", "2026-11-02T10:10:00Z");
    addRow("106", "יעל פרץ", "0542212219", "2026-11-02T10:10:00Z");
    clock = new Date("2026-11-02T10:15:00Z");

    // Three new rows: the full copy reads them all (the recent copy reads the two changed last).
    await copyFromMonday(deps(), "schedule");

    const of = async (phone: string) => (await withPhone(phone)).map((row) => [row.monday_item_id, row.earlier_monday_item_ids, row.status]);
    expect(await of("972501112233")).toEqual([["104", ["103"], status]]);
    expect(await of("972529998877")).toEqual([["105", ["91"], status]]);
    expect(await of("972542212219")).toEqual([["106", ["101", "9001"], status]]);
  });

  it("gives the lead her row's status when the office never changed it", async () => {
    await copyFromMonday(deps(), "schedule");
    const id = await intake({ source: "landing-page", name: "דנה טסט", phone: "0500000101" });
    addRow("104", "דנה טסט", "0500000101", "2026-11-02T08:09:00Z");
    board(CRM).rows[0].values.contact = "אין מענה";
    clock = new Date("2026-11-02T08:10:00Z");

    await copyRecentLeads(deps());

    expect(await withPhone("972500000101")).toEqual([expect.objectContaining({ id, monday_item_id: "104", status: "no-answer" })]);
  });
});

describe("what her lead keeps when her row joins it", () => {
  const fields = async (id: string) =>
    (await db.query<{ email: string | null; last_message: string | null; source: string }>("SELECT email, last_message, source FROM leads WHERE id = $1", [id]))
      .rows[0];

  it("keeps the intake's email, last message and a source the board can't give, until her row has its own", async () => {
    await copyFromMonday(deps(), "schedule");
    const dana = await intake({ source: "whatsapp", name: "דנה טסט", phone: "0500000101", email: "test1@example.com", message: "אפשר פרטים על הטיסה?" });
    const noa = await intake({ source: "facebook", name: "נועה טסט", phone: "0500000102", email: "test2@example.com" });
    addRow("104", "דנה טסט", "0500000101", "2026-11-02T08:08:00Z");
    addRow("105", "נועה טסט", "0500000102", "2026-11-02T08:09:00Z");
    clock = new Date("2026-11-02T08:10:00Z");

    await copyRecentLeads(deps());

    // Her row has no email and no Instagram message; the board says "landing-page" for both.
    expect(await fields(dana)).toEqual({ email: "test1@example.com", last_message: "הודעה 1: אפשר פרטים על הטיסה?", source: "whatsapp" });
    // Facebook is a source the board gives: her row's wins.
    expect(await fields(noa)).toEqual({ email: "test2@example.com", last_message: null, source: "landing-page" });

    // Her row gets its own email and an Instagram message: they win.
    const row = board(CRM).rows.find((candidate) => candidate.id === "104")!;
    Object.assign(row.values, { email: "test3@example.com", ig: "היי" });
    row.updated = "2026-11-02T09:00:00Z";
    clock = new Date("2026-11-02T10:00:00Z");
    await copyFromMonday(deps(), "schedule");
    expect(await fields(dana)).toEqual({ email: "test3@example.com", last_message: "היי", source: "whatsapp" });
  });
});

describe("the copy and the intake at the same moment", () => {
  it("make one lead when the intake saves her first", async () => {
    await copyFromMonday(deps(), "schedule");
    addRow("104", "דנה טסט", "0500000101", "2026-11-02T08:09:00Z");
    clock = new Date("2026-11-02T08:10:00Z");

    // The copy starts while the intake's transaction is open: PGlite runs one transaction at a time, so it waits.
    let copied: Promise<number | null> | undefined;
    const busy: Db = {
      ...db,
      transaction: (fn) =>
        db.transaction((tx) => {
          copied ??= copyRecentLeads(deps());
          return fn(tx);
        }),
    };

    const received = await receiveLead({ source: "landing-page", name: "דנה טסט", phone: "0500000101" }, { db: busy });

    expect(await copied).toBe(2);
    expect(received).toEqual({ queued: false, leadId: expect.any(String), created: true });
    expect(await withPhone("972500000101")).toEqual([
      expect.objectContaining({ id: (received as { leadId: string }).leadId, monday_item_id: "104", removed: false }),
    ]);
  });

  it("make one lead when the copy saves her first", async () => {
    await copyFromMonday(deps(), "schedule");
    addRow("104", "דנה טסט", "0500000101", "2026-11-02T08:09:00Z");
    clock = new Date("2026-11-02T08:10:00Z");
    // The intake asks while the copy's transaction is open: PGlite runs one transaction at a time, so it waits for the copy.
    let received: Promise<ReceiveLeadResult> | undefined;
    const busy: Db = {
      ...db,
      transaction: (fn) =>
        db.transaction((tx) => {
          received ??= receiveLead({ source: "landing-page", name: "דנה טסט", phone: "0500000101" }, { db });
          return fn(tx);
        }),
    };

    expect(await copyRecentLeads(deps({ db: busy }))).toBe(2);

    const result = await received!;
    const rows = await withPhone("972500000101");
    expect(rows).toEqual([expect.objectContaining({ monday_item_id: "104", removed: false })]);
    expect(result).toEqual({ queued: false, leadId: rows[0].id, created: false });
  });

  it("takes the copy's own lock, then the intake's lock on each new row's phone in the intake's order, before it reads or writes anything", async () => {
    await copyFromMonday(deps(), "schedule");
    const intakeCalls: string[] = [];
    await receiveLead({ source: "landing-page", name: "דנה טסט", phone: "0500000101" }, { db: watched(intakeCalls) });
    // The newer row, at the top of the board, has the lower number.
    addRow("104", "דנה טסט", "0500000101", "2026-11-02T08:08:00Z");
    addRow("105", "נועה טסט", "0500000100", "2026-11-02T08:09:00Z");
    clock = new Date("2026-11-02T08:10:00Z");

    const recent: string[] = [];
    await copyRecentLeads(deps({ db: watched(recent) }));

    const locks = recent.filter((call) => call.startsWith("lock "));
    expect(locks).toEqual(["lock monday-copy-leads", "lock lead-phone:972500000100", "lock lead-phone:972500000101"]);
    // The copy's lock is the transaction's first step, before it reads the rows leads followed before.
    expect(recent[0]).toBe("lock monday-copy-leads");
    // The same key the intake locks for her phone; the intake never takes the copy's lock.
    expect(intakeCalls).toContain("lock lead-phone:972500000101");
    expect(intakeCalls).not.toContain("lock monday-copy-leads");
    expect(recent.indexOf("write")).toBeGreaterThan(recent.lastIndexOf(locks[2]));

    // The full copy's transaction also writes boards, trips and notes: the locks still come before all of them.
    addRow("106", "מיכל טסט", "0500000102", "2026-11-02T09:00:00Z");
    clock = new Date("2026-11-02T10:00:00Z");
    const full: string[] = [];
    expect((await copyFromMonday(deps({ db: watched(full) }), "schedule")).status).toBe("completed");
    expect(full.filter((call) => call.startsWith("lock "))).toEqual(["lock monday-copy-leads", "lock lead-phone:972500000102"]);
    expect(full[0]).toBe("lock monday-copy-leads");
    expect(full.indexOf("write")).toBeGreaterThan(full.indexOf("lock lead-phone:972500000102"));
    expect(await withPhone("972500000102")).toEqual([expect.objectContaining({ monday_item_id: "106" })]);
  });

  it("makes the close flow's CRM write take the copy's lock alone, with short lock and statement timeouts", async () => {
    await copyFromMonday(deps(), "schedule");
    const close: string[] = [];

    expect(await followClosedRow(watched(close), "101", "9001", FLIGHT)).toEqual(expect.any(String));

    expect(close).toEqual(["SET LOCAL lock_timeout = '5s'", "SET LOCAL statement_timeout = '15s'", "lock monday-copy-leads", "write"]);
  });
});

describe("a row that leaves the leads board", () => {
  /** A staff member, for notes a person wrote. */
  const staffMember = async () =>
    (await db.query<{ id: string }>("INSERT INTO staff_users (email, name, role) VALUES ('test.staff@example.com', 'טסט', 'office') RETURNING id")).rows[0].id;
  const note = (leadId: string, byUserId: string | null, category: string, text: string) =>
    db.query("INSERT INTO lead_notes (lead_id, by_user_id, at, text, category) VALUES ($1, $2, '2026-11-02T08:30:00Z', $3, $4)", [leadId, byUserId, text, category]);

  it("leaves a lead someone worked on in the CRM at the full copy: no board, the same row id, and her row's notes", async () => {
    board(CRM).notes.unshift({ id: "n5", item_id: "103", created_at: "2026-10-31T10:00:00Z", text_body: "ביקשה שנחזור אחרי החג", creator: { name: "Ronit" } });
    await copyFromMonday(deps(), "schedule");
    const [shira] = await withPhone("972501112233");
    await note(shira.id, await staffMember(), "note", "דיברנו, מחכה לתאריכים");
    board(CRM).rows = board(CRM).rows.filter((row) => row.id !== "103");

    clock = new Date("2026-11-02T10:00:00Z");
    await copyFromMonday(deps(), "schedule");
    const kept = { ...shira, monday_item_id: "103", monday_board_id: null, removed: false };
    expect(await withPhone("972501112233")).toEqual([kept]);
    expect(await historyOf(shira.id)).toEqual(["דיברנו, מחכה לתאריכים", "ביקשה שנחזור אחרי החג"]);

    // The next day every row's notes are read again: hers stay.
    clock = new Date("2026-11-03T08:00:00Z");
    await copyFromMonday(deps(), "schedule");
    expect(await withPhone("972501112233")).toEqual([kept]);
    expect(await historyOf(shira.id)).toEqual(["דיברנו, מחכה לתאריכים", "ביקשה שנחזור אחרי החג"]);
    expect((await listLeads(db)).map((lead) => lead.id)).toContain(shira.id);
  });

  it("hides a lead nobody worked on in the CRM when the office deletes its row, on either board; automatic notes don't count", async () => {
    await copyFromMonday(deps(), "schedule");
    const [shira] = await withPhone("972501112233");
    const [rachel] = await withPhone("972529998877");
    await note(shira.id, null, "auto", "פנתה שוב דרך האתר");
    board(CRM).rows = board(CRM).rows.filter((row) => row.id !== "103");
    board(ARCHIVE).rows = [];

    // The recent copy can't see a row go: she stays until the full copy.
    clock = new Date("2026-11-02T08:10:00Z");
    await copyRecentLeads(deps());
    expect(await withPhone("972501112233")).toEqual([shira]);

    // A day later the full copy reads both boards.
    clock = new Date("2026-11-03T08:00:00Z");
    expect((await copyFromMonday(deps(), "schedule")).status).toBe("completed");
    expect(await withPhone("972501112233")).toEqual([{ ...shira, monday_board_id: null, removed: true }]);
    expect(await withPhone("972529998877")).toEqual([{ ...rachel, monday_board_id: null, removed: true }]);
    expect((await listLeads(db)).map((lead) => lead.id)).not.toContain(shira.id);
    await expect(getLead(db, shira.id)).rejects.toThrow();
    // Her row comes back (restored on Monday): so does she.
    board(CRM).rows.push({ id: "103", name: "שירה כהן", group: "g_new", created: "2026-10-30T08:00:00Z", updated: "2026-11-03T09:00:00Z", values: { phone: "+972501112233", source: "ממומן" } });
    clock = new Date("2026-11-03T10:00:00Z");
    await copyFromMonday(deps(), "schedule");
    expect(await withPhone("972501112233")).toEqual([expect.objectContaining({ id: shira.id, monday_board_id: CRM, removed: false })]);
  });

  it.each([
    ["a note a person wrote", async (id: string) => note(id, await staffMember(), "question", "מה עם הדרכון?")],
    ["a note whose writer's account is gone", (id: string) => note(id, null, "note", "התקשרתי")],
    ["a call the office made with her (its call note)", (id: string) => note(id, null, "call", "שיחה יוצאת · 2:05 · test.agent")],
    ["a status change", (id: string) => db.query("UPDATE leads SET status = 'talking', status_changed_at = '2026-11-02T08:30:00Z' WHERE id = $1", [id])],
    [
      "a group",
      async (id: string) => {
        const card = await db.query<{ id: string }>("INSERT INTO customers (first_name, last_name, phone, source) VALUES ('שירה', 'כהן', '972501112233', 'facebook') RETURNING id");
        await db.query("UPDATE leads SET customer_id = $2 WHERE id = $1", [id, card.rows[0].id]);
      },
    ],
    ["the office's own record of her (Add lead, a phone added)", (id: string) => db.query("INSERT INTO audit_log (action, details) VALUES ('lead-phone-added', $1)", [JSON.stringify({ leadId: id })])],
  ])("keeps a lead whose row the office deletes when someone worked on it in the CRM: %s", async (_, work) => {
    await copyFromMonday(deps(), "schedule");
    const [shira] = await withPhone("972501112233");
    await work(shira.id);
    board(CRM).rows = board(CRM).rows.filter((row) => row.id !== "103");
    clock = new Date("2026-11-02T10:00:00Z");

    await copyFromMonday(deps(), "schedule");

    expect(await withPhone("972501112233")).toEqual([expect.objectContaining({ id: shira.id, monday_item_id: "103", monday_board_id: null, removed: false })]);
    expect((await getLead(db, shira.id)).id).toBe(shira.id);
  });

  it("joins her new row to her lead when her old row went in the same full copy: one lead, with the old row's notes", async () => {
    board(CRM).notes.unshift({ id: "n5", item_id: "103", created_at: "2026-10-31T10:00:00Z", text_body: "ביקשה שנחזור אחרי החג", creator: { name: "Ronit" } });
    await copyFromMonday(deps(), "schedule");
    const [shira] = await withPhone("972501112233");
    board(CRM).rows = board(CRM).rows.filter((row) => row.id !== "103");
    addRow("104", "שירה כהן", "0501112233", "2026-11-02T09:00:00Z");
    clock = new Date("2026-11-02T10:00:00Z");

    await copyFromMonday(deps(), "schedule");

    expect(await withPhone("972501112233")).toEqual([{ ...shira, monday_item_id: "104", earlier_monday_item_ids: ["103"] }]);
    expect(await historyOf(shira.id)).toEqual(["ביקשה שנחזור אחרי החג"]);
  });

  it("follows her lead into the trip when the close flow moves her row, and never makes a lead of the old row", async () => {
    await copyFromMonday(deps(), "schedule");
    const [yael] = await withPhone("972542212219");
    expect(await followClosedRow(db, "101", "9001", FLIGHT)).toBe(yael.id);
    const closed = { ...yael, monday_item_id: "9001", monday_board_id: FLIGHT, earlier_monday_item_ids: ["101"], status: "registered" };
    expect(await withPhone("972542212219")).toEqual([closed]);

    // Deleting the old row failed: the copies still read it, and it is no lead.
    const row = board(CRM).rows.find((candidate) => candidate.id === "101")!;
    row.updated = "2026-11-02T08:05:00Z";
    clock = new Date("2026-11-02T08:10:00Z");
    await copyRecentLeads(deps());
    clock = new Date("2026-11-02T10:00:00Z");
    await copyFromMonday(deps(), "schedule");
    expect(await withPhone("972542212219")).toEqual([closed]);

    // Once it's gone, she stays registered in her trip, with the old row's notes.
    board(CRM).rows = board(CRM).rows.filter((candidate) => candidate.id !== "101");
    clock = new Date("2026-11-03T08:00:00Z");
    await copyFromMonday(deps(), "schedule");
    expect(await withPhone("972542212219")).toEqual([closed]);
    expect(await historyOf(yael.id)).toEqual(["שלחתי לה את המסלול", "אין מענה, לחזור מחר"]);
  });

  it("keeps her lead, registered, when her trip's board is archived on Monday: no board, her notes, and the trip hidden", async () => {
    await copyFromMonday(deps(), "schedule");
    const [yael] = await withPhone("972542212219");
    await followClosedRow(db, "101", "9001", FLIGHT);
    board(CRM).rows = board(CRM).rows.filter((row) => row.id !== "101");
    monday.boards = monday.boards.filter((candidate) => candidate.id !== FLIGHT);
    clock = new Date("2026-11-02T10:00:00Z");

    expect((await copyFromMonday(deps(), "schedule")).status).toBe("completed");

    expect(await withPhone("972542212219")).toEqual([
      { ...yael, monday_item_id: "9001", monday_board_id: null, earlier_monday_item_ids: ["101"], status: "registered" },
    ]);
    expect((await getLead(db, yael.id)).status).toBe("registered");
    expect(await historyOf(yael.id)).toEqual(["שלחתי לה את המסלול", "אין מענה, לחזור מחר"]);
    expect((await db.query("SELECT removed_at IS NOT NULL AS hidden FROM groups WHERE monday_key = $1", [`board:${FLIGHT}`])).rows).toEqual([{ hidden: true }]);
  });

  it("still says the leads board on her old row's notes once her lead follows her trip's row", async () => {
    await copyFromMonday(deps(), "schedule");
    const [yael] = await withPhone("972542212219");

    await followClosedRow(db, "101", "9001", FLIGHT);

    expect((await getLead(db, yael.id)).history.map((event) => [event.text, event.mondayBoard])).toEqual([
      ["שלחתי לה את המסלול", "רונית  - CRM"],
      ["אין מענה, לחזור מחר", "רונית  - CRM"],
    ]);
  });

  it("brings her lead back, registered in her trip, when a full copy hid it between Monday's delete and the close flow's CRM write", async () => {
    await copyFromMonday(deps(), "schedule");
    const [yael] = await withPhone("972542212219");
    // Monday's move made her trip row and deleted her row; a full copy runs before the CRM write, and nobody worked on her.
    board(CRM).rows = board(CRM).rows.filter((row) => row.id !== "101");
    clock = new Date("2026-11-02T10:00:00Z");
    await copyFromMonday(deps(), "schedule");
    expect(await withPhone("972542212219")).toEqual([{ ...yael, monday_board_id: null, removed: true }]);

    expect(await followClosedRow(db, "101", "9001", FLIGHT)).toBe(yael.id);

    expect(await withPhone("972542212219")).toEqual([
      { ...yael, monday_item_id: "9001", monday_board_id: FLIGHT, earlier_monday_item_ids: ["101"], status: "registered", removed: false },
    ]);
  });

  it("moves no lead when no lead follows the closed row", async () => {
    await copyFromMonday(deps(), "schedule");
    expect(await followClosedRow(db, "555", "9001", FLIGHT)).toBeNull();
    expect((await db.query("SELECT count(*)::int AS n FROM leads WHERE monday_item_id = '9001'")).rows[0]).toEqual({ n: 0 });
  });
});

describe("a lead with no row on the board", () => {
  it("is never hidden or changed by any copy", async () => {
    await copyFromMonday(deps(), "schedule");
    const instagramOnly = await intake({ source: "instagram", instagram: { id: "ig-100", username: "test.user1" }, message: "היי" });
    const withNumber = await intake({ source: "landing-page", name: "דנה טסט", phone: "0500000101" });
    const snapshot = async () =>
      (await db.query("SELECT * FROM leads WHERE id = ANY($1::uuid[]) ORDER BY id", [[instagramOnly, withNumber]])).rows;
    const before = await snapshot();

    // Rows come and go, the copies run, and then the whole leads board is gone from the account.
    board(CRM).rows = board(CRM).rows.filter((row) => row.id !== "103");
    clock = new Date("2026-11-02T08:10:00Z");
    await copyRecentLeads(deps());
    clock = new Date("2026-11-02T10:00:00Z");
    await copyFromMonday(deps(), "schedule");
    monday.boards = monday.boards.filter((candidate) => candidate.id !== CRM);
    clock = new Date("2026-11-03T08:00:00Z");
    await copyFromMonday(deps(), "schedule");

    expect(await snapshot()).toEqual(before);
    expect(before.map((lead) => [lead.removed_at, lead.monday_item_id, lead.monday_board_id])).toEqual([
      [null, null, null],
      [null, null, null],
    ]);
  });
});

describe("the copy's totals", () => {
  it("count the rows on the lead boards without a phone, whatever other leads the CRM has", async () => {
    await copyFromMonday(deps(), "schedule");
    expect((await copyTotals(db)).withoutPhone).toBe(1);

    await intake({ source: "landing-page", name: "דנה טסט", phone: "0500000101" });
    await intake({ source: "instagram", instagram: { id: "ig-100", username: "test.user1" }, message: "היי" });
    expect((await copyTotals(db)).withoutPhone).toBe(1);

    board(CRM).rows = board(CRM).rows.filter((row) => row.id !== "103");
    clock = new Date("2026-11-02T10:00:00Z");
    await copyFromMonday(deps(), "schedule");
    expect((await copyTotals(db)).withoutPhone).toBe(1);
  });
});
