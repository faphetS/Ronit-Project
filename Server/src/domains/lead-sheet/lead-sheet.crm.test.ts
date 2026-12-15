import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// This file is about the CRM writes beside Monday: the real ones, not test-setup.ts's stand-ins.
vi.unmock("../leads-intake/lead-intake.beside.js");

const { state } = vi.hoisted(() => ({
  state: {
    jobs: [] as Array<() => Promise<void>>,
    marks: new Set<string>(),
    db: null as unknown,
    sheets: new Map<string, string>(),
    onMonday: new Map<string, string>(),
    crmLeads: 0,
  },
}));

vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return {
    env: {
      ...actual.env,
      LEAD_SHEET_ENABLED: true,
      LEAD_SHEET_CSV_URL: ["https://sheets.test/form-1.csv", "https://sheets.test/form-2.csv"],
      LEAD_SHEET_SERVICE: "uman",
      MONDAY_SOURCE_LABEL_ORGANIC: "אורגני",
      MONDAY_SOURCE_LABEL_PAID: "ממומן",
    },
  };
});
vi.mock("../../lib/cron-job.js", () => ({
  scheduleExclusive: (_expression: string, _label: string, job: () => Promise<void>) => {
    state.jobs.push(job);
  },
}));
// main's memory of handled rows, kept in a set.
vi.mock("../../lib/dedup.js", () => ({
  isMessageProcessed: (source: string, id: string) => state.marks.has(`${source}:${id}`),
  markMessageProcessed: (source: string, id: string) => void state.marks.add(`${source}:${id}`),
  unmarkMessageProcessed: (source: string, id: string) => void state.marks.delete(`${source}:${id}`),
}));
vi.mock("../../db/startup.js", () => ({ crmDatabase: async () => state.db }));
// main's Monday fakes: the board finds a phone it holds; a new row gets an id; an update is accepted.
vi.mock("../monday/monday.service.js", () => ({
  findLeadByPhone: vi.fn(),
  createLeadRow: vi.fn(async (row: { phone: string }) => ({ itemId: `item-${row.phone}` })),
}));
vi.mock("../monday/monday.client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../monday/monday.client.js")>()),
  gql: vi.fn(async () => ({ create_update: { id: "update-1" } })),
}));
vi.mock("../leads-intake/lead-intake.service.js", () => ({ receiveLead: vi.fn() }));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { israelDay } from "../../lib/israel-time.js";
import { crmWritesSettled } from "../leads-intake/lead-intake.beside.js";
import { receiveLead } from "../leads-intake/lead-intake.service.js";
import type { ReceiveLeadInput, ReceiveLeadResult } from "../leads-intake/lead-intake.types.js";
import { MondayRateLimitError, gql } from "../monday/monday.client.js";
import { createLeadRow, findLeadByPhone } from "../monday/monday.service.js";
import { copySheetsToCrm, leadNoteText } from "./lead-sheet.crm.js";
import { startLeadSheetSync } from "./lead-sheet.cron.js";
import { sheetLeads } from "./lead-sheet.parse.js";

const HEADER = ["id", "created_time", "ad_id", "ad_name", "adset_id", "adset_name", "campaign_id", "campaign_name", "form_id", "form_name", "is_organic", "platform", "האם_התאריכים_מתאימים_לך?", "full_name", "phone_number", "email", "inbox_url", "lead_status"];
const csv = (rows: string[][]) => [HEADER, ...rows].map((row) => row.join(",")).join("\r\n");
const row = (id: string, created: string, platform: string, name: string, phone: string) =>
  [id, created, "ad", "Ad", "set", "Set", "camp", "Campaign", "form", "שאלון חנוכה -0.1-copy", "false", platform, "כן", name, phone, "test@example.com", "", "CREATED"];

const SHEET_1 = "https://sheets.test/form-1.csv";
const SHEET_2 = "https://sheets.test/form-2.csv";
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const fetchCsv = async (url: string) => state.sheets.get(url) ?? "";

