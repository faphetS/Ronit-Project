import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { getDb } from "../../config/db.js";
import { logger } from "../../config/logger.js";
import { linkPendingClarificationLead } from "../../lib/conversation.js";
import { linkKnownSenderLead } from "../../lib/dedup.js";
import {
  dueRetries,
  isCallQueued,
  queueIntake,
  retryDone,
  retryFailed,
  retryGaveUp,
  sqliteTime,
} from "./lead-intake.retry-list.js";
import type { CallInput } from "./lead-intake.types.js";

const call: CallInput = {
  callId: "call-1",
  phone: "972500000101",
  at: new Date("2026-12-14T08:00:00Z"),
  inbound: false,
  answered: true,
  durationSec: 60,
  agentName: null,
};
const soon = () => new Date(Date.now() + 1000);

beforeEach(() => {
  getDb().exec("DELETE FROM lead_intake_retry; DELETE FROM known_senders; DELETE FROM pending_clarifications;");
  vi.mocked(logger.warn).mockClear();
});

describe("the retry list", () => {
  it("keeps what couldn't be saved, due at once", () => {
    queueIntake("receive", { source: "landing-page", phone: "0500000101", arrivedAt: new Date("2026-12-14T08:00:00Z") }, "connection refused");
    const [row] = dueRetries(soon(), 10);
    expect(row.kind).toBe("receive");
    expect(JSON.parse(row.payload)).toEqual({ source: "landing-page", phone: "0500000101", arrivedAt: "2026-12-14T08:00:00.000Z" });
    expect(row.attempts).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith({ kind: "receive", retryId: row.id }, "Lead saved for retry");
  });

  it("waits after a failure, and stops trying once given up, keeping the row", () => {
    queueIntake("call", call, "timeout");
    const [row] = dueRetries(soon(), 10);
    retryFailed(row.id, "timeout again", new Date(Date.now() + 60 * 60_000));
    expect(dueRetries(soon(), 10)).toEqual([]);
    expect(dueRetries(new Date(Date.now() + 2 * 60 * 60_000), 10).map((r) => r.attempts)).toEqual([1]);
    retryGaveUp(row.id, "still down", new Date());
    expect(dueRetries(new Date(Date.now() + 2 * 60 * 60_000), 10)).toEqual([]);
    expect(getDb().prepare("SELECT attempts, last_error, gave_up_at IS NOT NULL AS gave_up FROM lead_intake_retry").get()).toEqual({
      attempts: 2,
      last_error: "still down",
      gave_up: 1,
    });
  });

  it("knows a call that is still waiting, and forgets a row once saved", () => {
    queueIntake("call", call, "timeout");
    const [row] = dueRetries(soon(), 10);
    expect(isCallQueued("call-1")).toBe(true);
    expect(isCallQueued("call-2")).toBe(false);
    retryDone(row.id);
    expect(isCallQueued("call-1")).toBe(false);
  });

  it("hands rows out in the order they came, a batch at a time", () => {
    queueIntake("call", { ...call, callId: "call-a" }, "x");
    queueIntake("call", { ...call, callId: "call-b" }, "x");
    expect(dueRetries(soon(), 10).map((r) => (JSON.parse(r.payload) as CallInput).callId)).toEqual(["call-a", "call-b"]);
    expect(dueRetries(soon(), 1)).toHaveLength(1);
  });

  it("writes SQLite's own time text", () => {
    expect(sqliteTime(new Date("2026-12-14T08:05:09.123Z"))).toBe("2026-12-14 08:05:09");
  });
});

describe("the Instagram memory's lead links", () => {
  it("links a known sender to her lead, keeping a username already known", () => {
    getDb()
      .prepare("INSERT INTO known_senders (platform, sender_id, sender_username, monday_item_id) VALUES ('instagram', 'ig-100', 'test.user1', '5001')")
      .run();
    linkKnownSenderLead("instagram", "ig-100", "lead-1");
    linkKnownSenderLead("instagram", "ig-101", "lead-2", "test.user2");
    expect(getDb().prepare("SELECT sender_id, sender_username, monday_item_id, lead_id FROM known_senders ORDER BY sender_id").all()).toEqual([
      { sender_id: "ig-100", sender_username: "test.user1", monday_item_id: "5001", lead_id: "lead-1" },
      { sender_id: "ig-101", sender_username: "test.user2", monday_item_id: "", lead_id: "lead-2" },
    ]);
  });

  it("links a waiting question to her lead without restarting its clock", () => {
    getDb()
      .prepare("INSERT INTO pending_clarifications (platform, sender_id, monday_item_id, updated_at) VALUES ('instagram', 'ig-100', '', '2026-12-01 10:00:00')")
      .run();
    linkPendingClarificationLead("instagram", "ig-100", "lead-1");
    linkPendingClarificationLead("instagram", "ig-999", "lead-9");
    expect(getDb().prepare("SELECT sender_id, lead_id, updated_at FROM pending_clarifications").all()).toEqual([
      { sender_id: "ig-100", lead_id: "lead-1", updated_at: "2026-12-01 10:00:00" },
    ]);
  });
});
