import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { EMPTY_AUDIENCE, type Audience } from "./audience.js";
import { completeFinishedCampaigns, queueDueCampaigns } from "./holidays.service.js";
import type { MediaKind } from "./message-media.js";
import { seedReadyTemplates } from "./ready-templates.fixture.js";
import { readyTemplateName } from "./ready-templates.js";
import { toTemplate } from "./whatsapp-templates.js";

// Hanukkah eve, 4 December 2026, 16:00 in Israel.
const NOW = new Date("2026-12-04T14:00:00Z");
/** The ready templates' sender (MESSAGES_SENDER_NAME). */
const SENDER = "רונית ברש";

let db: TestDb;

async function addCustomer(firstName: string, phone: string | null, optOut = false): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO customers (first_name, last_name, phone, greetings_opt_out) VALUES ($1, 'כהן', $2, $3) RETURNING id",
    [firstName, phone, optOut],
  );
  return rows[0]!.id;
}

async function addCampaign(options: {
  holiday?: string;
  message?: string;
  status?: string;
  sendAt?: Date;
  rate?: [number, number];
  groupIds?: string[];
  /** Its text approved on WhatsApp, as every greeting Ronit approves is. False: no template for it. */
  reviewed?: boolean;
}): Promise<string> {
  const [messages, everyMinutes] = options.rate ?? [50, 10];
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO campaigns (holiday, hebrew_year, eve, send_at, message, audience_kind, audience_group_ids, rate_messages, rate_every_minutes, status)
     VALUES ($8, 5787, '2026-12-04', $1, $2, $3, $4::uuid[], $5, $6, $7)
     RETURNING id`,
    [
      options.sendAt ?? new Date(NOW.getTime() - 60_000),
      options.message ?? "חג אורים שמח {שם פרטי}",
      options.groupIds ? "groups" : "all",
      options.groupIds ?? [],
      messages,
      everyMinutes,
      options.status ?? "scheduled",
      options.holiday ?? "hanukkah",
    ],
  );
  const id = rows[0]!.id;
  if (options.reviewed !== false) {
    const text = options.message ?? "חג אורים שמח {שם פרטי}";
    const { body, tokens } = toTemplate(text);
    await db.query(
      `INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, tokens, status) VALUES ($1, 'he', 'holiday', $2, $3, $4, 'APPROVED')`,
      [`t_${id.replace(/-/g, "")}`, text, body, tokens],
    );
    await db.query("UPDATE campaigns SET template_name = $2 WHERE id = $1", [id, `t_${id.replace(/-/g, "")}`]);
  }
  return id;
}

/** A scheduled custom message as approval leaves it: on the ready template for its wording and file, or on `template`. */
async function addCustomMessage(
  options: { message?: string; isAd?: boolean; audience?: Partial<Audience>; media?: { id: string; kind: MediaKind }; template?: string } = {},
): Promise<string> {
  const message = options.message ?? "{שם פרטי}, נפתחה טיסה חדשה לאומן";
  const isAd = options.isAd ?? true;
  const audience: Audience = { ...EMPTY_AUDIENCE, allCustomers: true, ...options.audience };
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO campaigns (kind, title, message, is_ad, media_id, audience_kind, audience_all_customers, audience_group_ids,
       audience_lead_statuses, audience_customer_ids, audience_lead_ids, send_at, status, template_name)
     VALUES ('custom', 'טיסה חדשה', $1, $2, $3, 'mixed', $4, $5::uuid[], $6::text[], $7::uuid[], $8::uuid[], $9, 'scheduled', $10) RETURNING id`,
    [
      message,
      isAd,
      options.media?.id ?? null,
      audience.allCustomers,
      audience.groupIds,
      audience.leadStatuses,
      audience.customerIds,
      audience.leadIds,
      new Date(NOW.getTime() - 60_000),
      options.template ?? readyTemplateName({ isAd, kind: options.media?.kind ?? null }),
    ],
  );
  return rows[0]!.id;
}

