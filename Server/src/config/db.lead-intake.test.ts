import Database from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";

vi.mock("./logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

vi.mock("./env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});

import { applyLeadIntakeSchema, getDb } from "./db.js";

function columns(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
}

describe("applyLeadIntakeSchema", () => {
  it("adds the CRM intake's retry list, safely twice, and leaves the Instagram memory keyed by Monday rows", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE known_senders (id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL, sender_id TEXT NOT NULL,
        sender_username TEXT, monday_item_id TEXT NOT NULL, phone TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(platform, sender_id));
      INSERT INTO known_senders (platform, sender_id, monday_item_id) VALUES ('instagram', 'ig-100', '5001');
    `);
    const before = columns(db, "known_senders");

    applyLeadIntakeSchema(db);
    applyLeadIntakeSchema(db);

    expect(columns(db, "known_senders")).toEqual(before);
    expect(db.prepare("SELECT sender_id, monday_item_id FROM known_senders").all()).toEqual([{ sender_id: "ig-100", monday_item_id: "5001" }]);
    for (const kind of ["call", "summary", "no-summary"]) db.prepare("INSERT INTO lead_intake_retry (kind, payload) VALUES (?, '{}')").run(kind);
    db.prepare("DELETE FROM lead_intake_retry").run();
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

  it("is part of the server's own database", () => {
    expect(columns(getDb(), "lead_intake_retry")).toEqual([
      "id",
      "kind",
      "payload",
      "attempts",
      "next_attempt_at",
      "last_error",
      "created_at",
      "gave_up_at",
    ]);
    for (const table of ["known_senders", "pending_clarifications", "pending_recordings"]) {
      expect(columns(getDb(), table)).not.toContain("lead_id");
    }
  });
});
