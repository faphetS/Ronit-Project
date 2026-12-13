import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { EMPTY_AUDIENCE, type Audience } from "./audience.js";
import { customTemplateText } from "./custom-text.js";
import { completeFinishedCampaigns, queueDueCampaigns } from "./holidays.service.js";
import { toTemplate } from "./whatsapp-templates.js";

// Hanukkah eve, 4 December 2026, 16:00 in Israel.
const NOW = new Date("2026-12-04T14:00:00Z");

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

/** A scheduled custom message, its text approved on WhatsApp (with its file, unless told otherwise). */
async function addCustomMessage(
  options: { message?: string; isAd?: boolean; audience?: Partial<Audience>; mediaId?: string; templateMediaId?: string | null } = {},
): Promise<string> {
  const message = options.message ?? "שלום {שם פרטי}, נפתחה טיסה חדשה";
  const isAd = options.isAd ?? true;
  const audience: Audience = { ...EMPTY_AUDIENCE, allCustomers: true, ...options.audience };
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO campaigns (kind, title, message, is_ad, media_id, audience_kind, audience_all_customers, audience_group_ids,
       audience_lead_statuses, audience_customer_ids, audience_lead_ids, send_at, status)
     VALUES ('custom', 'טיסה חדשה', $1, $2, $3, 'mixed', $4, $5::uuid[], $6::text[], $7::uuid[], $8::uuid[], $9, 'scheduled') RETURNING id`,
    [
      message,
      isAd,
      options.mediaId ?? null,
      audience.allCustomers,
      audience.groupIds,
      audience.leadStatuses,
      audience.customerIds,
      audience.leadIds,
      new Date(NOW.getTime() - 60_000),
    ],
  );
  const id = rows[0]!.id;
  const source = customTemplateText(message, isAd);
  const { body, tokens } = toTemplate(source);
  const name = `m_${id.replace(/-/g, "")}`;
  await db.query(
    "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, tokens, status, header_media_id) VALUES ($1, 'he', 'custom', $2, $3, $4, 'APPROVED', $5)",
    [name, source, body, tokens, options.templateMediaId === undefined ? (options.mediaId ?? null) : options.templateMediaId],
  );
  await db.query("UPDATE campaigns SET template_name = $2 WHERE id = $1", [id, name]);
  return id;
}

let mediaCount = 0;
async function addMedia(): Promise<string> {
  mediaCount += 1;
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ($1, 'image', 'image/png', 'x.png', 10) RETURNING id",
    [`token-${mediaCount}`],
  );
  return rows[0]!.id;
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
});

describe("queueDueCampaigns", () => {
  it("queues one message per recipient, staggered at the campaign's rate", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCustomer("בתיה", "972502222222");
    await addCustomer("גילה", "972503333333");
    const campaignId = await addCampaign({ rate: [2, 10] });

    expect(await queueDueCampaigns(db, NOW)).toBe(3);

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
    await queueDueCampaigns(db, NOW);
    expect(await queueDueCampaigns(db, new Date(NOW.getTime() + 60_000))).toBe(0);
  });

  it("leaves a campaign that isn't approved or isn't due yet", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCampaign({ status: "awaiting-approval" });
    await addCampaign({ holiday: "tuBishvat", sendAt: new Date(NOW.getTime() + 60_000) });
    expect(await queueDueCampaigns(db, NOW)).toBe(0);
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

    expect(await queueDueCampaigns(db, NOW)).toBe(1);
    expect((await messages()).map((message) => message.body)).toEqual(["אביגיל, נתראה באומן · חנוכה"]);
  });

  it("skips customers without a phone or who opted out", async () => {
    await addCustomer("אביגיל", null);
    await addCustomer("בתיה", "972502222222", true);
    await addCampaign({});
    expect(await queueDueCampaigns(db, NOW)).toBe(0);
  });

  it("sends each message as the approved template, with its values", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCampaign({});
    await queueDueCampaigns(db, NOW);
    const { rows } = await db.query<{ template_language: string; template_params: string[] }>("SELECT template_language, template_params FROM messages");
    expect(rows).toEqual([{ template_language: "he", template_params: ["אביגיל"] }]);
  });

  it("sends nothing whose text WhatsApp hasn't approved, and puts the greeting back to writing", async () => {
    await addCustomer("אביגיל", "972501111111");
    const unreviewed = await addCampaign({ reviewed: false });
    const changed = await addCampaign({ holiday: "tuBishvat" });
    // Its text changed after the review, behind the dashboard's back.
    await db.query("UPDATE campaigns SET message = 'חג אילנות שמח {שם פרטי}!' WHERE id = $1", [changed]);
    expect(await queueDueCampaigns(db, NOW)).toBe(0);
    const { rows } = await db.query<{ id: string; status: string }>("SELECT id, status FROM campaigns ORDER BY id");
    expect(rows.map((row) => row.status)).toEqual(["draft", "draft"]);
    expect(rows.map((row) => row.id).sort()).toEqual([unreviewed, changed].sort());
  });
});

describe("completeFinishedCampaigns", () => {
  it("completes a campaign once nothing is left to send", async () => {
    await addCustomer("אביגיל", "972501111111");
    const campaignId = await addCampaign({});
    await queueDueCampaigns(db, NOW);

    expect(await completeFinishedCampaigns(db, NOW)).toBe(0);
    await db.query("UPDATE messages SET status = 'sent'");
    expect(await completeFinishedCampaigns(db, NOW)).toBe(1);
    const { rows } = await db.query("SELECT status FROM campaigns WHERE id = $1", [campaignId]);
    expect(rows).toEqual([{ status: "completed" }]);
  });
});

describe("queueing a custom message", () => {
  it("queues one message per number, as the approved template with its file", async () => {
    await addCustomer("אביגיל", "0501111111");
    // The same number written another way, on a newer card: one message, by the older card's name.
    const newer = await addCustomer("בתיה", "972501111111");
    await db.query("UPDATE customers SET created_at = created_at + interval '1 minute' WHERE id = $1", [newer]);
    await addCustomer("גילה", "972503333333");
    const mediaId = await addMedia();
    const id = await addCustomMessage({ mediaId });

    expect(await queueDueCampaigns(db, NOW)).toBe(2);
    const { rows } = await db.query(
      "SELECT kind, dedup_key, to_phone, body, template_params, media_id, status FROM messages ORDER BY send_at, to_phone",
    );
    expect(rows).toEqual([
      {
        kind: "custom",
        dedup_key: `custom:${id}:972501111111`,
        to_phone: "972501111111",
        body: "פרסומת\nשלום אביגיל, נפתחה טיסה חדשה",
        template_params: ["אביגיל"],
        media_id: mediaId,
        status: "queued",
      },
      {
        kind: "custom",
        dedup_key: `custom:${id}:972503333333`,
        to_phone: "972503333333",
        body: "פרסומת\nשלום גילה, נפתחה טיסה חדשה",
        template_params: ["גילה"],
        media_id: mediaId,
        status: "queued",
      },
    ]);
    expect(await queueDueCampaigns(db, new Date(NOW.getTime() + 60_000))).toBe(0);
  });

  it("fills the trip's name for a message to one trip", async () => {
    const member = await addCustomer("אביגיל", "972501111111");
    await addCustomer("בתיה", "972502222222");
    const { rows } = await db.query<{ id: string }>("INSERT INTO groups (name, kind) VALUES ('אומן ראש השנה', 'flight') RETURNING id");
    await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [rows[0]!.id, member]);
    await addCustomMessage({ message: "שלום {שם פרטי}, מחכים לך ב{שם הקבוצה}!", isAd: false, audience: { allCustomers: false, groupIds: [rows[0]!.id] } });

    await queueDueCampaigns(db, NOW);
    expect((await messages()).map((message) => message.body)).toEqual(["שלום אביגיל, מחכים לך באומן ראש השנה!"]);
  });

  it("sends back to writing a message whose file or advertisement switch no longer matches the reviewed template", async () => {
    await addCustomer("אביגיל", "972501111111");
    const otherFile = await addCustomMessage({ mediaId: await addMedia(), templateMediaId: null });
    const adSwitched = await addCustomMessage({});
    await db.query("UPDATE campaigns SET is_ad = false WHERE id = $1", [adSwitched]);

    expect(await queueDueCampaigns(db, NOW)).toBe(0);
    const { rows } = await db.query<{ status: string }>("SELECT status FROM campaigns WHERE id = ANY($1::uuid[])", [[otherFile, adSwitched]]);
    expect(rows.map((row) => row.status)).toEqual(["draft", "draft"]);
  });
});

describe("opt-outs and numbers in holiday greetings", () => {
  it("skips numbers on the opt-out list, and writes every number as digits with the country code", async () => {
    await addCustomer("אביגיל", "050-111-1111");
    await addCustomer("בתיה", "972502222222");
    await db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972502222222', 'replied-stop')");
    await addCampaign({});

    expect(await queueDueCampaigns(db, NOW)).toBe(1);
    const { rows } = await db.query("SELECT to_phone FROM messages");
    expect(rows).toEqual([{ to_phone: "972501111111" }]);
  });

  it("skips a landline card", async () => {
    await addCustomer("אביגיל", "02-1234567");
    await addCampaign({});
    expect(await queueDueCampaigns(db, NOW)).toBe(0);
  });

  it("leaves an opted-out number out of a custom message", async () => {
    await addCustomer("אביגיל", "972501111111");
    await addCustomer("בתיה", "972502222222");
    await db.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972502222222', 'replied-stop')");
    await addCustomMessage({});
    expect(await queueDueCampaigns(db, NOW)).toBe(1);
    const { rows } = await db.query("SELECT to_phone FROM messages");
    expect(rows).toEqual([{ to_phone: "972501111111" }]);
  });
});
