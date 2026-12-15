import { beforeEach, describe, expect, it, vi } from "vitest";

// This file is about the CRM writes beside Monday: the real ones, not test-setup.ts's stand-ins.
vi.unmock("../leads-intake/lead-intake.beside.js");

const { state } = vi.hoisted(() => ({
  state: {
    marks: new Set<string>(),
    settings: new Map<string, string>(),
    crons: [] as Array<() => void>,
    queuedCalls: new Set<string>(),
  },
}));

vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
// main's fakes (calls.webhook.test.ts, calls.recording.test.ts), with the marks kept in a set.
vi.mock("../../config/db.js", () => ({
  enqueuePendingRecording: vi.fn(),
  deletePendingRecording: vi.fn(),
  bumpPendingRecording: vi.fn(),
  getPendingRecordingByCallId: vi.fn(),
  saveRecordingSummary: vi.fn(),
  getSetting: vi.fn((key: string) => state.settings.get(key) ?? null),
  setSetting: vi.fn((key: string, value: string) => void state.settings.set(key, value)),
  expireOldPendingRecordings: vi.fn(() => []),
  getRecentPendingRecordings: vi.fn(() => []),
  getCatchupPendingRecordings: vi.fn(() => []),
}));
vi.mock("../../lib/dedup.js", () => ({
  isMessageProcessed: vi.fn((source: string, id: string) => state.marks.has(`${source}:${id}`)),
  markMessageProcessed: vi.fn((source: string, id: string) => void state.marks.add(`${source}:${id}`)),
  unmarkMessageProcessed: vi.fn((source: string, id: string) => void state.marks.delete(`${source}:${id}`)),
}));
vi.mock("../monday/monday.service.js", () => ({
  addNoteToItem: vi.fn().mockResolvedValue(undefined),
  findLeadByPhone: vi.fn(),
  incrementCallsColumn: vi.fn(),
  updateLastCallDate: vi.fn(),
}));
vi.mock("./salestrail.client.js", () => ({
  salestrailClient: {
    tryDownloadOnce: vi.fn().mockResolvedValue({ status: "ok", buffer: Buffer.from("audio"), org: "org1" }),
  },
}));
vi.mock("../../lib/transcribe.js", () => ({
  transcribeAudio: vi.fn().mockResolvedValue({ summary: "סיכום שיחה" }),
}));
vi.mock("node-cron", () => ({
  default: { schedule: vi.fn((_expression: string, run: () => void) => void state.crons.push(run)) },
}));
// The CRM's intake and its retry list.
vi.mock("../leads-intake/lead-intake.service.js", () => ({
  recordCall: vi.fn(async () => ({ queued: false, leadId: "lead-9" })),
  addCallSummary: vi.fn(async () => undefined),
  markCallSummaryMissing: vi.fn(async () => undefined),
}));
vi.mock("../leads-intake/lead-intake.retry-list.js", () => ({
  isCallQueued: vi.fn((callId: string) => state.queuedCalls.has(callId)),
  queueIntake: vi.fn(),
}));

import { env } from "../../config/env.js";
import * as db from "../../config/db.js";
import { crmWritesSettled } from "../leads-intake/lead-intake.beside.js";
import { addCallSummary, markCallSummaryMissing, recordCall } from "../leads-intake/lead-intake.service.js";
import { queueIntake } from "../leads-intake/lead-intake.retry-list.js";
import { addNoteToItem, findLeadByPhone, incrementCallsColumn, updateLastCallDate } from "../monday/monday.service.js";
import { startCallsCrons } from "./calls.cron.js";
import { handleSalestrailCall, processRecordingJob } from "./calls.service.js";
import type { SalestrailWebhookPayload } from "./calls.validator.js";
import type { PendingRecording } from "../../config/db.js";

const hoursAgo = (h: number): string => new Date(Date.now() - h * 3_600_000).toISOString();

