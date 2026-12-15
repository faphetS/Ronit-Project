import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../../db/startup.js", () => ({ crmDatabase: vi.fn() }));
vi.mock("../../lib/cron-job.js", () => ({ scheduleExclusive: vi.fn() }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn(async () => undefined) }));

import { getDb } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import { crmDatabase } from "../../db/startup.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { scheduleExclusive } from "../../lib/cron-job.js";
import { drainIntakeRetries, queueIntake, retryWaitMinutes, startLeadIntakeRetryCron } from "./lead-intake.retry.js";
import type { CallInput } from "./lead-intake.types.js";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  getDb().exec("DELETE FROM lead_intake_retry; DELETE FROM known_senders; DELETE FROM pending_clarifications;");
  vi.mocked(crmDatabase).mockResolvedValue(db);
});

const call: CallInput = {
  callId: "call-1",
  phone: "972500000101",
  at: new Date("2026-12-14T08:00:00Z"),
  inbound: true,
  answered: true,
  durationSec: 30,
  agentName: null,
};
const soon = () => new Date(Date.now() + 1000);
const sqliteDate = (text: string) => new Date(`${text.replace(" ", "T")}Z`);

describe("drainIntakeRetries", () => {
  it("replays a saved arrival at her arrival time, and leaves the server's Instagram memory as it was", async () => {
    getDb().prepare("INSERT INTO pending_clarifications (platform, sender_id, monday_item_id) VALUES ('instagram', 'ig-100', '')").run();
    const memoryBefore = {
      senders: getDb().prepare("SELECT * FROM known_senders").all(),
      clarifications: getDb().prepare("SELECT * FROM pending_clarifications").all(),
    };
    queueIntake(
      "receive",
      { source: "instagram", instagram: { id: "ig-100", username: "test.user1" }, message: "היי", inquiry: true, arrivedAt: new Date("2026-12-14T08:00:00Z") },
      "connection refused",
    );
    expect(await drainIntakeRetries(soon())).toEqual({ replayed: 1, failed: 0, gaveUp: 0 });
    const { rows } = await db.query<{ id: string; name: string; created_at: Date }>("SELECT id, name, created_at FROM leads");
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("test.user1");
    expect(rows[0].created_at.toISOString()).toBe("2026-12-14T08:00:00.000Z");
    // The Instagram memory stays keyed by Monday rows: the CRM's copy of her lead is a separate one.
    expect({
      senders: getDb().prepare("SELECT * FROM known_senders").all(),
      clarifications: getDb().prepare("SELECT * FROM pending_clarifications").all(),
    }).toEqual(memoryBefore);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM lead_intake_retry").get()).toEqual({ n: 0 });
  });

  it("replays a saved call, note and all", async () => {
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO leads (name, phone, status, source) VALUES ('דנה טסט', '972500000101', 'talking', 'landing-page') RETURNING id",
    );
    queueIntake("call", call, "timeout");
    expect(await drainIntakeRetries(soon())).toEqual({ replayed: 1, failed: 0, gaveUp: 0 });
    expect((await db.query("SELECT calls FROM leads WHERE id = $1", [rows[0].id])).rows).toEqual([{ calls: 1 }]);
    const notes = await db.query<{ text: string; at: Date }>("SELECT text, at FROM lead_notes WHERE call_id = 'call-1'");
    expect(notes.rows[0].text).toBe("שיחה נכנסת · 0:30");
    expect(notes.rows[0].at.toISOString()).toBe("2026-12-14T08:00:00.000Z");
  });

  it("replays a call's summary, and a missing one, onto the call's note, after the call itself", async () => {
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO leads (name, phone, status, source) VALUES ('דנה טסט', '972500000101', 'talking', 'landing-page') RETURNING id",
    );
    queueIntake("call", call, "timeout");
    queueIntake("summary", { callId: "call-1", summary: "סיכום השיחה" }, "Its call waits on the retry list");
    queueIntake("call", { ...call, callId: "call-2" }, "timeout");
    queueIntake("no-summary", { callId: "call-2" }, "timeout");

    expect(await drainIntakeRetries(soon())).toEqual({ replayed: 4, failed: 0, gaveUp: 0 });
    const notes = await db.query<{ call_id: string; text: string }>("SELECT call_id, text FROM lead_notes WHERE lead_id = $1 ORDER BY call_id", [
      rows[0].id,
    ]);
    expect(notes.rows).toEqual([
      { call_id: "call-1", text: "שיחה נכנסת · 0:30\n\nסיכום השיחה" },
      { call_id: "call-2", text: "שיחה נכנסת · 0:30\n\n(ללא סיכום)" },
    ]);
  });

  it("keeps a call's summary, or its missing one, waiting while the call still waits, then writes it under the note", async () => {
    // Each row backs off on its own clock, so a call that failed a few times is due after a summary queued later
    // (review 2, important 1). The CRM is down from minute 0 to minute 9.
    await db.query("INSERT INTO leads (name, phone, status, source) VALUES ('דנה טסט', '972500000101', 'talking', 'landing-page')");
    const start = soon();
    const minute = (n: number) => new Date(start.getTime() + n * 60_000);
    vi.mocked(crmDatabase).mockResolvedValue(null);
    queueIntake("call", call, "timeout");
    queueIntake("call", { ...call, callId: "call-2" }, "timeout");
    for (const n of [0, 1, 3, 7]) expect(await drainIntakeRetries(minute(n))).toEqual({ replayed: 0, failed: 2, gaveUp: 0 });
    // Minute 8: the summary and the pipeline's "no summary" come in while both calls wait until minute 15.
    queueIntake("summary", { callId: "call-1", summary: "סיכום השיחה" }, "Its call waits on the retry list");
    queueIntake("no-summary", { callId: "call-2" }, "Its call waits on the retry list");
    vi.mocked(crmDatabase).mockResolvedValue(db);
    expect(await drainIntakeRetries(minute(9))).toEqual({ replayed: 0, failed: 2, gaveUp: 0 });
    const waiting = getDb().prepare("SELECT kind, last_error FROM lead_intake_retry WHERE kind != 'call' ORDER BY id").all();
    expect(waiting).toEqual([
      { kind: "summary", last_error: "Its call waits on the retry list" },
      { kind: "no-summary", last_error: "Its call waits on the retry list" },
    ]);
    expect((await db.query("SELECT 1 FROM lead_notes")).rows).toEqual([]);
    expect(await drainIntakeRetries(minute(16))).toEqual({ replayed: 4, failed: 0, gaveUp: 0 });
    const notes = await db.query<{ call_id: string; text: string }>("SELECT call_id, text FROM lead_notes ORDER BY call_id");
    expect(notes.rows).toEqual([
      { call_id: "call-1", text: "שיחה נכנסת · 0:30\n\nסיכום השיחה" },
      { call_id: "call-2", text: "שיחה נכנסת · 0:30\n\n(ללא סיכום)" },
    ]);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM lead_intake_retry").get()).toEqual({ n: 0 });
  });

  it("waits longer after each failure, up to an hour", async () => {
    vi.mocked(crmDatabase).mockResolvedValue(null);
    queueIntake("call", call, "timeout");
    const waits: number[] = [];
    let now = soon();
    for (let i = 0; i < 8; i++) {
      expect(await drainIntakeRetries(now)).toEqual({ replayed: 0, failed: 1, gaveUp: 0 });
      const { next_attempt_at } = getDb().prepare("SELECT next_attempt_at FROM lead_intake_retry").get() as { next_attempt_at: string };
      const next = sqliteDate(next_attempt_at);
      waits.push(Math.round((next.getTime() - now.getTime()) / 60_000));
      now = next;
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
    expect([1, 2, 3, 7, 8].map((attempts) => retryWaitMinutes(attempts))).toEqual([1, 2, 4, 60, 60]);
  });

  it("gives up after 7 days, keeps the row and says so", async () => {
    vi.mocked(crmDatabase).mockResolvedValue(null);
    queueIntake("call", call, "timeout");
    getDb().prepare("UPDATE lead_intake_retry SET created_at = '2026-12-01 08:00:00', next_attempt_at = '2026-12-01 08:00:00'").run();
    expect(await drainIntakeRetries(new Date("2026-12-08T07:59:00Z"))).toEqual({ replayed: 0, failed: 1, gaveUp: 0 });
    getDb().prepare("UPDATE lead_intake_retry SET next_attempt_at = '2026-12-01 08:00:00'").run();
    expect(await drainIntakeRetries(new Date("2026-12-08T08:00:00Z"))).toEqual({ replayed: 0, failed: 0, gaveUp: 1 });
    const row = getDb().prepare("SELECT id, gave_up_at, last_error FROM lead_intake_retry").get() as {
      id: number;
      gave_up_at: string;
      last_error: string;
    };
    expect(row).toMatchObject({ gave_up_at: "2026-12-08 08:00:00", last_error: "CRM database unreachable" });
    expect(logger.error).toHaveBeenCalledWith({ retryId: row.id }, "Lead could not be saved to the CRM after 7 days — manual recovery needed");
    expect(await drainIntakeRetries(new Date("2026-12-09T08:00:00Z"))).toEqual({ replayed: 0, failed: 0, gaveUp: 0 });
  });
});

describe("startLeadIntakeRetryCron", () => {
  it("runs every minute", () => {
    startLeadIntakeRetryCron();
    expect(scheduleExclusive).toHaveBeenCalledWith("* * * * *", "Lead intake retry", expect.any(Function));
  });
});
