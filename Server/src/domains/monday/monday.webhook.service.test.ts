import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";

const mockGql = vi.hoisted(() => vi.fn());
vi.mock("./monday.client.js", () => ({ gql: mockGql }));

const mockGetSetting = vi.hoisted(() => vi.fn());
const mockSetSetting = vi.hoisted(() => vi.fn());
vi.mock("../../config/db.js", () => ({
  getSetting: mockGetSetting,
  setSetting: mockSetSetting,
  deleteIgMessageMirror: vi.fn(),
}));
vi.mock("../../lib/dedup.js", () => ({ deleteKnownSenderByItemId: vi.fn() }));
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

/** The CRM database the close flow finds: the test's PGlite, or none. */
const crm = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../../db/startup.js", () => ({ crmDatabase: vi.fn(async () => crm.db) }));

import {
  CRM_FOLLOW_RETRY,
  getCurrentUmanBoardState,
  invalidateUmanStateCache,
  findLeadOnActiveServiceBoards,
  moveClosedItem,
} from "./monday.webhook.service.js";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { getLead } from "../dashboard/leads.service.js";

function boardResponse(dates: string[] = []) {
  return {
    boards: [
      {
        groups: [{ id: "group-1", title: "Uman Group" }],
        items_page: {
          items: dates.map((d) => ({ column_values: [{ text: d }] })),
        },
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSetting.mockReturnValue(null);
  mockGql.mockResolvedValue(boardResponse());
  invalidateUmanStateCache();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("getCurrentUmanBoardState — TTL cache", () => {
  it("a second call within the TTL window returns the cached value without another gql call", async () => {
    const first = await getCurrentUmanBoardState();
    const second = await getCurrentUmanBoardState();

    expect(mockGql).toHaveBeenCalledOnce();
    expect(second).toEqual(first);
  });

  it("refetches after invalidateUmanStateCache()", async () => {
    await getCurrentUmanBoardState();
    invalidateUmanStateCache();
    await getCurrentUmanBoardState();

    expect(mockGql).toHaveBeenCalledTimes(2);
  });

  it("bypassCache: true always fetches, even inside the TTL window", async () => {
    await getCurrentUmanBoardState();
    await getCurrentUmanBoardState({ bypassCache: true });

    expect(mockGql).toHaveBeenCalledTimes(2);
  });

  it("refetches once the TTL window has elapsed", async () => {
    vi.useFakeTimers();
    await getCurrentUmanBoardState();

    vi.advanceTimersByTime(env.MONDAY_UMAN_STATE_TTL_MS + 1);
    await getCurrentUmanBoardState();

    expect(mockGql).toHaveBeenCalledTimes(2);
  });
});

describe("findLeadOnActiveServiceBoards (F11 — shared dedup policy)", () => {
  it("returns null immediately (no gql at all) when there are no phones and no name", async () => {
    const result = await findLeadOnActiveServiceBoards("uman", [], null);
    expect(result).toBeNull();
    expect(mockGql).not.toHaveBeenCalled();
  });

  it("finds a matching lead on the active Uman board and returns its boardId", async () => {
    mockGql
      .mockResolvedValueOnce(boardResponse()) // getCurrentUmanBoardState (no flight dates → active)
      .mockResolvedValueOnce({
        boards: [
          {
            items_page: {
              items: [
                {
                  id: "item-1",
                  name: "Some Lead",
                  column_values: [{ text: "0501234567", type: "phone" }],
                },
              ],
            },
          },
        ],
      });

    const result = await findLeadOnActiveServiceBoards("uman", ["0501234567"], null);

    expect(result).toEqual({ itemId: "item-1", boardId: env.MONDAY_BOARD_UMAN_ID });
  });

  it("returns null when no board has a match", async () => {
    mockGql
      .mockResolvedValueOnce(boardResponse())
      .mockResolvedValueOnce({ boards: [{ items_page: { items: [] } }] });

    const result = await findLeadOnActiveServiceBoards("uman", ["0501234567"], null);

    expect(result).toBeNull();
  });
});

describe("moveClosedItem: her CRM lead follows the row into the trip (spec 2026-12-15)", () => {
  let db: TestDb;
  /** What Monday was asked to do, in order; at the delete, the row her lead followed then. */
  let steps: string[];
  /** The tries the server makes, before the tests here shorten the wait between them. */
  const retry = { ...CRM_FOLLOW_RETRY };

  beforeAll(async () => {
    db = await createTestDb();
  }, TEST_DB_TIMEOUT_MS);
  afterAll(async () => {
    crm.db = null;
    Object.assign(CRM_FOLLOW_RETRY, retry);
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
    crm.db = db;
    steps = [];
    CRM_FOLLOW_RETRY.waitMs = 5;
    // A closed Uman row on the leads board, an active Uman board, and the two writes: the new row, then the delete.
    mockGql.mockImplementation(async (query: string, variables: Record<string, unknown> = {}) => {
      if (query.includes("create_item")) {
        steps.push("create_item");
        return { create_item: { id: "9001" } };
      }
      if (query.includes("delete_item")) {
        const { rows } = await db.query<{ monday_item_id: string }>("SELECT monday_item_id FROM leads WHERE name = 'דנה טסט'");
        steps.push(`delete_item ${String(variables.itemId)}, her lead on ${rows[0]?.monday_item_id}`);
        return { delete_item: { id: String(variables.itemId) } };
      }
      if (query.includes("items_page")) return boardResponse();
      if (query.includes("columns { id title }")) return { boards: [{ columns: [{ id: "phone", title: "מספר טלפון" }] }] };
      if (query.includes("items(ids:")) {
        return {
          items: [
            {
              id: "7001",
              name: "דנה טסט",
              column_values: [
                { id: "dropdown_mm2p1nvf", value: JSON.stringify({ ids: [1] }) },
                { id: "phone", value: JSON.stringify({ phone: "0500000101" }) },
              ],
            },
          ],
        };
      }
      throw new Error(`unexpected query: ${query}`);
    });
  });

  /** Her lead on row 7001 of the leads board, with a note written in the CRM and a note copied from the row. */
  async function seedLead(): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, status, source, created_at, updated_at)
       VALUES ('7001', $1, 'לידים חדשים', 'דנה טסט', '972500000101', 'talking', 'landing-page', '2026-12-01T08:00:00Z', '2026-12-01T08:00:00Z')
       RETURNING id`,
      [env.MONDAY_BOARD_CRM_ID],
    );
    await db.query("INSERT INTO lead_notes (lead_id, at, text, category) VALUES ($1, '2026-12-03T08:00:00Z', 'נרשמה לטיסה', 'note')", [rows[0].id]);
    await db.query(
      "INSERT INTO monday_notes (id, monday_item_id, board_id, at, author, body) VALUES ('n1', '7001', $1, '2026-12-02T08:00:00Z', 'Ronit', 'שלחתי לה את המסלול')",
      [env.MONDAY_BOARD_CRM_ID],
    );
    return rows[0].id;
  }

  /** Her lead's row, board, earlier rows, status and whether it's hidden. */
  const leadRow = async (id: string) =>
    (await db.query("SELECT monday_item_id, monday_board_id, earlier_monday_item_ids, status, removed_at FROM leads WHERE id = $1", [id])).rows;
  const followed = { monday_item_id: "9001", monday_board_id: env.MONDAY_BOARD_UMAN_ID, earlier_monday_item_ids: ["7001"], status: "registered", removed_at: null };

  it("keeps her lead in the CRM, registered, on the trip's new row, with her notes, and moves the row as before", async () => {
    const id = await seedLead();

    const result = await moveClosedItem(7001);

    expect(result).toEqual({ moved: true, sourceItemId: 7001, targetItemId: "9001", targetBoardId: env.MONDAY_BOARD_UMAN_ID });
    // Monday's move comes first: at the delete her lead still follows the old row. Then it follows the new one.
    expect(steps).toEqual(["create_item", "delete_item 7001, her lead on 7001"]);
    await vi.waitFor(async () => expect(await leadRow(id)).toEqual([followed]));
    const lead = await getLead(db, id);
    expect(lead.status).toBe("registered");
    expect(lead.history.map((event) => [event.source, event.text])).toEqual([
      ["crm", "נרשמה לטיסה"],
      ["monday", "שלחתי לה את המסלול"],
    ]);
  });

  it("deletes the old row and answers without waiting for the CRM write", async () => {
    const id = await seedLead();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // The CRM write waits (a copy holds its lock, or the database is slow).
    const slow: Db = { ...db, transaction: async (fn) => held.then(() => db.transaction(fn)) };
    crm.db = slow;

    expect(await moveClosedItem(7001)).toMatchObject({ moved: true, targetItemId: "9001" });

    expect(steps).toEqual(["create_item", "delete_item 7001, her lead on 7001"]);
    expect(await leadRow(id)).toEqual([expect.objectContaining({ monday_item_id: "7001", status: "talking" })]);
    release();
    await vi.waitFor(async () => expect(await leadRow(id)).toEqual([followed]));
  });

  it("tries the CRM move up to 6 times, 10 s apart", () => {
    expect(retry).toEqual({ attempts: 6, waitMs: 10_000 });
  });

  it("tries the CRM move again when a copy holds the lock past its 5 s, and Monday never waits for it", async () => {
    const id = await seedLead();
    CRM_FOLLOW_RETRY.waitMs = 300;
    const order: string[] = [];
    let tries = 0;
    const busy: Db = {
      ...db,
      transaction: async (fn) => {
        tries += 1;
        if (tries === 1) throw Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });
        order.push("CRM move tried again");
        return db.transaction(fn);
      },
    };
    crm.db = busy;

    expect(await moveClosedItem(7001)).toMatchObject({ moved: true, targetItemId: "9001" });
    order.push("Monday's move answered");

    expect(steps).toEqual(["create_item", "delete_item 7001, her lead on 7001"]);
    expect(await leadRow(id)).toEqual([expect.objectContaining({ monday_item_id: "7001", status: "talking" })]);
    await vi.waitFor(async () => expect(await leadRow(id)).toEqual([followed]), { timeout: 5_000 });
    expect(order).toEqual(["Monday's move answered", "CRM move tried again"]);
    expect(tries).toBe(2);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ sourceItemId: 7001, targetItemId: "9001", attempt: 1 }), expect.stringContaining("CRM"));
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("moves the row when the CRM fails, tries 6 times, then logs an error with the row ids and no phone", async () => {
    await seedLead();
    let tries = 0;
    const refused = async (): Promise<never> => {
      tries += 1;
      throw new Error("connection refused");
    };
    const failing: Db = { query: refused, exec: refused, transaction: refused };
    crm.db = failing;

    expect(await moveClosedItem(7001)).toMatchObject({ moved: true, targetItemId: "9001" });

    expect(steps).toEqual(["create_item", "delete_item 7001, her lead on 7001"]);
    await vi.waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ sourceItemId: 7001, targetItemId: "9001", attempts: 6 }),
        expect.stringContaining("CRM"),
      ),
    );
    expect(tries).toBe(6);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toMatch(/500000101/);
  });

  it("never writes the CRM when Monday's delete fails", async () => {
    const id = await seedLead();
    const answer = mockGql.getMockImplementation()!;
    mockGql.mockImplementation(async (query: string, variables?: Record<string, unknown>) => {
      if (query.includes("delete_item")) throw new Error("Monday is down");
      return answer(query, variables);
    });

    await expect(moveClosedItem(7001)).rejects.toThrow("Monday is down");

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await leadRow(id)).toEqual([expect.objectContaining({ monday_item_id: "7001", monday_board_id: env.MONDAY_BOARD_CRM_ID, status: "talking" })]);
  });

  it("moves the row when the CRM is off", async () => {
    crm.db = null;
    expect(await moveClosedItem(7001)).toMatchObject({ moved: true, targetItemId: "9001" });
    expect(steps[0]).toBe("create_item");
    expect(steps[1]).toMatch(/^delete_item 7001/);
  });
});