const MEDIA_TYPES: Record<MediaKind, string> = { image: "image/png", video: "video/mp4", document: "application/pdf" };
let mediaCount = 0;
async function addMedia(kind: MediaKind = "image"): Promise<{ id: string; kind: MediaKind }> {
  mediaCount += 1;
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ($1, $2, $3, 'x', 10) RETURNING id",
    [`token-${mediaCount}`, kind, MEDIA_TYPES[kind]],
  );
  return { id: rows[0]!.id, kind };
}

async function messages() {
  const { rows } = await db.query<{ body: string; send_at: Date; status: string }>(
    "SELECT body, send_at, status FROM messages ORDER BY send_at, body",
  );
  return rows;
}

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  // The 5-minute job made the ready templates, and Meta approved them.
  await seedReadyTemplates(db);
});

describe("queueDueCampaigns", () => {
  it("queues one message per recipient, staggered at the campaign's rate", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCustomer("בתיה", "972502222222");
    await addCustomer("גילה", "972503333333");
    const campaignId = await addCampaign({ rate: [2, 10] });

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(3);

    const queued = await messages();
    expect(queued.map((message) => message.body)).toEqual(["חג אורים שמח אביגיל", "חג אורים שמח בתיה", "חג אורים שמח גילה"]);
    expect(queued.map((message) => message.send_at.toISOString())).toEqual([
      "2026-12-04T14:00:00.000Z",
      "2026-12-04T14:00:00.000Z",
      "2026-12-04T14:10:00.000Z",
    ]);
    const { rows } = await db.query("SELECT status FROM campaigns WHERE id = $1", [campaignId]);
    expect(rows).toEqual([{ status: "sending" }]);
  });

  it("queues a campaign only once", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCampaign({});
    await queueDueCampaigns(db, NOW, SENDER);
    expect(await queueDueCampaigns(db, new Date(NOW.getTime() + 60_000), SENDER)).toBe(0);
  });

  it("leaves a campaign that isn't approved or isn't due yet", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCampaign({ status: "awaiting-approval" });
    await addCampaign({ holiday: "tuBishvat", sendAt: new Date(NOW.getTime() + 60_000) });
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(0);
  });

  it("sends to the chosen groups only, naming the group", async () => {
    const inGroup = await addCustomer("אביגיל", "972501111111");
    await addCustomer("בתיה", "972502222222");
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO groups (name, kind, starts_on) VALUES ('אומן · חנוכה', 'flight', '2026-12-06') RETURNING id",
    );
    const groupId = rows[0]!.id;
    await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [groupId, inGroup]);
    await addCampaign({ groupIds: [groupId], message: "{שם פרטי}, נתראה ב{שם הקבוצה}" });

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(1);
    expect((await messages()).map((message) => message.body)).toEqual(["אביגיל, נתראה באומן · חנוכה"]);
  });

  it("skips customers without a phone or who opted out", async () => {
    await addCustomer("אביגיל", null);
    await addCustomer("בתיה", "972502222222", true);
    await addCampaign({});
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(0);
  });

  it("sends each message as the approved template, with its values", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCampaign({});
    await queueDueCampaigns(db, NOW, SENDER);
    const { rows } = await db.query<{ template_language: string; template_params: string[] }>("SELECT template_language, template_params FROM messages");
    expect(rows).toEqual([{ template_language: "he", template_params: ["אביגיל"] }]);
  });

  it("sends nothing whose text WhatsApp hasn't approved, and puts the greeting back to writing", async () => {
    await addCustomer("אביגיל", "972501111111");
    const unreviewed = await addCampaign({ reviewed: false });
    const changed = await addCampaign({ holiday: "tuBishvat" });
    // Its text changed after the review, behind the dashboard's back.
    await db.query("UPDATE campaigns SET message = 'חג אילנות שמח {שם פרטי}!' WHERE id = $1", [changed]);
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(0);
    const { rows } = await db.query<{ id: string; status: string }>("SELECT id, status FROM campaigns ORDER BY id");
    expect(rows.map((row) => row.status)).toEqual(["draft", "draft"]);
    expect(rows.map((row) => row.id).sort()).toEqual([unreviewed, changed].sort());
  });
});

