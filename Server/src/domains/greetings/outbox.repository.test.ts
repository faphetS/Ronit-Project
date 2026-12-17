import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { claimDueMessages, dropLateBirthdayGreetings, dropLateHolidayGreetings, requeue } from "./outbox.repository.js";
import { seedReadyTemplates } from "./ready-templates.fixture.js";

// Tuesday 8 December 2026, 12:00 in Israel: not a quiet time.
const NOW = new Date("2026-12-08T10:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const open = { quiet: () => false, dailyLimit: 250 };
/** A custom message's two values, as the queue stores them: the first name, and the office's text filled for her. */
const PARAMS = ["שרה", "שלום שרה, נפתחה הרשמה לאומן"];

let db: TestDb;

async function addMessage(
  options: {
    kind?: "holiday" | "birthday" | "custom";
    to?: string;
    sendAt?: Date;
    template?: string;
    status?: string;
    sentAt?: Date;
    providerId?: string;
    mediaId?: string;
    campaignId?: string;
  } = {},
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO messages (kind, dedup_key, to_phone, body, send_at, template_name, template_language, template_params, status, sent_at, provider_message_id, media_id, campaign_id)
     VALUES ($1, $2, $3, 'שלום', $4, $5, $6, $7::text::jsonb, $8, $9, $10, $11, $12) RETURNING id`,
    [
      options.kind ?? "custom",
      randomUUID(),
      options.to ?? "972501111111",
      options.sendAt ?? new Date(NOW.getTime() - MINUTE),
      options.template ?? null,
      options.template ? "he" : null,
      options.template ? JSON.stringify(PARAMS) : null,
      options.status ?? "queued",
      options.sentAt ?? null,
      options.providerId ?? null,
      options.mediaId ?? null,
      options.campaignId ?? null,
    ],
  );
  return rows[0]!.id;
}

async function addCampaign(status: string, sendAt: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO campaigns (holiday, hebrew_year, eve, send_at, message, status) VALUES ('hanukkah', 5787, '2026-12-08', $1, 'x', $2) RETURNING id",
    [sendAt, status],
  );
  return rows[0]!.id;
}

async function statusOf(id: string) {
  const { rows } = await db.query<{ status: string; failure: string | null; send_at: Date }>("SELECT status, failure, send_at FROM messages WHERE id = $1", [id]);
  return rows[0]!;
}

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
});

describe("claimDueMessages", () => {
  it("claims nothing in a quiet time", async () => {
    const id = await addMessage();
    expect(await claimDueMessages(db, NOW, 10, { quiet: () => true, dailyLimit: 250 })).toEqual([]);
    expect((await statusOf(id)).status).toBe("queued");
  });

  it("claims birthdays, then holiday greetings, then custom messages, each in the order they were due", async () => {
    const lateCustom = await addMessage({ kind: "custom", to: "972501111111", sendAt: new Date(NOW.getTime() - 3 * MINUTE) });
    const holiday = await addMessage({ kind: "holiday", to: "972502222222", sendAt: new Date(NOW.getTime() - MINUTE) });
    const birthday = await addMessage({ kind: "birthday", to: "972503333333", sendAt: new Date(NOW.getTime() - 2 * MINUTE) });
    const earlyCustom = await addMessage({ kind: "custom", to: "972504444444", sendAt: new Date(NOW.getTime() - 5 * MINUTE) });

    const claimed = await claimDueMessages(db, NOW, 10, open);
    expect(claimed.map((message) => message.id)).toEqual([birthday, holiday, earlyCustom, lateCustom]);
    expect((await statusOf(holiday)).status).toBe("sending");
  });

  it("holds messages whose template WhatsApp doesn't approve now", async () => {
    await seedReadyTemplates(db);
    await db.query("UPDATE whatsapp_templates SET status = 'PAUSED' WHERE name = 'ready_v1_plain_text'");
    const ok = await addMessage({ template: "ready_v1_ad_text", to: "972501111111" });
    const paused = await addMessage({ template: "ready_v1_plain_text", to: "972502222222" });
    // An old message's own template, deleted since.
    const gone = await addMessage({ template: "message_deleted", to: "972503333333" });

    expect(await claimDueMessages(db, NOW, 10, open)).toEqual([
      {
        id: ok,
        kind: "custom",
        to_phone: "972501111111",
        body: "שלום",
        template: { name: "ready_v1_ad_text", language: "he", params: PARAMS },
        mediaToken: null,
      },
    ]);
    expect((await statusOf(paused)).status).toBe("queued");
    expect((await statusOf(gone)).status).toBe("queued");
  });
  it("keeps to the daily limit, where a number already messaged in the last 24 hours takes no room", async () => {
    // A was messaged an hour ago; B more than a day ago.
    await addMessage({ to: "972501111111", status: "sent", sentAt: new Date(NOW.getTime() - HOUR), providerId: "wamid.a" });
    await addMessage({ to: "972502222222", status: "sent", sentAt: new Date(NOW.getTime() - 25 * HOUR), providerId: "wamid.b" });
    const toA = await addMessage({ to: "972501111111", sendAt: new Date(NOW.getTime() - 4 * MINUTE) });
    const toC = await addMessage({ to: "972503333333", sendAt: new Date(NOW.getTime() - 3 * MINUTE) });
    const toD = await addMessage({ to: "972504444444", sendAt: new Date(NOW.getTime() - 2 * MINUTE) });
    const toAagain = await addMessage({ to: "972501111111", sendAt: new Date(NOW.getTime() - MINUTE) });

    const claimed = await claimDueMessages(db, NOW, 10, { quiet: () => false, dailyLimit: 2 });
    expect(claimed.map((message) => message.id)).toEqual([toA, toC, toAagain]);
    expect((await statusOf(toD)).status).toBe("queued");
  });

  it("counts a message that failed after it went out, and not one refused before it went", async () => {
    await addMessage({ to: "972501111111", status: "failed", sentAt: new Date(NOW.getTime() - HOUR), providerId: "wamid.a" });
    await addMessage({ to: "972502222222", status: "failed" });
    const toB = await addMessage({ to: "972502222222", sendAt: new Date(NOW.getTime() - 2 * MINUTE) });
    const toC = await addMessage({ to: "972503333333", sendAt: new Date(NOW.getTime() - MINUTE) });

    const claimed = await claimDueMessages(db, NOW, 10, { quiet: () => false, dailyLimit: 2 });
    expect(claimed.map((message) => message.id)).toEqual([toB]);
    expect((await statusOf(toC)).status).toBe("queued");
  });

  it("doesn't claim a message whose campaign was stopped", async () => {
    const campaignId = await addCampaign("stopped", "2026-12-08T09:00:00Z");
    const id = await addMessage({ campaignId });
    expect(await claimDueMessages(db, NOW, 10, open)).toEqual([]);
    expect((await statusOf(id)).status).toBe("queued");
  });

  it("counts a number being sent right now in the daily window", async () => {
    await addMessage({ to: "972501111111", status: "sending" });
    const toB = await addMessage({ to: "972502222222" });
    expect(await claimDueMessages(db, NOW, 10, { quiet: () => false, dailyLimit: 1 })).toEqual([]);
    expect((await statusOf(toB)).status).toBe("queued");
  });

  it("gives the token of a custom message's file", async () => {
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ('tok-1', 'video', 'video/mp4', 'trip.mp4', 10) RETURNING id",
    );
    await addMessage({ mediaId: rows[0]!.id });
    expect((await claimDueMessages(db, NOW, 10, open))[0]!.mediaToken).toBe("tok-1");
  });
});

describe("requeue", () => {
  it("puts a message back in the queue for later", async () => {
    const id = await addMessage();
    await claimDueMessages(db, NOW, 10, open);
    const later = new Date(NOW.getTime() + 10 * MINUTE);
    await requeue(db, id, later, "zernio:rate-limited");
    expect(await statusOf(id)).toEqual({ status: "queued", failure: "zernio:rate-limited", send_at: later });
    expect(await claimDueMessages(db, NOW, 10, open)).toEqual([]);
    expect(await claimDueMessages(db, later, 10, open)).toHaveLength(1);
  });
});

describe("requeue after a stop", () => {
  it("skips a message whose campaign was stopped while it was being sent", async () => {
    const campaignId = await addCampaign("sending", "2026-12-08T09:00:00Z");
    const id = await addMessage({ campaignId });
    expect(await claimDueMessages(db, NOW, 10, open)).toHaveLength(1);
    await db.query("UPDATE campaigns SET status = 'stopped' WHERE id = $1", [campaignId]);
    const later = new Date(NOW.getTime() + 10 * MINUTE);
    await requeue(db, id, later, "zernio:rate-limited");
    expect(await statusOf(id)).toMatchObject({ status: "skipped", failure: "stopped" });
    expect(await claimDueMessages(db, new Date(later.getTime() + HOUR), 10, open)).toEqual([]);
  });
});

describe("dropLateHolidayGreetings", () => {
  it("drops holiday greetings still queued after their day, and nothing else", async () => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO campaigns (holiday, hebrew_year, eve, send_at, message, status) VALUES
         ('hanukkah', 5787, '2026-12-04', '2026-12-04T10:00:00Z', 'x', 'sending'),
         ('tuBishvat', 5787, '2026-12-08', '2026-12-08T10:00:00Z', 'x', 'sending')
       RETURNING id`,
    );
    const late = await addMessage({ kind: "holiday", campaignId: rows[0]!.id, to: "972501111111" });
    const today = await addMessage({ kind: "holiday", campaignId: rows[1]!.id, to: "972502222222" });
    const custom = await addMessage({ kind: "custom", to: "972503333333", sendAt: new Date("2026-12-04T10:00:00Z") });

    expect(await dropLateHolidayGreetings(db, NOW)).toBe(1);
    expect(await statusOf(late)).toMatchObject({ status: "skipped", failure: "too-late" });
    expect((await statusOf(today)).status).toBe("queued");
    expect((await statusOf(custom)).status).toBe("queued");
  });

  it("keeps to Israel's day: a campaign at 00:30 Israel time on the 8th isn't late on the 8th", async () => {
    const campaignId = await addCampaign("sending", "2026-12-07T22:30:00Z");
    const id = await addMessage({ kind: "holiday", campaignId });
    expect(await dropLateHolidayGreetings(db, NOW)).toBe(0);
    expect((await statusOf(id)).status).toBe("queued");
  });
});

