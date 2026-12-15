import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
// The real intake and Instagram modules are never reached: the recovery gets its writes and
// reads handed in, and the Graph reads below run against a stubbed fetch.
vi.mock("../domains/leads-intake/lead-intake.service.js", () => ({ receiveLead: vi.fn(), recordCall: vi.fn() }));
vi.mock("../domains/leads-intake/lead-intake.repository.js", () => ({ findLiveLeadId: vi.fn() }));
vi.mock("../domains/meta/meta.token.service.js", () => ({ getCurrentIgToken: vi.fn() }));
vi.mock("../domains/meta/meta.profile.service.js", () => ({ fetchIgProfile: vi.fn() }));

import {
  CALL_LINE,
  COMMENT_FAILED_LINES,
  DM_FAILED_LINE,
  DM_SENT_LINE,
  collectEvents,
  graphReads,
  israelDayMonth,
  logFilesSince,
  maskPhone,
  parseCliArgs,
  parseLogText,
  readLogLines,
  recoverLostLeads,
  safeError,
  type IgText,
  type InstagramReads,
  type LostEvents,
  type RecoveryDeps,
} from "./recover-lost-leads.js";
import { logger } from "../config/logger.js";
import { PLACEHOLDER_NAME } from "../domains/leads-intake/lead-intake.text.js";
import { getCurrentIgToken } from "../domains/meta/meta.token.service.js";
import { fetchIgProfile } from "../domains/meta/meta.profile.service.js";

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(getCurrentIgToken).mockResolvedValue("test-token");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const HOUR = 3_600_000;
// 6 Dec 2026, 10:00 in Israel (UTC+2).
const DEC6_10 = Date.UTC(2026, 11, 6, 8, 0, 0);
const CALL_AT = Date.UTC(2026, 11, 10, 20, 0, 0);

function pino(msg: string, time: number, fields: Record<string, unknown> = {}): string {
  return JSON.stringify({ level: 30, time, msg, ...fields });
}

