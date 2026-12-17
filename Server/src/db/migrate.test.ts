import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { PGlite, types } from "@electric-sql/pglite";
import type { Db, Queryable } from "../config/pg.js";
import { migrate } from "./migrate.js";
import { MIGRATIONS } from "./migrations/index.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "./test-db.js";

/** A bare PGlite as a Db, for running only some of the migrations. */
function asDb(pg: PGlite): Db {
  const wrap = (q: Pick<PGlite, "query" | "exec">): Queryable => ({
    async query<R>(text: string, values?: unknown[]) {
      return { rows: (await q.query<R>(text, values)).rows };
    },
    async exec(sql: string) {
      await q.exec(sql);
    },
  });
  return { ...wrap(pg), transaction: (fn) => pg.transaction((tx) => fn(wrap(tx))) };
}

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});

describe("migrate", () => {
  it("creates the CRM tables", async () => {
    const { rows } = await db.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
    );
    expect(rows.map((row) => row.table_name)).toEqual([
      "audit_log",
      "birthday_settings",
      "campaigns",
      "customer_notes",
      "customers",
      "group_members",
      "groups",
      "lead_note_mentions",
      "lead_notes",
      "leads",
      "message_media",
      "message_opt_outs",
      "messages",
      "monday_boards",
      "monday_copy_runs",
      "monday_notes",
      "passport_intakes",
      "passports",
      "role_permissions",
      "schema_migrations",
      "security_settings",
      "staff_devices",
      "staff_sessions",
      "staff_sign_in_challenges",
      "staff_users",
      "whatsapp_photos",
      "whatsapp_templates",
      "zernio_webhook_events",
    ]);
  });

  it("applies nothing the second time", async () => {
    expect(await migrate(db)).toEqual([]);
  });

  it("starts with every security switch on and a 30-minute automatic sign-out", async () => {
    const { rows } = await db.query("SELECT two_step_required, mask_passport_numbers, auto_sign_out, auto_sign_out_minutes, passport_access_log FROM security_settings");
    expect(rows).toEqual([
      { two_step_required: true, mask_passport_numbers: true, auto_sign_out: true, auto_sign_out_minutes: 30, passport_access_log: true },
    ]);
  });

  it("keeps staff emails lowercase", async () => {
    await expect(db.query("INSERT INTO staff_users (email, name, role) VALUES ('Ronit@Example.com', 'רונית', 'admin')")).rejects.toThrow();
  });

  it("starts with birthdays off and the after-Shabbat rule", async () => {
    const { rows } = await db.query("SELECT enabled, shabbat_rule, send_time::text AS send_time FROM birthday_settings");
    expect(rows).toEqual([{ enabled: false, shabbat_rule: "after-shabbat", send_time: "09:00:00" }]);
  });

  it("keeps a custom message's fields apart from a holiday greeting's", async () => {
    await db.reset();
    const custom = "INSERT INTO campaigns (kind, title, message, audience_kind";
    await db.query(`${custom}) VALUES ('custom', 'טיסה חדשה', '', 'mixed')`);
    // A custom message needs a title and no holiday; a holiday greeting needs its holiday.
    await expect(db.query("INSERT INTO campaigns (kind, message, audience_kind) VALUES ('custom', '', 'mixed')")).rejects.toThrow();
    await expect(
      db.query(`${custom}, holiday, hebrew_year, eve, send_at) VALUES ('custom', 'x', '', 'mixed', 'purim', 5787, '2027-03-22', now())`),
    ).rejects.toThrow();
    await expect(db.query("INSERT INTO campaigns (message) VALUES ('')")).rejects.toThrow();
    // Once scheduled it needs a time; lead statuses are the board's.
    await expect(db.query(`${custom}, status) VALUES ('custom', 'x', '', 'mixed', 'scheduled')`)).rejects.toThrow();
    await expect(db.query(`${custom}, audience_lead_statuses) VALUES ('custom', 'x', '', 'mixed', '{lost}')`)).rejects.toThrow();
    await db.query(`${custom}, audience_lead_statuses) VALUES ('custom', 'y', '', 'mixed', '{new,talking}')`);
  });

  it("takes message files, opt-outs, custom messages and their templates", async () => {
    await db.reset();
    await db.query("INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ('t1', 'video', 'video/mp4', 'trip.mp4', 10)");
    await expect(
      db.query("INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ('t2', 'image', 'image/gif', 'x.gif', 10)"),
    ).rejects.toThrow();
    await db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972501112233', 'replied-stop')");
    await expect(db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972501112234', 'angry')")).rejects.toThrow();
    await db.query("INSERT INTO messages (kind, dedup_key, to_phone, body, send_at) VALUES ('custom', 'custom:x:972501112233', '972501112233', 'שלום', now())");
    await db.query(
      "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, header_kind, footer) VALUES ('m_1', 'he', 'custom', 'x', 'x', 'video', 'רונית ברש. להסרה השיבו הסר')",
    );
    await expect(
      db.query(`INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, footer) VALUES ('m_2', 'he', 'custom', 'x', 'x', '${"א".repeat(61)}')`),
    ).rejects.toThrow();
  });

  it(
    "clears the waiting board labels when 015 runs on a database with 001–014",
    async () => {
      const pg = await PGlite.create({ parsers: { [types.DATE]: (value: string) => value } });
      const old = asDb(pg);
      try {
        await migrate(old, MIGRATIONS.slice(0, 14));
        await old.query(
          `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, status, source, created_at, updated_at,
                              monday_label_pending, monday_sync_next_at)
           VALUES ('m-1', 'b-1', 'g-1', 'דנה טסט', '972500000101', 'talking', 'instagram', now(), now(), 'בשיחה', now())`,
        );
        expect(await migrate(old, MIGRATIONS.slice(0, 16))).toEqual(["015_crm_owned_leads", "016_lead_earlier_rows"]);
        const { rows } = await old.query(
          "SELECT monday_label_pending, monday_sync_next_at, monday_item_id, phone, earlier_monday_item_ids FROM leads",
        );
        expect(rows).toEqual([
          { monday_label_pending: null, monday_sync_next_at: null, monday_item_id: "m-1", phone: "972500000101", earlier_monday_item_ids: [] },
        ]);
      } finally {
        await pg.close();
      }
    },
    TEST_DB_TIMEOUT_MS,
  );

  it("takes leads with only a phone or only an Instagram id, the new source and the new note kinds", async () => {
    await db.reset();
    const insert = "INSERT INTO leads (name, phone, instagram_id, status, source) VALUES ($1, $2, $3, 'new', $4) RETURNING id";
    const [withPhone] = (await db.query<{ id: string }>(insert, ["דנה טסט", "972500000101", null, "manual"])).rows;
    await db.query(insert, ["test.user1", null, "ig-100", "instagram"]);
    // Neither a phone nor an Instagram id; an Instagram id already on a live lead; an unknown source.
    await expect(db.query(insert, ["אין פרטים", null, null, "manual"])).rejects.toThrow();
    await expect(db.query(insert, ["שוב", null, "ig-100", "instagram"])).rejects.toThrow();
    await expect(db.query(insert, ["מקור", "972500000102", null, "tiktok"])).rejects.toThrow();
    // A removed lead frees her Instagram id.
    await db.query("UPDATE leads SET removed_at = now() WHERE instagram_id = 'ig-100'");
    await db.query(insert, ["test.user1", null, "ig-100", "instagram"]);

    const note = "INSERT INTO lead_notes (lead_id, text, category, call_id) VALUES ($1, $2, $3, $4)";
    await db.query(note, [withPhone.id, "שיחה יוצאת · 4:12", "call", "call-1"]);
    await db.query(note, [withPhone.id, "פנתה שוב דרך האתר", "auto", null]);
    await db.query(note, [withPhone.id, "עוד הערה", "auto", null]);
    // One note per call, and only the five kinds.
    await expect(db.query(note, [withPhone.id, "שיחה נכנסת · 0:30", "call", "call-1"])).rejects.toThrow();
    await expect(db.query(note, [withPhone.id, "x", "summary", null])).rejects.toThrow();
  });

  it("keeps the rows a lead followed before: none to begin with, never null", async () => {
    await db.reset();
    const { rows } = await db.query<{ id: string; earlier_monday_item_ids: string[] }>(
      "INSERT INTO leads (name, phone, status, source) VALUES ('דנה טסט', '972500000101', 'new', 'manual') RETURNING id, earlier_monday_item_ids",
    );
    expect(rows[0].earlier_monday_item_ids).toEqual([]);
    await db.query("UPDATE leads SET earlier_monday_item_ids = '{m-1,m-2}' WHERE id = $1", [rows[0].id]);
    expect((await db.query("SELECT earlier_monday_item_ids FROM leads")).rows).toEqual([{ earlier_monday_item_ids: ["m-1", "m-2"] }]);
    await expect(db.query("UPDATE leads SET earlier_monday_item_ids = NULL")).rejects.toThrow();
  });
  it(
    "puts open custom messages back to writing when 017 runs on a database with 001–016, and asks for a new test of each one",
    async () => {
      const pg = await PGlite.create({ parsers: { [types.DATE]: (value: string) => value } });
      const old = asDb(pg);
      try {
        await migrate(old, MIGRATIONS.slice(0, 16));
        const [office] = (
          await old.query<{ id: string }>("INSERT INTO staff_users (email, name, role) VALUES ('office@example.com', 'משרד', 'office') RETURNING id")
        ).rows;
        await old.query(
          `INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, status)
           VALUES ('message_aaaaaa', 'he', 'custom', 'x', 'x', 'APPROVED'), ('hanukkah_5787_aaaaaa', 'he', 'holiday', 'x', 'x', 'APPROVED')`,
        );
        const past = new Date("2020-01-01T10:00:00Z");
        const future = new Date("2099-01-01T10:00:00Z");
        const edited = new Date("2025-11-20T08:00:00Z");
        const approved = new Date("2025-11-21T08:00:00Z");
        const custom = `INSERT INTO campaigns (kind, title, message, audience_kind, status, template_name, approved_at, approved_by, send_at, updated_at)
                        VALUES ('custom', $1, 'הטיסה זזה ל-10:00', 'mixed', $2, $3, $4, $5, $6, $7)`;
        await old.query(custom, ["draft, time passed", "draft", null, null, null, past, edited]);
        await old.query(custom, ["in review", "in-review", "message_aaaaaa", null, null, null, edited]);
        await old.query(custom, ["awaiting approval", "awaiting-approval", "message_aaaaaa", null, null, future, edited]);
        await old.query(custom, ["scheduled, time passed", "scheduled", "message_aaaaaa", approved, office.id, past, edited]);
        await old.query(custom, ["scheduled", "scheduled", "message_aaaaaa", approved, office.id, future, edited]);
        await old.query(custom, ["sending", "sending", "message_aaaaaa", approved, office.id, past, edited]);
        await old.query(custom, ["completed", "completed", "message_aaaaaa", approved, office.id, past, edited]);
        await old.query(
          `INSERT INTO campaigns (holiday, hebrew_year, eve, send_at, message, status, template_name, approved_at, approved_by, updated_at)
           VALUES ('hanukkah', 5787, '2026-12-04', $1, 'חג שמח', 'scheduled', 'hanukkah_5787_aaaaaa', $2, $3, $4)`,
          [future, approved, office.id, edited],
        );

        expect(await migrate(old, MIGRATIONS.slice(0, 17))).toEqual(["017_ready_templates"]);

        const { rows } = await old.query<{ name: string }>(
          `SELECT COALESCE(title, holiday) AS name, status, template_name, approved_at, approved_by, send_at,
                  CASE WHEN content_at = $1 THEN 'last edit'
                       WHEN content_at > $1 AND content_at = updated_at THEN 'migration'
                       ELSE 'other' END AS content
           FROM campaigns`,
          [edited],
        );
        // Back to writing: no template, no approval, no time that has passed. Its content time is the migration's,
        // so a test sent of its old template never counts for the new wording.
        const back = (sendAt: Date | null) => ({
          status: "draft",
          template_name: null,
          approved_at: null,
          approved_by: null,
          send_at: sendAt,
          content: "migration",
        });
        // Every other message keeps its content time from its last edit.
        const kept = (status: string, template: string, sendAt: Date) => ({
          status,
          template_name: template,
          approved_at: approved,
          approved_by: office.id,
          send_at: sendAt,
          content: "last edit",
        });
        expect(Object.fromEntries(rows.map(({ name, ...row }) => [name, row]))).toEqual({
          "draft, time passed": back(null),
          "in review": back(null),
          "awaiting approval": back(future),
          "scheduled, time passed": back(null),
          scheduled: back(future),
          sending: kept("sending", "message_aaaaaa", past),
          completed: kept("completed", "message_aaaaaa", past),
          hanukkah: kept("scheduled", "hanukkah_5787_aaaaaa", future),
        });
      } finally {
        await pg.close();
      }
    },
    TEST_DB_TIMEOUT_MS,
  );

  it("takes a ready template only with its wording's switch, and gives every message the time its content last changed", async () => {
    await db.reset();
    const template = "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, ready_ad) VALUES ($1, 'he', $2, 'x', 'x', $3)";
    await db.query(template, ["ready_v1_ad_text", "ready", true]);
    await db.query(template, ["ready_v1_plain_text", "ready", false]);
    await db.query(template, ["message_aaaaaa", "custom", null]);
    // A ready template has its switch and no other template has one; the purposes are these four.
    await expect(db.query(template, ["ready_v1_ad_image", "ready", null])).rejects.toThrow();
    await expect(db.query(template, ["message_bbbbbb", "custom", true])).rejects.toThrow();
    await expect(db.query(template, ["other_aaaaaa", "reminder", null])).rejects.toThrow();

    const { rows } = await db.query<{ id: string; content_at: Date | null }>(
      "INSERT INTO campaigns (kind, title, message, audience_kind) VALUES ('custom', 'טיסה חדשה', '', 'mixed') RETURNING id, content_at",
    );
    expect(rows[0]!.content_at).toBeInstanceOf(Date);
    await expect(db.query("UPDATE campaigns SET content_at = NULL WHERE id = $1", [rows[0]!.id])).rejects.toThrow();
  });
});