let db: TestDb;
let job: () => Promise<void>;

/** The CRM's intake: the lead it writes lands in the test database, as the real one's would. */
async function crmWrite(input: ReceiveLeadInput): Promise<ReceiveLeadResult> {
  state.crmLeads += 1;
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO leads (name, phone, status, source) VALUES ('ליד מטופס', $1, 'new', 'facebook') RETURNING id",
    [`972${input.phone!.slice(1)}`],
  );
  return { queued: false, leadId: rows[0].id, created: true };
}

beforeAll(async () => {
  db = await createTestDb();
  state.db = db;
  startLeadSheetSync();
  job = state.jobs[0];
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  vi.clearAllMocks();
  vi.mocked(findLeadByPhone)
    .mockReset()
    .mockImplementation(async (phone: string) => (state.onMonday.has(phone) ? ({ itemId: state.onMonday.get(phone), name: "x" } as never) : null));
  vi.mocked(receiveLead).mockReset().mockImplementation(crmWrite);
  state.marks.clear();
  state.onMonday.clear();
  state.sheets.clear();
  state.crmLeads = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(state.sheets.get(url) ?? "", { status: state.sheets.has(url) ? 200 : 404 })));
  await db.query("INSERT INTO monday_boards (id, name, kind) VALUES ('live', 'רונית  - CRM', 'crm'), ('old', 'רונית -CRM ישן', 'crm-archive')");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("form leads from the sheets also go into the CRM", () => {
  const rows1 = () => [
    row("new", minutesAgo(60), "fb", "נועה טסט", "+972500000101"),
    row("returning", minutesAgo(60), "fb", "רחל טסט", "+972500000104"),
    row("fresh", minutesAgo(5), "ig", "רות טסט", "+972500000102"),
    row("done", minutesAgo(60), "fb", "שרה טסט", "+972500000105"),
    row("no-phone", minutesAgo(60), "fb", "אין טלפון", ""),
  ];
  const rows2 = () => [row("on-monday", minutesAgo(60), "ig", "דנה טסט", "+972500000103")];

  it("the CRM gets every row new to the sync at once, once; Monday gets exactly what it got before", async () => {
    const sheet1 = rows1();
    const sheet2 = rows2();
    state.sheets.set(SHEET_1, csv(sheet1));
    state.sheets.set(SHEET_2, csv(sheet2));
    state.marks.add("lead_sheet:done");
    state.onMonday.set("0500000103", "m-103");
    // A lead only the CRM has (the intake or Add lead wrote it), and an old-board lead the intake brought back:
    // neither is a row on Monday's live board.
    await db.query("INSERT INTO leads (name, phone, status, source) VALUES ('נועה טסט', '972500000101', 'new', 'manual')");
    await db.query(
      `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, status, source, archived, created_at, updated_at)
       VALUES ('91', 'old', 'g', 'רחל טסט', '972500000104', 'new', 'facebook', false, '2026-06-15T16:33:00Z', '2026-06-15T16:33:00Z')`,
    );

    await job();
    await crmWritesSettled();

    const sheet = sheetLeads(csv([...sheet1, ...sheet2]));
    const input = (id: string) => {
      const lead = sheet.find((l) => l.leadId === id)!;
      return {
        source: lead.platform === "ig" ? "instagram" : "facebook",
        name: lead.fullName,
        phone: lead.phone,
        email: "test@example.com",
        service: "uman",
        arrivedAt: lead.createdAt,
        inquiry: true,
        note: leadNoteText(lead),
        quiet: true,
      };
    };
    expect(vi.mocked(receiveLead).mock.calls.map(([lead]) => lead)).toEqual([input("new"), input("returning"), input("fresh"), input("on-monday")]);

    // Monday, as before: the two settled leads it doesn't have, the returning one with her old card; the fresh one waits.
    const created = (id: string) => {
      const lead = sheet.find((l) => l.leadId === id)!;
      return {
        name: lead.fullName,
        phone: lead.phone,
        service: "uman",
        source: "lead-sheet",
        email: "test@example.com",
        inquiryDate: israelDay(lead.createdAt),
        sourceLabel: "ממומן",
      };
    };
    expect(vi.mocked(createLeadRow).mock.calls.map(([lead]) => lead)).toEqual([created("new"), created("returning")]);
    expect(vi.mocked(findLeadByPhone).mock.calls.map(([phone]) => phone)).toEqual(["0500000101", "0500000104", "0500000103"]);
    const notes = vi.mocked(gql).mock.calls.map(([, variables]) => (variables as { body: string }).body);
    expect(notes).toHaveLength(2);
    expect(notes[1]).toContain('פנייה חוזרת: יש כרטיס ישן בלוח "רונית -CRM ישן" מ-15.06.2026.');
    expect([...state.marks].filter((mark) => mark.startsWith("lead_sheet:")).sort()).toEqual(
      ["lead_sheet:done", "lead_sheet:new", "lead_sheet:no-phone", "lead_sheet:on-monday", "lead_sheet:returning"],
    );

    // The next run writes nothing twice; the fresh one reaches Monday once it settles, and not the CRM again.
    await job();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 20 * 60_000);
    try {
      await job();
    } finally {
      vi.useRealTimers();
    }
    await crmWritesSettled();
    expect(receiveLead).toHaveBeenCalledTimes(4);
    expect(vi.mocked(createLeadRow).mock.calls.map(([lead]) => lead.phone)).toEqual(["0500000101", "0500000104", "0500000102"]);
  });

  it("a Monday that refuses every call doesn't stop the CRM writes", async () => {
    state.sheets.set(SHEET_1, csv(rows1()));
    state.sheets.set(SHEET_2, csv(rows2()));
    vi.mocked(findLeadByPhone).mockRejectedValue(new Error("Monday HTTP 401"));

    await expect(job()).rejects.toThrow("Monday HTTP 401");
    await crmWritesSettled();

    expect(vi.mocked(receiveLead).mock.calls.map(([lead]) => lead.phone)).toEqual(["0500000101", "0500000104", "0500000102", "0500000105", "0500000103"]);
    expect(createLeadRow).not.toHaveBeenCalled();
  });

  it("a Monday rate limit on the first sheet doesn't keep the second sheet's leads from the CRM", async () => {
    state.sheets.set(SHEET_1, csv([row("first", minutesAgo(60), "fb", "א טסט", "+972500000106")]));
    state.sheets.set(SHEET_2, csv(rows2()));
    vi.mocked(findLeadByPhone).mockRejectedValue(new MondayRateLimitError("daily", 3600, "DAILY_LIMIT_EXCEEDED"));

    await expect(job()).rejects.toBeInstanceOf(MondayRateLimitError);
    await crmWritesSettled();

    expect(vi.mocked(receiveLead).mock.calls.map(([lead]) => lead.phone)).toEqual(["0500000106", "0500000103"]);
    expect(vi.mocked(findLeadByPhone)).toHaveBeenCalledTimes(1);
  });

  it("a row the CRM write fails on is tried again on the next run", async () => {
    state.sheets.set(SHEET_1, csv([row("fresh", minutesAgo(5), "fb", "רות טסט", "+972500000102")]));
    state.sheets.set(SHEET_2, csv([]));
    vi.mocked(receiveLead).mockRejectedValueOnce(new Error("CRM bug"));

    await job();
    await crmWritesSettled();
    await job();
    await crmWritesSettled();

    expect(receiveLead).toHaveBeenCalledTimes(2);
    expect(state.crmLeads).toBe(1);
  });

  it("a row is marked for the CRM only once its write is done, and a second run meanwhile doesn't write it again", async () => {
    state.sheets.set(SHEET_1, csv([row("fresh", minutesAgo(5), "fb", "רות טסט", "+972500000102")]));
    state.sheets.set(SHEET_2, csv([]));
    let finish!: () => void;
    vi.mocked(receiveLead).mockImplementationOnce(async (input) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return crmWrite(input);
    });

    try {
      await job();
      await vi.waitFor(() => expect(receiveLead).toHaveBeenCalledTimes(1));
      // Still writing: a restart now would leave the row unmarked, so it is written after the restart.
      expect(state.marks.has("crm_lead_sheet:fresh")).toBe(false);
      await job();
    } finally {
      finish();
      await crmWritesSettled();
    }

    expect(state.marks.has("crm_lead_sheet:fresh")).toBe(true);
    expect(receiveLead).toHaveBeenCalledTimes(1);
    expect(state.crmLeads).toBe(1);
  });
});