describe("reading the logs", () => {
  it("reads plain pino lines and docker-wrapped ones, and skips NULs, noise and lines without a msg or a time", () => {
    const text = [
      pino("one", 1000, { a: 1 }),
      JSON.stringify({ log: `${pino("two", 2000)}\n`, stream: "stdout", time: "2026-12-06T08:00:00Z" }),
      `\u0000\u0000${pino("three", 3000)}`,
      "not json",
      JSON.stringify({ time: 4000 }),
      JSON.stringify({ msg: "no time" }),
      "",
    ].join("\n");

    const lines = parseLogText(text);

    expect(lines.map((line) => [line.msg, line.time])).toEqual([
      ["one", 1000],
      ["two", 2000],
      ["three", 3000],
    ]);
    expect(lines[0]?.fields.a).toBe(1);
  });

  it("keeps the daily logs from the day before `since` on, oldest first", () => {
    expect(
      logFilesSince(
        ["crm-2026-12-07.log", "crm-2026-12-04.log", "crm-2026-12-05.log", "other.log", "crm-2026-12-06.log.gz"],
        "2026-12-06",
      ),
    ).toEqual(["crm-2026-12-05.log", "crm-2026-12-07.log"]);
  });

  it("collects each lost comment, message and call once, inside its range", () => {
    const lines = parseLogText(
      [
        pino(COMMENT_FAILED_LINES[0], DEC6_10, { commentId: "c-100", commenterId: "ig-100", commenterUsername: "test.user1" }),
        // the same comment again: the saved file and the live log overlap
        pino(COMMENT_FAILED_LINES[0], DEC6_10 + HOUR, { commentId: "c-100", commenterId: "ig-100" }),
        pino(COMMENT_FAILED_LINES[2], DEC6_10 + 2 * HOUR, { commentId: "c-101", commenterId: "ig-101" }),
        // before 6 Dec in Israel
        pino(COMMENT_FAILED_LINES[1], DEC6_10 - 11 * HOUR, { commentId: "c-099", commenterId: "ig-099" }),
        pino(DM_FAILED_LINE, DEC6_10, { senderId: "ig-200", messageId: "m-201" }),
        pino(DM_SENT_LINE, DEC6_10 + HOUR, { recipientIgsid: "ig-200", textLen: 10 }),
        // before 10 Dec 21:30 in Israel
        pino(CALL_LINE, CALL_AT - HOUR, { callId: "call-099", phone: "+972500000101", startTime: "2026-12-10T18:58:00.000Z" }),
        pino(CALL_LINE, CALL_AT, {
          callId: "call-100",
          phone: "+972500000101",
          startTime: "2026-12-10T19:58:00.000Z",
          duration: 125,
          answered: true,
          inbound: false,
          userName: " test.agent ",
        }),
        pino(CALL_LINE, CALL_AT + 60_000, { callId: "call-100", phone: "+972500000101", startTime: "x" }),
        pino("Something else", DEC6_10),
      ].join("\n"),
    );

    const events = collectEvents(lines, {
      since: new Date("2026-12-05T22:00:00.000Z"),
      callsSince: new Date("2026-12-10T19:30:00.000Z"),
    });

    expect(events.comments).toEqual([
      { commentId: "c-100", commenterId: "ig-100", username: "test.user1", at: DEC6_10 },
      { commentId: "c-101", commenterId: "ig-101", username: null, at: DEC6_10 + 2 * HOUR },
    ]);
    expect(events.dms).toEqual([{ senderId: "ig-200", messageId: "m-201", at: DEC6_10 }]);
    expect(events.dmsSentTo.get("ig-200")).toEqual([DEC6_10 + HOUR]);
    expect(events.calls).toEqual([
      {
        callId: "call-100",
        phone: "+972500000101",
        startTime: "2026-12-10T19:58:00.000Z",
        durationSec: 125,
        answered: true,
        inbound: false,
        agentName: "test.agent",
        at: CALL_AT,
      },
    ]);
  });
});

describe("notes and masks", () => {
  it("dates a note by the Israel day, as D.M", () => {
    expect(israelDayMonth(Date.UTC(2026, 11, 5, 22, 30))).toBe("6.12"); // 00:30 on 6 Dec in Israel
    expect(israelDayMonth(Date.UTC(2026, 11, 10, 21, 0))).toBe("10.12");
  });

  it("masks a phone to its first three and last two digits", () => {
    expect(maskPhone("972500000101")).toBe("972*******01");
    expect(maskPhone("+972-50-000-0102")).toBe("972*******02");
    expect(maskPhone("123")).toBe("***");
    expect(maskPhone(null)).toBeNull();
  });
});

describe("Instagram reads", () => {
  it("reads a comment's text and time; the token only goes in the request", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ id: "c-100", text: "אומן", timestamp: "2026-12-06T08:00:00+0000" })),
    );

    await expect(graphReads.comment("c-100")).resolves.toEqual({ text: "אומן", at: DEC6_10 });
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v23.0/c-100");
    expect(url.searchParams.get("fields")).toBe("text,timestamp");
    expect(url.searchParams.get("access_token")).toBe("test-token");
  });

  it("reads a message's text and time", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ id: "m-201", message: "שלום", created_time: "2026-12-06T08:00:00+0000" })),
    );

    await expect(graphReads.message("m-201")).resolves.toEqual({ text: "שלום", at: DEC6_10 });
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get("fields")).toBe("message,created_time");
  });

  it("an answer that isn't OK throws, without the token in the error", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 400 }));

    const err = await graphReads.comment("c-100").catch((caught: unknown) => caught);

    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("400");
    expect((err as Error).message).not.toContain("test-token");
  });

  it("a profile Instagram doesn't return throws (so the read is counted); one it returns gives her name and username", async () => {
    vi.mocked(fetchIgProfile).mockResolvedValueOnce(null);
    await expect(graphReads.profile("ig-200")).rejects.toThrow();

    vi.mocked(fetchIgProfile).mockResolvedValueOnce({ id: "ig-200", name: "Test User", username: "test.user2" });
    await expect(graphReads.profile("ig-200")).resolves.toEqual({ name: "Test User", username: "test.user2" });
  });
});