describe("completeFinishedCampaigns", () => {
  it("completes a campaign once nothing is left to send", async () => {
    await addCustomer("אביגיל", "972501111111");
    const campaignId = await addCampaign({});
    await queueDueCampaigns(db, NOW, SENDER);

    expect(await completeFinishedCampaigns(db, NOW)).toBe(0);
    await db.query("UPDATE messages SET status = 'sent'");
    expect(await completeFinishedCampaigns(db, NOW)).toBe(1);
    const { rows } = await db.query("SELECT status FROM campaigns WHERE id = $1", [campaignId]);
    expect(rows).toEqual([{ status: "completed" }]);
  });
});

describe("queueing a custom message", () => {
  it("queues one message per number on the ready template, with the first name, the filled text and the file", async () => {
    await addCustomer("אביגיל", "0501111111");
    // The same number written another way, on a newer card: one message, by the older card's name.
    const newer = await addCustomer("בתיה", "972501111111");
    await db.query("UPDATE customers SET created_at = created_at + interval '1 minute' WHERE id = $1", [newer]);
    await addCustomer("גילה", "972503333333");
    const media = await addMedia("image");
    const id = await addCustomMessage({ media });

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(2);
    const { rows } = await db.query(
      `SELECT kind, dedup_key, to_phone, body, template_name, template_language, template_params, media_id, status, failure
       FROM messages ORDER BY send_at, to_phone`,
    );
    expect(rows).toEqual([
      {
        kind: "custom",
        dedup_key: `custom:${id}:972501111111`,
        to_phone: "972501111111",
        body: "פרסומת\nשלום אביגיל, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:\nאביגיל, נפתחה טיסה חדשה לאומן\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
        template_name: "ready_v1_ad_image",
        template_language: "he",
        template_params: ["אביגיל", "אביגיל, נפתחה טיסה חדשה לאומן"],
        media_id: media.id,
        status: "queued",
        failure: null,
      },
      {
        kind: "custom",
        dedup_key: `custom:${id}:972503333333`,
        to_phone: "972503333333",
        body: "פרסומת\nשלום גילה, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:\nגילה, נפתחה טיסה חדשה לאומן\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
        template_name: "ready_v1_ad_image",
        template_language: "he",
        template_params: ["גילה", "גילה, נפתחה טיסה חדשה לאומן"],
        media_id: media.id,
        status: "queued",
        failure: null,
      },
    ]);
    expect(await queueDueCampaigns(db, new Date(NOW.getTime() + 60_000), SENDER)).toBe(0);
  });

  it("fills the trip's name, and greets someone without a first name with רב when the text doesn't use one", async () => {
    const member = await addCustomer("אביגיל", "972501111111");
    const nameless = await addCustomer(" ", "972502222222");
    await addCustomer("בתיה", "972503333333");
    const { rows } = await db.query<{ id: string }>("INSERT INTO groups (name, kind) VALUES ('אומן ראש השנה', 'flight') RETURNING id");
    for (const customerId of [member, nameless]) {
      await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [rows[0]!.id, customerId]);
    }
    await addCustomMessage({ message: "מחכים לך ב{שם הקבוצה}!", isAd: false, audience: { allCustomers: false, groupIds: [rows[0]!.id] } });

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(2);
    const { rows: queued } = await db.query("SELECT to_phone, body, template_name, template_params FROM messages ORDER BY to_phone");
    expect(queued).toEqual([
      {
        to_phone: "972501111111",
        body: "שלום אביגיל, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:\nמחכים לך באומן ראש השנה!\nלשאלות אפשר להשיב להודעה הזאת.",
        template_name: "ready_v1_plain_text",
        template_params: ["אביגיל", "מחכים לך באומן ראש השנה!"],
      },
      {
        to_phone: "972502222222",
        body: "שלום רב, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:\nמחכים לך באומן ראש השנה!\nלשאלות אפשר להשיב להודעה הזאת.",
        template_name: "ready_v1_plain_text",
        template_params: ["רב", "מחכים לך באומן ראש השנה!"],
      },
    ]);
  });

  it("leaves out someone without a first name when the text uses one", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCustomer(" ", "972502222222");
    await addCustomMessage();
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(1);
    const { rows } = await db.query("SELECT to_phone FROM messages");
    expect(rows).toEqual([{ to_phone: "972501111111" }]);
  });

  it("skips a message that would pass WhatsApp's 1,024 characters, which only a very long name does", async () => {
    await addCustomer("גילה", "972501111111");
    await addCustomer("ש".repeat(60), "972502222222");
    await addCustomer("ש".repeat(70), "972503333333");
    // 800 characters: the most the editor takes.
    await addCustomMessage({ message: `{שם פרטי}, ${"א".repeat(789)}` });

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(3);
    const { rows } = await db.query<{ to_phone: string; body: string; template_params: string[] | null; status: string; failure: string | null }>(
      "SELECT to_phone, body, template_params, status, failure FROM messages ORDER BY to_phone",
    );
    expect(rows.map(({ body, template_params, ...row }) => ({ ...row, length: body.length, params: template_params?.length ?? null }))).toEqual([
      { to_phone: "972501111111", status: "queued", failure: null, length: 902, params: 2 },
      { to_phone: "972502222222", status: "queued", failure: null, length: 1014, params: 2 },
      { to_phone: "972503333333", status: "skipped", failure: "too-long", length: 1034, params: null },
    ]);
  });

  it("sends back to writing a message whose template isn't the approved ready one for its wording and file", async () => {
    await addCustomer("אביגיל", "972501111111");
    // An old message's own template, approved before the ready templates.
    await db.query(
      "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, tokens, status) VALUES ('message_aaaaaa', 'he', 'custom', 'x', 'x', '{}', 'APPROVED')",
    );
    const fine = await addCustomMessage();
    const otherWording = await addCustomMessage({ template: "ready_v1_plain_text" });
    const otherFile = await addCustomMessage({ media: await addMedia("video"), template: "ready_v1_ad_text" });
    const fileGone = await addCustomMessage({ template: "ready_v1_ad_image" });
    const ownTemplate = await addCustomMessage({ template: "message_aaaaaa" });
    // Meta paused the video version after the message was approved.
    const paused = await addCustomMessage({ media: await addMedia("video") });
    await db.query("UPDATE whatsapp_templates SET status = 'PAUSED' WHERE name = 'ready_v1_ad_video'");

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(1);
    const { rows } = await db.query<{ id: string; status: string }>("SELECT id, status FROM campaigns");
    const statusOf = new Map(rows.map((row) => [row.id, row.status]));
    expect(statusOf.get(fine)).toBe("sending");
    for (const id of [otherWording, otherFile, fileGone, ownTemplate, paused]) expect(statusOf.get(id)).toBe("draft");
  });
});

describe("opt-outs and numbers in holiday greetings", () => {
  it("skips numbers on the opt-out list, and writes every number as digits with the country code", async () => {
    await addCustomer("אביגיל", "050-111-1111");
    await addCustomer("בתיה", "972502222222");
    await db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972502222222', 'replied-stop')");
    await addCampaign({});

    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(1);
    const { rows } = await db.query("SELECT to_phone FROM messages");
    expect(rows).toEqual([{ to_phone: "972501111111" }]);
  });

  it("skips a landline card", async () => {
    await addCustomer("אביגיל", "02-1234567");
    await addCampaign({});
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(0);
  });

  it("leaves an opted-out number out of a custom message", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCustomer("בתיה", "972502222222");
    await db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972502222222', 'replied-stop')");
    await addCustomMessage({});
    expect(await queueDueCampaigns(db, NOW, SENDER)).toBe(1);
    const { rows } = await db.query("SELECT to_phone FROM messages");
    expect(rows).toEqual([{ to_phone: "972501111111" }]);
  });
});