describe("nothing old is replayed into the CRM", () => {
  const daysAgo = (days: number) => minutesAgo(days * 24 * 60);

  it("at go-live, every row main's own memory handled counts as done for the CRM", async () => {
    state.sheets.set(SHEET_1, csv([row("handled-1", minutesAgo(60), "fb", "א טסט", "+972500000101"), row("handled-2", daysAgo(1), "ig", "ב טסט", "+972500000102")]));
    state.sheets.set(SHEET_2, csv([row("handled-3", minutesAgo(30), "fb", "ג טסט", "+972500000103")]));
    for (const id of ["handled-1", "handled-2", "handled-3"]) state.marks.add(`lead_sheet:${id}`);

    await job();
    await crmWritesSettled();

    expect(receiveLead).not.toHaveBeenCalled();
  });

  it("the first read of a sheet marks its rows older than 3 days as done without writing them; newer ones go in", async () => {
    state.sheets.set(SHEET_1, csv([row("old", daysAgo(4), "fb", "א טסט", "+972500000101"), row("recent", daysAgo(2), "fb", "ב טסט", "+972500000102")]));
    state.sheets.set(SHEET_2, csv([row("old-2", daysAgo(30), "ig", "ג טסט", "+972500000103")]));

    await job();
    await crmWritesSettled();

    expect(vi.mocked(receiveLead).mock.calls.map(([lead]) => lead.phone)).toEqual(["0500000102"]);
    expect(state.marks.has("crm_lead_sheet:old")).toBe(true);
    expect(state.marks.has("crm_lead_sheet:old-2")).toBe(true);

    // Main's own pass is unchanged: it still looks at the old rows for Monday.
    expect(vi.mocked(createLeadRow).mock.calls.map(([lead]) => lead.phone).sort()).toEqual(["0500000101", "0500000102", "0500000103"]);
    // Later runs never write them either.
    await job();
    await crmWritesSettled();
    expect(receiveLead).toHaveBeenCalledTimes(1);
  });

  it("a sheet added later: its old rows are marked on its first read, while an old row new to a sheet read before goes in", async () => {
    const added = "https://sheets.test/form-3.csv";
    state.sheets.set(SHEET_1, csv([row("recent", minutesAgo(60), "fb", "א טסט", "+972500000101")]));
    await copySheetsToCrm([SHEET_1], fetchCsv, "uman");
    await crmWritesSettled();
    expect(receiveLead).toHaveBeenCalledTimes(1);

    state.sheets.set(SHEET_1, csv([row("recent", minutesAgo(60), "fb", "א טסט", "+972500000101"), row("late", daysAgo(5), "fb", "ב טסט", "+972500000102")]));
    state.sheets.set(added, csv([row("added-old", daysAgo(10), "fb", "ג טסט", "+972500000103"), row("added-new", minutesAgo(5), "ig", "ד טסט", "+972500000104")]));
    await copySheetsToCrm([SHEET_1, added], fetchCsv, "uman");
    await crmWritesSettled();

    expect(vi.mocked(receiveLead).mock.calls.map(([lead]) => lead.phone)).toEqual(["0500000101", "0500000102", "0500000104"]);
    expect(state.marks.has("crm_lead_sheet:added-old")).toBe(true);
  });
});