describe("recoverLostLeads", () => {
  const MESSAGES: Record<string, IgText> = {
    "m-201": { text: "היי, מתי הטיסה לאומן?", at: DEC6_10 + 2 * HOUR - 60_000 },
    "m-202": { text: "המספר שלי 050-000-0103", at: DEC6_10 + 3 * HOUR - 60_000 },
  };

  function lostEvents(): LostEvents {
    return {
      comments: [{ commentId: "c-100", commenterId: "ig-100", username: "test.user1", at: DEC6_10 }],
      dms: [
        { senderId: "ig-200", messageId: "m-201", at: DEC6_10 + 2 * HOUR },
        { senderId: "ig-200", messageId: "m-202", at: DEC6_10 + 3 * HOUR },
        // the webhook gave this one no id, so its id is made up and Instagram can't look it up
        { senderId: "ig-300", messageId: "ig-300:1796900000000", at: DEC6_10 + 4 * HOUR },
      ],
      calls: [
        {
          callId: "call-100",
          phone: "+972500000101",
          startTime: "2026-12-10T19:58:00.000Z",
          durationSec: 125,
          answered: true,
          inbound: false,
          agentName: "test.agent",
          at: CALL_AT,
        },
        {
          callId: "call-101",
          phone: "+972500000102",
          startTime: "2026-12-11T08:00:00.000Z",
          durationSec: 0,
          answered: false,
          inbound: true,
          agentName: null,
          at: CALL_AT + 12 * HOUR,
        },
      ],
      // ig-300 got an automatic reply after her message; ig-200 never did
      dmsSentTo: new Map([["ig-300", [DEC6_10 + 5 * HOUR]]]),
    };
  }

  function fakeDeps() {
    const processed = new Set<string>();
    const reads = {
      comment: vi.fn<InstagramReads["comment"]>().mockResolvedValue({ text: "אומן", at: DEC6_10 + 5 * 60_000 }),
      message: vi
        .fn<InstagramReads["message"]>()
        .mockImplementation(async (id) => MESSAGES[id] ?? { text: null, at: null }),
      profile: vi.fn<InstagramReads["profile"]>().mockImplementation(async (id) => {
        if (id === "ig-200") return { name: null, username: "test.user2" };
        throw new Error("no profile");
      }),
    };
    const deps = {
      reads,
      findLead: vi.fn<RecoveryDeps["findLead"]>().mockResolvedValue(null),
      receiveLead: vi
        .fn<RecoveryDeps["receiveLead"]>()
        .mockResolvedValue({ queued: false, leadId: "lead-1", created: true }),
      recordCall: vi.fn<RecoveryDeps["recordCall"]>().mockResolvedValue({ queued: false, leadId: "lead-9" }),
      isProcessed: vi.fn<RecoveryDeps["isProcessed"]>((source, id) => processed.has(`${source}:${id}`)),
      markProcessed: vi.fn<RecoveryDeps["markProcessed"]>((source, id) => {
        processed.add(`${source}:${id}`);
      }),
    };
    return deps;
  }

  afterEach(() => {
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a dry run reads Instagram and looks each one up, and writes nothing", async () => {
    const deps = fakeDeps();
    deps.findLead.mockImplementation(async (contact) =>
      contact.instagramId === "ig-200" || contact.phone === "+972500000101" ? "lead-existing" : null,
    );

    const report = await recoverLostLeads(lostEvents(), deps, false);

    expect(report).toEqual({
      apply: false,
      comments: { found: 1, added: 1, updated: 0, skipped: 0, failed: 0, queued: 0 },
      dms: { found: 2, added: 1, updated: 1, skipped: 0, failed: 0, queued: 0, noReply: 1 },
      calls: { found: 2, added: 0, updated: 1, skipped: 1, failed: 0, queued: 0 },
      igReadFailed: 1, // ig-300's profile
    });
    expect(deps.reads.comment).toHaveBeenCalledWith("c-100");
    expect(deps.reads.message).toHaveBeenCalledTimes(2); // never the made-up id
    for (const write of [deps.receiveLead, deps.recordCall, deps.markProcessed]) {
      expect(write).not.toHaveBeenCalled();
    }
  });

  it("--apply: a comment becomes a quiet new inquiry with its recovery note, and is marked", async () => {
    const deps = fakeDeps();

    const report = await recoverLostLeads({ ...lostEvents(), dms: [], calls: [] }, deps, true);

    expect(deps.receiveLead).toHaveBeenCalledWith({
      source: "instagram",
      name: "test.user1",
      instagram: { id: "ig-100", username: "test.user1" },
      service: "uman",
      message: "אומן",
      note: "נוסף בשחזור: הגיבה על פוסט ב-6.12",
      arrivedAt: new Date(DEC6_10 + 5 * 60_000),
      inquiry: true,
      quiet: true,
    });
    expect(deps.markProcessed).toHaveBeenCalledWith("lead_recovery_comment", "c-100");
    expect(report.comments).toEqual({ found: 1, added: 1, updated: 0, skipped: 0, failed: 0, queued: 0 });
  });

  it("--apply: when Instagram doesn't return the comment she is added with the log's time and no message; a missing username gets the placeholder name", async () => {
    const deps = fakeDeps();
    deps.reads.comment.mockRejectedValue(new Error("gone"));
    const events = lostEvents();
    events.comments = [{ commentId: "c-102", commenterId: "ig-102", username: null, at: DEC6_10 }];

    const report = await recoverLostLeads({ ...events, dms: [], calls: [] }, deps, true);

    expect(deps.receiveLead).toHaveBeenCalledWith(
      expect.objectContaining({
        name: PLACEHOLDER_NAME,
        instagram: { id: "ig-102", username: null },
        message: null,
        arrivedAt: new Date(DEC6_10),
        note: "נוסף בשחזור: הגיבה על פוסט ב-6.12",
      }),
    );
    expect(report.igReadFailed).toBe(1);
  });

  it("--apply: each DM sender is one quiet new inquiry (her phone, name, first-message time, note), then her newer messages", async () => {
    const deps = fakeDeps();
    deps.receiveLead.mockResolvedValueOnce({ queued: false, leadId: "lead-2", created: true });

    const report = await recoverLostLeads({ ...lostEvents(), comments: [], calls: [] }, deps, true);

    expect(deps.receiveLead.mock.calls.map(([input]) => input)).toEqual([
      {
        source: "instagram",
        name: "test.user2",
        phone: "0500000103",
        instagram: { id: "ig-200", username: "test.user2" },
        message: "היי, מתי הטיסה לאומן?",
        note: "נוסף בשחזור: כתבה ב-6.12 ולא קיבלה מענה",
        arrivedAt: new Date(DEC6_10 + 2 * HOUR - 60_000),
        inquiry: true,
        quiet: true,
      },
      {
        source: "instagram",
        instagram: { id: "ig-200", username: "test.user2" },
        message: "המספר שלי 050-000-0103",
        quiet: true,
      },
      {
        source: "instagram",
        name: PLACEHOLDER_NAME,
        phone: null,
        instagram: { id: "ig-300", username: null },
        message: null,
        note: "נוסף בשחזור: כתבה ב-6.12",
        arrivedAt: new Date(DEC6_10 + 4 * HOUR),
        inquiry: true,
        quiet: true,
      },
    ]);
    expect(deps.markProcessed.mock.calls).toEqual([
      ["lead_recovery_dm", "m-201"],
      ["lead_recovery_dm", "m-202"],
      ["lead_recovery_dm", "ig-300:1796900000000"],
    ]);
    expect(report.dms).toEqual({ found: 2, added: 2, updated: 0, skipped: 0, failed: 0, queued: 0, noReply: 1 });
    expect(report.igReadFailed).toBe(1);
  });

  it("--apply: calls go through recordCall and get the CRM's call mark; a number no lead has is skipped and not marked", async () => {
    const deps = fakeDeps();
    deps.recordCall.mockImplementation(async (call) => ({
      queued: false,
      leadId: call.callId === "call-100" ? "lead-9" : null,
    }));

    const report = await recoverLostLeads({ ...lostEvents(), comments: [], dms: [] }, deps, true);

    expect(deps.recordCall).toHaveBeenCalledWith({
      callId: "call-100",
      phone: "+972500000101",
      at: new Date(Date.UTC(2026, 11, 10, 19, 58)),
      inbound: false,
      answered: true,
      durationSec: 125,
      agentName: "test.agent",
    });
    expect(deps.markProcessed.mock.calls).toEqual([["crm_salestrail_call", "call-100"]]);
    expect(report.calls).toEqual({ found: 2, added: 0, updated: 1, skipped: 1, failed: 0, queued: 0 });
  });

  it("a call Salestrail replayed more than 48 hours after it happened is skipped, as the live webhook does", async () => {
    const deps = fakeDeps();
    const events = lostEvents();
    const old = { ...events.calls[0]!, callId: "call-102", startTime: "2026-12-07T19:58:00.000Z" };

    const dryRun = await recoverLostLeads({ ...events, comments: [], dms: [], calls: [old] }, deps, false);
    const applied = await recoverLostLeads({ ...events, comments: [], dms: [], calls: [old] }, deps, true);

    expect(dryRun.calls.skipped).toBe(1);
    expect(applied.calls).toEqual({ found: 1, added: 0, updated: 0, skipped: 1, failed: 0, queued: 0 });
    expect(deps.findLead).not.toHaveBeenCalled();
    expect(deps.recordCall).not.toHaveBeenCalled();
    expect(deps.markProcessed).not.toHaveBeenCalled();
  });

  // salestrail_call: the live webhook put it on Monday (the copy brings it); crm_salestrail_call: the CRM has it.
  it.each(["salestrail_call", "crm_salestrail_call"])("a call marked %s is skipped without asking the CRM", async (mark) => {
    const deps = fakeDeps();
    deps.isProcessed.mockImplementation((source, id) => source === mark && id === "call-100");

    const report = await recoverLostLeads({ ...lostEvents(), comments: [], dms: [] }, deps, true);

    expect(deps.recordCall).toHaveBeenCalledTimes(1);
    expect(deps.recordCall).toHaveBeenCalledWith(expect.objectContaining({ callId: "call-101" }));
    expect(report.calls.skipped).toBe(1);
  });

  it("a second --apply adds nothing twice", async () => {
    const deps = fakeDeps();
    await recoverLostLeads(lostEvents(), deps, true);
    const saves = deps.receiveLead.mock.calls.length;
    const calls = deps.recordCall.mock.calls.length;

    const second = await recoverLostLeads(lostEvents(), deps, true);

    expect(deps.receiveLead.mock.calls.length).toBe(saves);
    expect(deps.recordCall.mock.calls.length).toBe(calls);
    expect(second.comments.skipped).toBe(1);
    expect(second.dms.skipped).toBe(2);
    expect(second.calls.skipped).toBe(2);
  });

  it("a save the CRM can't take waits on the retry list, marked", async () => {
    const deps = fakeDeps();
    deps.receiveLead.mockResolvedValue({ queued: true });
    deps.recordCall.mockResolvedValue({ queued: true });

    const report = await recoverLostLeads({ ...lostEvents(), dms: [] }, deps, true);

    expect(report.comments.queued).toBe(1);
    expect(report.calls).toEqual({ found: 2, added: 0, updated: 0, skipped: 0, failed: 0, queued: 2 });
    expect(deps.markProcessed.mock.calls).toEqual([
      ["lead_recovery_comment", "c-100"],
      ["crm_salestrail_call", "call-100"],
      ["crm_salestrail_call", "call-101"],
    ]);
  });

  it("never print a phone number from a database error's detail or message", async () => {
    const dbError = Object.assign(new Error("duplicate key for 0501230101 violates unique constraint"), {
      code: "23505",
      detail: "Key (phone)=(972501230101) already exists.",
    });
    const deps = fakeDeps();
    deps.receiveLead.mockRejectedValue(dbError);
    deps.recordCall.mockRejectedValue(dbError);

    await recoverLostLeads(lostEvents(), deps, true);

    const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);
    expect(vi.mocked(logger.error)).toHaveBeenCalled();
    expect(logged).not.toMatch(/\d{7,}/);
    expect(logged).toContain("23505");
  });

  it("a save that throws is counted as failed and left unmarked for a later run", async () => {
    const deps = fakeDeps();
    deps.receiveLead.mockRejectedValue(new Error("db down"));
    deps.recordCall.mockRejectedValue(new Error("db down"));

    const report = await recoverLostLeads(lostEvents(), deps, true);

    expect(report.comments.failed).toBe(1);
    expect(report.dms.failed).toBe(2);
    expect(report.calls.failed).toBe(2);
    expect(deps.markProcessed).not.toHaveBeenCalled();
  });
});