describe("dropLateBirthdayGreetings", () => {
  it("drops birthday greetings still queued after their day, and nothing else", async () => {
    const late = await addMessage({ kind: "birthday", to: "972501111111", sendAt: new Date("2026-12-07T07:00:00Z") });
    const today = await addMessage({ kind: "birthday", to: "972502222222", sendAt: new Date("2026-12-08T07:00:00Z") });
    const custom = await addMessage({ kind: "custom", to: "972503333333", sendAt: new Date("2026-12-07T07:00:00Z") });

    expect(await dropLateBirthdayGreetings(db, NOW)).toBe(1);
    expect(await statusOf(late)).toMatchObject({ status: "skipped", failure: "too-late" });
    expect((await statusOf(today)).status).toBe("queued");
    expect((await statusOf(custom)).status).toBe("queued");
  });

  it("keeps to Israel's day: a greeting due at 00:30 Israel time on the 8th isn't late on the 8th", async () => {
    const id = await addMessage({ kind: "birthday", sendAt: new Date("2026-12-07T22:30:00Z") });
    expect(await dropLateBirthdayGreetings(db, NOW)).toBe(0);
    expect((await statusOf(id)).status).toBe("queued");
  });

  it("drops one a quiet time put back in the queue, once its day is over", async () => {
    // Due Friday 11 December at 09:00, claimed at 12:59 and put back as the quiet time began.
    const id = await addMessage({ kind: "birthday", sendAt: new Date("2026-12-11T07:00:00Z") });
    await requeue(db, id, new Date("2026-12-11T10:59:00Z"), "quiet-time");
    expect(await dropLateBirthdayGreetings(db, new Date("2026-12-11T21:59:00Z"))).toBe(0);
    // Saturday 21:00, as Shabbat ends: the birthday is over.
    expect(await dropLateBirthdayGreetings(db, new Date("2026-12-12T19:00:00Z"))).toBe(1);
    expect(await statusOf(id)).toMatchObject({ status: "skipped", failure: "too-late" });
  });
});
