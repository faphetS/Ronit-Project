import Database from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";

vi.mock("./logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

vi.mock("./env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});

import { applyLeadIntakeSchema, enqueuePendingRecording, getPendingRecordingByCallId } from "./db.js";

function columns(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
}

describe("applyLeadIntakeSchema", () => {
  it("adds lead ids to the Instagram memory and the waiting recordings, and the retry list, safely twice", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE known_senders (id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL, sender_id TEXT NOT NULL,
        sender_username TEXT, monday_item_id TEXT NOT NULL, phone TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(platform, sender_id));
      CREATE TABLE pending_clarifications (id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL, sender_id TEXT NOT NULL,
        monday_item_id TEXT NOT NULL, phone TEXT, reask_count INTEGER NOT NULL DEFAULT 0, stage TEXT NOT NULL DEFAULT 'service',
        trip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(platform, sender_id));
      CREATE TABLE pending_recordings (id INTEGER PRIMARY KEY AUTOINCREMENT, call_id TEXT NOT NULL UNIQUE, item_id TEXT NOT NULL,
        call_time TEXT NOT NULL, summary TEXT, attempt_count INTEGER NOT NULL DEFAULT 0, last_error TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
      INSERT INTO known_senders (platform, sender_id, monday_item_id) VALUES ('instagram', 'ig-100', '5001');
    `);

    applyLeadIntakeSchema(db);
    applyLeadIntakeSchema(db);

    expect(columns(db, "known_senders")).toContain("lead_id");
    expect(columns(db, "pending_clarifications")).toContain("lead_id");
    expect(columns(db, "pending_recordings")).toContain("lead_id");
    expect(db.prepare("SELECT monday_item_id, lead_id FROM known_senders").all()).toEqual([{ monday_item_id: "5001", lead_id: null }]);
    db.prepare("INSERT INTO lead_intake_retry (kind, payload) VALUES ('receive', '{}')").run();
    expect(() => db.prepare("INSERT INTO lead_intake_retry (kind, payload) VALUES ('other', '{}')").run()).toThrow();
    expect(db.prepare("SELECT kind, attempts, gave_up_at, next_attempt_at IS NOT NULL AS due FROM lead_intake_retry").get()).toEqual({
      kind: "receive",
      attempts: 0,
      gave_up_at: null,
      due: 1,
    });
    db.close();
  });
});

describe("enqueuePendingRecording", () => {
  it("keeps the call's lead id, or none while the call waits, with '' in the old board column", () => {
    enqueuePendingRecording("call-1", "lead-1", "2026-12-14T08:00:00Z");
    enqueuePendingRecording("call-2", null, "2026-12-14T08:05:00Z");
    expect(getPendingRecordingByCallId("call-1")).toMatchObject({
      call_id: "call-1",
      item_id: "",
      lead_id: "lead-1",
      call_time: "2026-12-14T08:00:00Z",
      summary: null,
    });
    expect(getPendingRecordingByCallId("call-2")).toMatchObject({ item_id: "", lead_id: null });
  });
});
