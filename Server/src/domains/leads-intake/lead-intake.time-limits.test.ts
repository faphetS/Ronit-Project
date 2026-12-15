import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../../db/startup.js", () => ({ crmDatabase: vi.fn(async () => null) }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn(async () => undefined) }));

import { getDb } from "../../config/db.js";
import type { Db, Queryable } from "../../config/pg.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { addCallSummary, markCallSummaryMissing, receiveLead, recordCall } from "./lead-intake.service.js";

/**
 * Every intake transaction waits at most 5 s for a lock and 15 s for a statement (review 1 M7, review 2 minor 12), so a
 * busy or hanging CRM database can't hold the pool's connections. A timeout is a failure like any other: the retry list.
 */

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

/** A Db that writes down, for each transaction, the time limits in force when its first query runs. */
function watched(): { db: Db; limits: string[] } {
  const limits: string[] = [];
  const watchedDb: Db = {
    query: (text, values) => db.query(text, values),
    exec: (sql) => db.exec(sql),
    transaction: (fn) =>
      db.transaction(async (tx) => {
        let first = true;
        const seen: Queryable = {
          async query<R>(text: string, values?: unknown[]) {
            if (first) {
              first = false;
              const { rows } = await tx.query<{ lock: string; statement: string }>(
                "SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement",
              );
              limits.push(`lock ${rows[0].lock}, statement ${rows[0].statement}`);
            }
            return tx.query<R>(text, values);
          },
          exec: (sql: string) => tx.exec(sql),
        };
        return fn(seen);
      }),
  };
  return { db: watchedDb, limits };
}

const call = (callId: string) => ({
  callId,
  phone: "0500000101",
  at: new Date("2026-12-14T08:00:00Z"),
  inbound: true,
  answered: true,
  durationSec: 30,
  agentName: null,
});

describe("the intake's time limits", () => {
  it("gives every intake transaction 5 s for a lock and 15 s for a statement, and only that transaction", async () => {
    const { db: limited, limits } = watched();
    expect(await receiveLead({ source: "landing-page", name: "דנה טסט", phone: "0500000101" }, { db: limited })).toMatchObject({
      queued: false,
    });
    expect(await recordCall(call("call-1"), { db: limited })).toMatchObject({ queued: false, leadId: expect.any(String) });
    expect(await recordCall(call("call-2"), { db: limited })).toMatchObject({ queued: false, leadId: expect.any(String) });
    await addCallSummary("call-1", "סיכום", { db: limited });
    await markCallSummaryMissing("call-2", { db: limited });
    expect(limits).toEqual(Array(5).fill("lock 5s, statement 15s"));
    // SET LOCAL: the connection goes back to the pool without them.
    const { rows } = await db.query<{ lock: string; statement: string }>(
      "SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement",
    );
    expect(rows[0]).toEqual({ lock: "0", statement: "0" });
    const notes = await db.query<{ text: string }>("SELECT text FROM lead_notes ORDER BY text");
    expect(notes.rows.map((note) => note.text)).toEqual(["שיחה נכנסת · 0:30\n\n(ללא סיכום)", "שיחה נכנסת · 0:30\n\nסיכום"]);
  });

  it("puts an arrival or a call whose lock ran out of time on the retry list", async () => {
    const lockTimeout = Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });
    const busy: Db = { ...db, transaction: () => Promise.reject(lockTimeout) };
    expect(await receiveLead({ source: "landing-page", phone: "0500000101" }, { db: busy })).toEqual({ queued: true });
    expect(await recordCall(call("call-1"), { db: busy })).toEqual({ queued: true });
    const rows = getDb().prepare("SELECT kind, last_error FROM lead_intake_retry ORDER BY id").all();
    expect(rows).toEqual([
      { kind: "receive", last_error: "canceling statement due to lock timeout" },
      { kind: "call", last_error: "canceling statement due to lock timeout" },
    ]);
  });
});