/** A promise the test settles itself, for a CRM write still in flight. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

function payload(overrides: Partial<SalestrailWebhookPayload> = {}): SalestrailWebhookPayload {
  return {
    userId: "user-2",
    userName: " test.agent ",
    userEmail: "agent@example.com",
    userPhone: "+972500000002",
    callId: "call-1",
    source: "android",
    sourceDetail: "SIM",
    startTime: "2026-12-15T10:00:00.000Z",
    duration: 120,
    answered: true,
    inbound: false,
    number: "0500000101",
    formattedNumber: "+972500000101",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function job(callId: string, itemId: string, callTime: string, summary: string | null = null): PendingRecording {
  return { id: 1, call_id: callId, item_id: itemId, call_time: callTime, summary, attempt_count: 0, created_at: "" };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.marks.clear();
  state.settings.clear();
  state.queuedCalls.clear();
  vi.useRealTimers();
  vi.mocked(recordCall).mockResolvedValue({ queued: false, leadId: "lead-9" });
  vi.mocked(addCallSummary).mockResolvedValue(undefined);
  vi.mocked(markCallSummaryMissing).mockResolvedValue(undefined);
  vi.mocked(addNoteToItem).mockResolvedValue(undefined);
});

describe("a Salestrail call also goes onto her CRM lead", () => {
  const now = new Date("2026-12-15T12:00:00.000Z");

  it("the CRM records the call, and Monday gets exactly what it got before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    vi.mocked(findLeadByPhone).mockResolvedValueOnce({ itemId: "item1", name: "lead" } as never);

    const result = await handleSalestrailCall(payload());
    await crmWritesSettled();

    expect(recordCall).toHaveBeenCalledTimes(1);
    expect(recordCall).toHaveBeenCalledWith({
      callId: "call-1",
      phone: "+972500000101",
      at: new Date("2026-12-15T10:00:00.000Z"),
      inbound: false,
      answered: true,
      durationSec: 120,
      agentName: "test.agent",
    });
    expect(result).toEqual({ matched: true, itemId: "item1", phone: "+972500000101", enqueued: true });
    expect(incrementCallsColumn).toHaveBeenCalledWith("item1");
    expect(updateLastCallDate).toHaveBeenCalledWith(env.MONDAY_BOARD_CRM_ID, "item1");
    expect(db.enqueuePendingRecording).toHaveBeenCalledWith("call-1", "item1", "2026-12-15T10:00:00.000Z");
    expect([...state.marks].sort()).toEqual(["crm_salestrail_call:call-1", "salestrail_call:call-1"]);
  });

  it("a call no Monday lead matches still goes to the CRM", async () => {
    vi.mocked(findLeadByPhone).mockResolvedValueOnce(null as never);

    const result = await handleSalestrailCall(payload({ startTime: hoursAgo(1), answered: false, duration: 0, userName: "" }));
    await crmWritesSettled();

    expect(result.reason).toBe("no_match");
    expect(recordCall).toHaveBeenCalledWith(expect.objectContaining({ callId: "call-1", answered: false, durationSec: 0, agentName: null }));
    expect(incrementCallsColumn).not.toHaveBeenCalled();
  });

  it("a Monday failure doesn't stop the CRM write", async () => {
    vi.mocked(findLeadByPhone).mockRejectedValueOnce(new Error("Monday HTTP 401"));

    await expect(handleSalestrailCall(payload({ startTime: hoursAgo(1) }))).rejects.toThrow("Monday HTTP 401");
    await crmWritesSettled();

    expect(recordCall).toHaveBeenCalledTimes(1);
  });

  it("an old call Salestrail replays, or a second delivery of one, writes nothing more", async () => {
    vi.mocked(findLeadByPhone).mockResolvedValue(null as never);

    await handleSalestrailCall(payload({ callId: "call-old", startTime: hoursAgo(12 * 24) }));
    await handleSalestrailCall(payload({ callId: "call-2", startTime: hoursAgo(1) }));
    await handleSalestrailCall(payload({ callId: "call-2", startTime: hoursAgo(1) }));
    await crmWritesSettled();

    expect(vi.mocked(recordCall).mock.calls.map(([call]) => call.callId)).toEqual(["call-2"]);
  });

  it("marks the call only once the CRM has it or its retry list does, and a delivery meanwhile writes nothing more", async () => {
    // A restart during the write leaves no mark, so the next delivery writes it (review 2, minor 2).
    vi.mocked(findLeadByPhone).mockResolvedValue(null as never);
    const write = deferred<{ queued: false; leadId: string }>();
    vi.mocked(recordCall).mockReturnValueOnce(write.promise);

    try {
      await handleSalestrailCall(payload({ startTime: hoursAgo(1) }));
      await handleSalestrailCall(payload({ startTime: hoursAgo(1) }));
      await vi.waitFor(() => expect(recordCall).toHaveBeenCalledTimes(1));
      expect(state.marks.has("crm_salestrail_call:call-1")).toBe(false);
    } finally {
      write.resolve({ queued: false, leadId: "lead-9" });
      await crmWritesSettled();
    }
    expect(state.marks.has("crm_salestrail_call:call-1")).toBe(true);
    expect(recordCall).toHaveBeenCalledTimes(1);

    // Queued on the retry list counts as had.
    vi.mocked(recordCall).mockResolvedValueOnce({ queued: true });
    await handleSalestrailCall(payload({ callId: "call-2", startTime: hoursAgo(1) }));
    await crmWritesSettled();
    expect(state.marks.has("crm_salestrail_call:call-2")).toBe(true);
  });

  it("a number no CRM lead has is left unmarked, so a later delivery can still find her", async () => {
    vi.mocked(findLeadByPhone).mockResolvedValue(null as never);
    vi.mocked(recordCall).mockResolvedValueOnce({ queued: false, leadId: null });

    await handleSalestrailCall(payload({ startTime: hoursAgo(1) }));
    await crmWritesSettled();
    expect(state.marks.has("crm_salestrail_call:call-1")).toBe(false);

    await handleSalestrailCall(payload({ startTime: hoursAgo(1) }));
    await crmWritesSettled();
    expect(recordCall).toHaveBeenCalledTimes(2);
    expect(state.marks.has("crm_salestrail_call:call-1")).toBe(true);
  });
});

describe("a call's AI summary also goes onto its CRM note", () => {
  it("the CRM note gets the summary by call id, and Monday gets its note as before", async () => {
    await processRecordingJob(job("call-1", "item1", "2026-12-15T10:00:00Z"));
    await crmWritesSettled();

    expect(addCallSummary).toHaveBeenCalledWith("call-1", "משתמש 1:\nסיכום שיחה");
    expect(addNoteToItem).toHaveBeenCalledTimes(1);
    expect(addNoteToItem).toHaveBeenCalledWith("item1", "משתמש 1:\nסיכום שיחה");
    expect(db.deletePendingRecording).toHaveBeenCalled();
  });

  it("each call keeps its own CRM summary, even an older call's that Monday's latest-call rule skips", async () => {
    state.settings.set("last_summary_call_time:item1", String(Date.parse("2026-12-15T12:00:00Z")));

    await processRecordingJob(job("call-old", "item1", "2026-12-15T11:00:00Z", "סיכום ישן"));
    await crmWritesSettled();

    expect(addCallSummary).toHaveBeenCalledWith("call-old", "סיכום ישן");
    expect(addNoteToItem).not.toHaveBeenCalled();
  });

  it("a Monday failure doesn't stop the CRM write, and a CRM failure doesn't touch Monday's", async () => {
    vi.mocked(addNoteToItem).mockRejectedValueOnce(new Error("Monday API 500"));
    await processRecordingJob(job("call-1", "item1", "2026-12-15T10:00:00Z"));
    await crmWritesSettled();
    expect(addCallSummary).toHaveBeenCalledTimes(1);
    expect(db.bumpPendingRecording).toHaveBeenCalled();

    vi.mocked(addCallSummary).mockRejectedValueOnce(new Error("CRM database unreachable"));
    await processRecordingJob(job("call-2", "item2", "2026-12-15T10:00:00Z", "סיכום"));
    await crmWritesSettled();
    expect(addNoteToItem).toHaveBeenLastCalledWith("item2", "סיכום");
    expect(db.deletePendingRecording).toHaveBeenCalled();
    // What the CRM couldn't take waits on the intake's retry list.
    expect(queueIntake).toHaveBeenCalledWith("summary", { callId: "call-2", summary: "סיכום" }, "CRM database unreachable");
  });

  it("a job main runs again for Monday's sake writes its CRM summary once", async () => {
    vi.mocked(addNoteToItem).mockRejectedValueOnce(new Error("Monday API 500"));
    await processRecordingJob(job("call-1", "item1", "2026-12-15T10:00:00Z"));
    await crmWritesSettled();
    await processRecordingJob(job("call-1", "item1", "2026-12-15T10:00:00Z", "משתמש 1:\nסיכום שיחה"));
    await crmWritesSettled();

    expect(addNoteToItem).toHaveBeenCalledTimes(2);
    expect(addCallSummary).toHaveBeenCalledTimes(1);
    expect(state.marks.has("crm_call_summary:call-1")).toBe(true);
  });

  it("marks the summary only once the CRM has it or its retry list does", async () => {
    const write = deferred<undefined>();
    vi.mocked(addCallSummary).mockReturnValueOnce(write.promise);
    try {
      await processRecordingJob(job("call-1", "item1", "2026-12-15T10:00:00Z", "סיכום"));
      await vi.waitFor(() => expect(addCallSummary).toHaveBeenCalledTimes(1));
      expect(state.marks.has("crm_call_summary:call-1")).toBe(false);
    } finally {
      write.resolve(undefined);
      await crmWritesSettled();
    }
    expect(state.marks.has("crm_call_summary:call-1")).toBe(true);

    // The CRM fails and the retry list takes it: marked. The retry list fails too: unmarked, the job's next run tries again.
    vi.mocked(addCallSummary).mockRejectedValue(new Error("CRM database unreachable"));
    await processRecordingJob(job("call-2", "item2", "2026-12-15T10:00:00Z", "סיכום"));
    await crmWritesSettled();
    expect(state.marks.has("crm_call_summary:call-2")).toBe(true);
    vi.mocked(queueIntake).mockImplementationOnce(() => {
      throw new Error("SQLITE_BUSY");
    });
    await processRecordingJob(job("call-3", "item3", "2026-12-15T10:00:00Z", "סיכום"));
    await crmWritesSettled();
    expect(state.marks.has("crm_call_summary:call-3")).toBe(false);
  });

  it("the summary of a call still waiting on the retry list waits there too, behind it", async () => {
    state.queuedCalls.add("call-1");
    await processRecordingJob(job("call-1", "item1", "2026-12-15T10:00:00Z", "סיכום"));
    await crmWritesSettled();
    expect(addCallSummary).not.toHaveBeenCalled();
    expect(queueIntake).toHaveBeenCalledWith("summary", { callId: "call-1", summary: "סיכום" }, "Its call waits on the retry list");
    expect(addNoteToItem).toHaveBeenCalledWith("item1", "סיכום");
  });

  it("when the pipeline gives up after 7 days, the CRM note says there is no summary", async () => {
    vi.mocked(db.expireOldPendingRecordings).mockReturnValueOnce(["call-1", "call-2"]);
    vi.mocked(markCallSummaryMissing).mockRejectedValueOnce(new Error("CRM database unreachable"));
    startCallsCrons();
    const sweep = state.crons[1];

    sweep();
    await crmWritesSettled();

    expect(vi.mocked(markCallSummaryMissing).mock.calls.map(([callId]) => callId)).toEqual(["call-1", "call-2"]);
    expect(queueIntake).toHaveBeenCalledWith("no-summary", { callId: "call-1" }, "CRM database unreachable");
  });
});