describe("safeError", () => {
  it("safeError keeps the message and code only", () => {
    const err = Object.assign(new Error("boom"), { code: "XX", detail: "0501230101" });
    expect(safeError(err)).toEqual({ message: "boom", code: "XX" });
    expect(safeError("plain")).toEqual({ message: "plain" });
  });
});


describe("readLogLines", () => {
  it("reads the saved file and the daily logs that can hold lines from `since` on", () => {
    const dir = mkdtempSync(join(tmpdir(), "recover-lost-leads-"));
    try {
      writeFileSync(join(dir, "saved.jsonl"), pino("saved", 1));
      writeFileSync(join(dir, "crm-2026-12-01.log"), pino("too old", 2));
      writeFileSync(join(dir, "crm-2026-12-06.log"), pino("kept", 3));

      const lines = readLogLines({
        files: [join(dir, "saved.jsonl")],
        logsDir: dir,
        since: new Date("2026-12-05T22:00:00.000Z"),
      });

      expect(lines.map((line) => line.msg)).toEqual(["saved", "kept"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("parseCliArgs", () => {
  it("defaults to 6 Dec at midnight in Israel, calls from 10 Dec 21:30 in Israel, as a dry run", () => {
    expect(parseCliArgs(["--file", "/data/lost.jsonl"])).toEqual({
      files: ["/data/lost.jsonl"],
      logsDir: null,
      since: new Date("2026-12-05T22:00:00.000Z"),
      callsSince: new Date("2026-12-10T19:30:00.000Z"),
      apply: false,
    });
  });

  it("takes several files, a logs folder, other times and --apply", () => {
    expect(
      parseCliArgs([
        "--file",
        "a.jsonl",
        "--file",
        "b.jsonl",
        "--logs-dir",
        "/data/logs",
        "--since",
        "2026-12-07T08:00:00Z",
        "--apply",
      ]),
    ).toMatchObject({
      files: ["a.jsonl", "b.jsonl"],
      logsDir: "/data/logs",
      since: new Date("2026-12-07T08:00:00Z"),
      apply: true,
    });
  });

  it("refuses no input, a time it can't read and an unknown flag", () => {
    expect(() => parseCliArgs([])).toThrow("--file");
    expect(() => parseCliArgs(["--file", "a.jsonl", "--since", "someday"])).toThrow("--since");
    expect(() => parseCliArgs(["--file", "a.jsonl", "--send"])).toThrow();
  });
});
