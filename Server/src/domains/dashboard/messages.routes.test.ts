import { createHmac, randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import express from "express";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { globalErrorHandler } from "../../lib/errors.js";
import { hashToken, newToken } from "../../lib/tokens.js";
import { SESSION_COOKIE } from "../auth/auth.cookies.js";
import type { AuthDeps, Role } from "../auth/auth.service.js";
import { ZernioError, type TemplateDraft, type TemplateSend, type TemplateStatus, type ZernioClient } from "../greetings/zernio.client.js";
import { adFooter } from "../greetings/custom-text.js";
import { zernioChannel } from "../greetings/greetings.channels.js";
import { runGreetingsTick } from "../greetings/greetings.cron.js";
import { optIn, optOut } from "../greetings/opt-outs.js";
import type { SenderDeps } from "../greetings/outbox.sender.js";
import { seedReadyTemplates } from "../greetings/ready-templates.fixture.js";
import { READY_VARIANTS, readyTemplateName } from "../greetings/ready-templates.js";
import { applyTemplateStatus, refreshWaitingTemplates } from "../greetings/whatsapp-templates.js";
import { createZernioWebhookRouter } from "../greetings/zernio.webhook.js";
import { createDashboardRouter, type DashboardOptions } from "./dashboard.routes.js";

/**
 * Custom messages through the dashboard's routes, against the test database, a fake Zernio and a
 * temporary folder for files. Nothing is sent anywhere.
 */

const DASHBOARD = "https://app.example.com";
const API = "/api/dashboard";
const MEDIA_URL = "https://srv.example.com/api/media";

let db: TestDb;
let clock: Date;
let mediaDir: string;
let item = 0;

const authDeps = (): AuthDeps => ({
  db,
  secretKey: Buffer.alloc(32, 9),
  dashboardUrl: DASHBOARD,
  google: {
    authorizeUrl: () => "https://accounts.example/auth",
    exchange: async () => {
      throw new Error("not used");
    },
    verifyCredential: async () => {
      throw new Error("not used");
    },
  },
  mailer: { async send() {} },
  now: () => clock,
});

interface FakeZernio extends ZernioClient {
  templates: Map<string, TemplateDraft & { status: TemplateStatus }>;
  sent: TemplateSend[];
}

function fakeZernio(): FakeZernio {
  const templates = new Map<string, TemplateDraft & { status: TemplateStatus }>();
  const sent: TemplateSend[] = [];
  return {
    templates,
    sent,
    async createTemplate(template) {
      templates.set(template.name, { ...template, status: "PENDING" });
      return { status: "PENDING" };
    },
    async templateStatus(name) {
      return templates.get(name)?.status ?? null;
    },
    async deleteTemplate(name) {
      templates.delete(name);
    },
    async sendTemplate(message) {
      sent.push(message);
      return { messageId: `wamid.${sent.length}` };
    },
  };
}

let zernio: FakeZernio;
let connected: ZernioClient | null;
let filesUrl: string | undefined;

const notUsed = () => {
  throw new Error("not used");
};

function app() {
  const options: DashboardOptions = {
    copy: { enabled: false, deps: notUsed },
    whatsapp: { zernio: () => connected, sending: () => true, isAllowed: () => true, language: "he" },
    messages: { dailyLimit: 250, mediaDir, mediaPublicUrl: filesUrl, senderName: "רונית ברש" },
  };
  const server = express();
  server.use(express.json());
  server.use(cookieParser());
  server.use(API, createDashboardRouter(async () => authDeps(), options));
  server.use(globalErrorHandler);
  return server;
}

interface Person {
  id: string;
  cookie: string;
}

async function signedIn(name: string, role: Role): Promise<Person> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO staff_users (email, name, role, passport_access, google_sub, last_sign_in_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [`${name}@example.com`, name, role, role !== "sales", `sub-${name}`, clock],
  );
  const token = newToken();
  await db.query(
    "INSERT INTO staff_sessions (user_id, token_hash, remember, created_at, last_seen_at, expires_at) VALUES ($1, $2, false, $3, $3, $4)",
    [rows[0]!.id, hashToken(token), clock, new Date(clock.getTime() + 12 * 3_600_000)],
  );
  return { id: rows[0]!.id, cookie: `${SESSION_COOKIE}=${token}` };
}

const get = (who: Person, url: string) => request(app()).get(`${API}${url}`).set("Cookie", who.cookie);
const post = (who: Person, url: string, body: object = {}) =>
  request(app()).post(`${API}${url}`).set("Cookie", who.cookie).set("Origin", DASHBOARD).send(body);
const upload = (who: Person, id: string, bytes: Buffer, type: string, name = "flyer.png") =>
  request(app())
    .post(`${API}/messages/${id}/media`)
    .set("Cookie", who.cookie)
    .set("Origin", DASHBOARD)
    .set("Content-Type", type)
    .set("X-File-Name", encodeURIComponent(name))
    .send(bytes);

async function customer(firstName: string, phone: string | null): Promise<string> {
  const { rows } = await db.query<{ id: string }>("INSERT INTO customers (first_name, last_name, phone) VALUES ($1, 'כהן', $2) RETURNING id", [
    firstName,
    phone,
  ]);
  return rows[0]!.id;
}

async function lead(name: string, phone: string, status: string): Promise<string> {
  item += 1;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, status, source, created_at, updated_at)
     VALUES ($1, 'b1', 'g1', $2, $3, $4, 'landing-page', $5, $5) RETURNING id`,
    [`item-${item}`, name, phone, status, `2026-11-${String(item).padStart(2, "0")}T10:00:00Z`],
  );
  return rows[0]!.id;
}

async function group(name: string, members: string[]): Promise<string> {
  const { rows } = await db.query<{ id: string }>("INSERT INTO groups (name, kind) VALUES ($1, 'flight') RETURNING id", [name]);
  for (const id of members) await db.query("INSERT INTO group_members (group_id, customer_id) VALUES ($1, $2)", [rows[0]!.id, id]);
  return rows[0]!.id;
}

const NOBODY = { allCustomers: false, groupIds: [], leadStatuses: [], customerIds: [], leadIds: [] };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 1)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(100, 1)]);

let ronit: Person;
let shira: Person;
let moran: Person;
let sara: string;
let dana: string;
let uman: string;
let avi: string;

beforeAll(async () => {
  db = await createTestDb();
  mediaDir = await mkdtemp(path.join(tmpdir(), "message-media-"));
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
  await rm(mediaDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.reset();
  await rm(mediaDir, { recursive: true, force: true });
  await mkdir(mediaDir, { recursive: true });
  item = 0;
  // A Tuesday, noon in Israel: not a quiet time.
  clock = new Date("2026-12-08T10:00:00Z");
  filesUrl = MEDIA_URL;
  zernio = fakeZernio();
  connected = zernio;
  ronit = await signedIn("ronit", "admin");
  shira = await signedIn("shira", "office");
  moran = await signedIn("moran", "sales");
  sara = await customer("שרה", "0501111111");
  dana = await customer("דנה", "0502222222");
  await customer("משה", null);
  uman = await group("טיסה לאומן", [dana]);
  avi = await lead("אבי לוי", "0505555555", "new");
});

describe("writing a custom message", () => {
  it("starts a draft, saves each part, and counts who it would go to", async () => {
    const draft = (await post(shira, "/messages", { title: "  טיסה חדשה לאומן  " }).expect(201)).body.data;
    expect(draft).toMatchObject({
      title: "טיסה חדשה לאומן",
      status: "draft",
      stage: "write",
      message: "",
      isAd: true,
      media: null,
      audience: { ...NOBODY, groups: [] },
      picked: { customers: [], leads: [] },
      sendAt: null,
      quietUntil: null,
      count: { recipients: 0, leftOut: { noPhone: 0, optedOut: 0, noFirstName: 0, duplicates: 0 } },
      rate: { messages: 50, everyMinutes: 10 },
      dailyLimit: 250,
      estimatedDays: 0,
      template: null,
      stats: null,
      savedByUserId: shira.id,
      testedByYou: false,
      filesReady: true,
    });

    const saved = (
      await post(ronit, `/messages/${draft.id}`, {
        message: "שלום {שם פרטי}, נפתחה הרשמה!",
        audience: { ...NOBODY, groupIds: [uman], leadStatuses: ["new"], customerIds: [sara] },
        sendAt: "2026-12-09T08:00:00.000Z",
      }).expect(200)
    ).body.data;
    // Dana (the trip), Sara (picked by hand) and Avi (a new lead): one message each.
    expect(saved).toMatchObject({
      message: "שלום {שם פרטי}, נפתחה הרשמה!",
      audience: { groupIds: [uman], groups: [{ id: uman, name: "טיסה לאומן" }], leadStatuses: ["new"], customerIds: [sara], leadIds: [] },
      picked: { customers: [{ id: sara, name: "שרה כהן", phone: "0501111111" }], leads: [] },
      sendAt: "2026-12-09T08:00:00.000Z",
      count: { recipients: 3, leftOut: { noPhone: 0, optedOut: 0, noFirstName: 0, duplicates: 0 } },
      estimatedDays: 1,
      groupNameAllowed: false,
      savedByUserId: ronit.id,
    });

    // The editor's live count, for an audience that isn't saved yet.
    const count = (await post(shira, "/messages/audience-count", { audience: { ...NOBODY, allCustomers: true }, message: "שלום {שם פרטי}" }).expect(200))
      .body.data;
    expect(count).toEqual({ recipients: 2, leftOut: { noPhone: 1, optedOut: 0, noFirstName: 0, duplicates: 0 } });

    const list = (await get(shira, "/messages").expect(200)).body.data;
    expect(list).toEqual([expect.objectContaining({ id: draft.id, title: "טיסה חדשה לאומן", status: "draft", stage: "write", stats: null })]);
  });

  it("refuses a time that has passed, and says when a quiet time ends", async () => {
    const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
    expect((await post(shira, `/messages/${id}`, { sendAt: "2026-12-08T09:59:00.000Z" }).expect(400)).body.code).toBe("SEND_TIME_PASSED");
    // Friday 14:00 in Israel is Shabbat's quiet time: sending starts on Saturday at 21:00.
    const friday = (await post(shira, `/messages/${id}`, { sendAt: "2026-12-11T12:00:00.000Z" }).expect(200)).body.data;
    expect(friday).toMatchObject({ sendAt: "2026-12-11T12:00:00.000Z", quietUntil: "2026-12-12T19:00:00.000Z" });
    // Back to "as soon as it's approved".
    expect((await post(shira, `/messages/${id}`, { sendAt: null }).expect(200)).body.data).toMatchObject({ sendAt: null, quietUntil: null });
  });

  it("sends a new text back to writing, and new people or a new time back to approval", async () => {
    const { id } = (await post(shira, "/messages", { title: "עדכון טיסה" }).expect(201)).body.data;
    const toTrip = (
      await post(shira, `/messages/${id}`, { message: "שלום ל{שם הקבוצה}, הטיסה זזה", isAd: false, audience: { ...NOBODY, groupIds: [uman] } }).expect(200)
    ).body.data;
    expect(toTrip).toMatchObject({ isAd: false, groupNameAllowed: true });

    // As if WhatsApp had approved it and Ronit had approved the send (Task 13 does it for real).
    const approve = () =>
      db.query("UPDATE campaigns SET status = 'scheduled', send_at = $2, approved_at = $2, approved_by = $3 WHERE id = $1", [
        id,
        new Date("2026-12-09T08:00:00Z"),
        ronit.id,
      ]);
    await approve();
    // The title is the office's own: changing it changes nothing else.
    expect((await post(shira, `/messages/${id}`, { title: "עדכון טיסה 2" }).expect(200)).body.data).toMatchObject({ status: "scheduled" });
    const moved = (await post(shira, `/messages/${id}`, { sendAt: "2026-12-10T08:00:00.000Z" }).expect(200)).body.data;
    expect(moved).toMatchObject({ status: "awaiting-approval", stage: "approve", approvedAt: null, sendAt: "2026-12-10T08:00:00.000Z" });

    // The group's name is filled only for one trip: once WhatsApp has the text, the audience stays one trip.
    const everyone = { ...NOBODY, allCustomers: true };
    expect((await post(shira, `/messages/${id}`, { audience: everyone }).expect(400)).body.code).toBe("PLACEHOLDER_NOT_ALLOWED");
    // A new text goes back to writing, and then the audience can change with it.
    const rewritten = (await post(shira, `/messages/${id}`, { isAd: true, audience: everyone }).expect(200)).body.data;
    expect(rewritten).toMatchObject({ status: "draft", stage: "write", isAd: true, template: null, approvedAt: null });
  });

  it("shows and changes people only for roles that see them, and is closed to roles without greetings", async () => {
    expect((await get(moran, "/messages").expect(403)).body.code).toBe("NO_ACCESS");
    expect((await post(moran, "/messages", { title: "x" }).expect(403)).body.code).toBe("NO_ACCESS");

    // An admin took customers and leads away from the office role.
    await db.query("UPDATE role_permissions SET access = 'none' WHERE role = 'office' AND area IN ('customers', 'leads')");
    expect((await post(shira, "/messages", { title: "x", leadIds: [avi] }).expect(403)).body.code).toBe("NO_ACCESS");
    const { id } = (await post(ronit, "/messages", { title: "לנוסעים", customerIds: [sara], leadIds: [avi] }).expect(201)).body.data;
    expect((await get(shira, `/messages/${id}`).expect(200)).body.data.picked).toEqual({ customers: null, leads: null });
    // The people as they are can be saved with a new group; adding or taking away a person can't.
    const same = { ...NOBODY, customerIds: [sara], leadIds: [avi] };
    await post(shira, `/messages/${id}`, { audience: { ...same, groupIds: [uman] } }).expect(200);
    expect((await post(shira, `/messages/${id}`, { audience: { ...same, customerIds: [] } }).expect(403)).body.code).toBe("NO_ACCESS");
    expect((await post(shira, `/messages/${id}`, { audience: { ...same, leadIds: [] } }).expect(403)).body.code).toBe("NO_ACCESS");
    // Someone who doesn't exist is not found.
    expect((await post(ronit, `/messages/${id}`, { audience: { ...same, customerIds: [sara, avi] } }).expect(404)).body.code).toBe("NOT_FOUND");
  });

  it("frames the text in the chosen wording: an advertisement, or a plain update", async () => {
    const draft = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
    // Deprecated: the dashboard before the ready templates reads it. The new one reads the frame only.
    expect(draft.ad).toEqual({ firstLine: "פרסומת", footer: adFooter("רונית ברש") });
    expect(draft.ad).toEqual({ firstLine: "פרסומת", footer: "רונית ברש. להסרה השיבו הסר" });
    expect(draft.frame).toEqual({
      before: "פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:",
      after: "לפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
      footer: "רונית ברש. להסרה השיבו הסר",
    });
    const plain = (await post(shira, `/messages/${draft.id}`, { isAd: false }).expect(200)).body.data;
    expect(plain.frame).toEqual({
      before: "שלום {שם פרטי}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:",
      after: "לשאלות אפשר להשיב להודעה הזאת.",
      footer: null,
    });
  });

  it("takes up to 800 characters of text, in the editor and in its live count", async () => {
    const { id } = (await post(shira, "/messages", { title: "הודעה ארוכה" }).expect(201)).body.data;
    expect((await post(shira, `/messages/${id}`, { message: "א".repeat(800) }).expect(200)).body.data.message).toHaveLength(800);
    expect((await post(shira, `/messages/${id}`, { message: "א".repeat(801) }).expect(400)).body.code).toBe("VALIDATION_ERROR");
    const count = await post(shira, "/messages/audience-count", { audience: { ...NOBODY, allCustomers: true }, message: "א".repeat(801) }).expect(400);
    expect(count.body.code).toBe("VALIDATION_ERROR");
  });

  it("records when the text, the advertisement switch or the file last changed", async () => {
    const contentAt = async (id: string) =>
      (await db.query<{ content_at: Date }>("SELECT content_at FROM campaigns WHERE id = $1", [id])).rows[0]!.content_at.toISOString();
    const later = () => {
      clock = new Date(clock.getTime() + 60_000);
    };
    const created = clock.toISOString();
    const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
    expect(await contentAt(id)).toBe(created);

    // The title, the people and the time aren't what WhatsApp gets.
    later();
    await post(shira, `/messages/${id}`, { title: "עדכון 2", audience: { ...NOBODY, customerIds: [sara] }, sendAt: "2026-12-09T08:00:00.000Z" }).expect(200);
    expect(await contentAt(id)).toBe(created);

    // The text, the switch, a new file and taking the file off are.
    for (const change of [{ message: "הטיסה זזה ל-10:00" }, { isAd: false }]) {
      later();
      await post(shira, `/messages/${id}`, change).expect(200);
      expect(await contentAt(id)).toBe(clock.toISOString());
    }
    later();
    await upload(shira, id, PNG, "image/png").expect(200);
    expect(await contentAt(id)).toBe(clock.toISOString());
    later();
    await post(shira, `/messages/${id}`, { removeMedia: true }).expect(200);
    expect(await contentAt(id)).toBe(clock.toISOString());
  });

  it("counts a test toward approval only when it went after the text, the switch or the file last changed", async () => {
    const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
    await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון" }).expect(200);
    const testedByYou = async (who: Person) => (await get(who, `/messages/${id}`).expect(200)).body.data.testedByYou;
    // A test that reached Ronit a minute later ("sending a custom message" sends them for real).
    clock = new Date(clock.getTime() + 60_000);
    await db.query("UPDATE campaigns SET last_test_at = $2, last_test_by = $3 WHERE id = $1", [id, clock, ronit.id]);
    expect(await testedByYou(ronit)).toBe(true);
    expect(await testedByYou(shira)).toBe(false);

    // New people or a new time keep it; a new text doesn't.
    clock = new Date(clock.getTime() + 60_000);
    await post(ronit, `/messages/${id}`, { audience: { ...NOBODY, customerIds: [sara] }, sendAt: "2026-12-09T08:00:00.000Z" }).expect(200);
    expect(await testedByYou(ronit)).toBe(true);
    await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון חדש" }).expect(200);
    expect(await testedByYou(ronit)).toBe(false);
  });

  it("takes a test back when a change saved with an earlier clock lands after it", async () => {
    const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
    await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון" }).expect(200);
    const testedByYou = async () => (await get(ronit, `/messages/${id}`).expect(200)).body.data.testedByYou;
    // A test claimed a minute after the edit's own clock, while the edit was still being saved.
    const claimedLater = () =>
      db.query("UPDATE campaigns SET last_test_at = $2, last_test_by = $3 WHERE id = $1", [id, new Date(clock.getTime() + 60_000), ronit.id]);

    await claimedLater();
    expect(await testedByYou()).toBe(true);
    await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון חדש" }).expect(200);
    expect(await testedByYou()).toBe(false);
    // The cooldown still sees when the last test went.
    const { rows } = await db.query<{ last_test_at: Date | null; last_test_by: string | null }>("SELECT last_test_at, last_test_by FROM campaigns WHERE id = $1", [id]);
    expect(rows[0]).toEqual({ last_test_at: new Date(clock.getTime() + 60_000), last_test_by: null });

    await claimedLater();
    expect(await testedByYou()).toBe(true);
    await upload(ronit, id, PNG, "image/png").expect(200);
    expect(await testedByYou()).toBe(false);
  });

  it("counts a test sent at exactly the moment the content last changed", async () => {
    const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
    await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון" }).expect(200);
    await db.query("UPDATE campaigns SET last_test_at = content_at, last_test_by = $2 WHERE id = $1", [id, ronit.id]);
    expect((await get(ronit, `/messages/${id}`).expect(200)).body.data.testedByYou).toBe(true);
  });
});

describe("a message's file", () => {
  it("takes one picture, video or PDF, checks it, replaces it and removes it", async () => {
    const { id } = (await post(shira, "/messages", { title: "פלייר" }).expect(201)).body.data;
    const first = (await upload(shira, id, PNG, "image/png", "פלייר חנוכה.png").expect(200)).body.data;
    expect(first.media).toMatchObject({ kind: "image", type: "image/png", fileName: "פלייר חנוכה.png", sizeBytes: PNG.length });
    expect(await readdir(mediaDir)).toEqual([first.media.id]);
    // The editor's preview reads it back, signed in.
    const served = await get(shira, `/messages/${id}/media`).expect(200);
    expect(served.headers["content-type"]).toBe("image/png");
    expect(served.headers["cache-control"]).toBe("private, no-store");

    // A new file replaces the old one, which is removed.
    const second = (await upload(shira, id, PDF, "application/pdf", "תוכנית הטיול.pdf").expect(200)).body.data;
    expect(second.media).toMatchObject({ kind: "document", type: "application/pdf", fileName: "תוכנית הטיול.pdf" });
    expect(await readdir(mediaDir)).toEqual([second.media.id]);

    // Checked by its first bytes and its size, whatever it says it is.
    expect((await upload(shira, id, PNG, "image/gif").expect(415)).body.code).toBe("UNSUPPORTED_FILE");
    expect((await upload(shira, id, Buffer.alloc(0), "image/png").expect(400)).body.code).toBe("EMPTY_FILE");
    expect((await upload(shira, id, PDF, "image/png").expect(400)).body.code).toBe("FILE_NOT_WHAT_IT_SAYS");
    const bigPicture = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    expect((await upload(shira, id, bigPicture, "image/png").expect(413)).body.code).toBe("FILE_TOO_LARGE");
    const hugeVideo = Buffer.alloc(16 * 1024 * 1024 + 1);
    expect((await upload(shira, id, hugeVideo, "video/mp4").expect(413)).body.code).toBe("FILE_TOO_LARGE");
    expect(await readdir(mediaDir)).toEqual([second.media.id]);

    const removed = (await post(shira, `/messages/${id}`, { removeMedia: true }).expect(200)).body.data;
    expect(removed.media).toBeNull();
    expect(await readdir(mediaDir)).toEqual([]);
    await get(shira, `/messages/${id}/media`).expect(404);
  });

  it("can't be attached without a public address for files, and the screens are told", async () => {
    expect((await get(shira, "/greetings/whatsapp").expect(200)).body.data).toEqual({ connected: true, sending: true, dailyLimit: 250, filesReady: true });
    filesUrl = undefined;
    const { id } = (await post(shira, "/messages", { title: "בלי קבצים" }).expect(201)).body.data;
    expect((await get(shira, `/messages/${id}`).expect(200)).body.data.filesReady).toBe(false);
    expect((await upload(shira, id, PNG, "image/png").expect(503)).body.code).toBe("FILES_OFF");
    expect((await get(shira, "/greetings/whatsapp").expect(200)).body.data).toMatchObject({ filesReady: false });
    expect(await readdir(mediaDir)).toEqual([]);
  });
});

describe("deleting and locking", () => {
  it("deletes a message that isn't approved, with its file, and logs it by title", async () => {
    const { id } = (await post(shira, "/messages", { title: "טיוטה" }).expect(201)).body.data;
    await upload(shira, id, PNG, "image/png").expect(200);
    expect((await post(shira, `/messages/${id}/delete`).expect(200)).body.data).toEqual({ deleted: true });
    await get(shira, `/messages/${id}`).expect(404);
    expect(await readdir(mediaDir)).toEqual([]);
    const { rows } = await db.query<{ by_user_id: string; campaign_id: string | null; details: object }>(
      "SELECT by_user_id, campaign_id, details FROM audit_log WHERE action = 'message-delete'",
    );
    expect(rows).toEqual([{ by_user_id: shira.id, campaign_id: null, details: { title: "טיוטה" } }]);
  });

  it("keeps an approved message from being deleted, and a started one from changing", async () => {
    const later = (await post(shira, "/messages", { title: "מתוזמנת" }).expect(201)).body.data.id;
    await db.query("UPDATE campaigns SET status = 'scheduled', send_at = $2 WHERE id = $1", [later, new Date("2026-12-09T08:00:00Z")]);
    expect((await post(shira, `/messages/${later}/delete`).expect(409)).body.code).toBe("CANT_DELETE");

    const going = (await post(shira, "/messages", { title: "יוצאת" }).expect(201)).body.data.id;
    await db.query("UPDATE campaigns SET status = 'sending', send_at = $2 WHERE id = $1", [going, clock]);
    expect((await post(shira, `/messages/${going}`, { title: "שם אחר" }).expect(409)).body.code).toBe("MESSAGE_SENT");
    expect((await upload(shira, going, PNG, "image/png").expect(409)).body.code).toBe("MESSAGE_SENT");
    expect(await readdir(mediaDir)).toEqual([]);
    // Sending's numbers instead of a live count: the list was fixed when it started.
    expect((await get(shira, `/messages/${going}`).expect(200)).body.data).toMatchObject({
      status: "sending",
      stage: "track",
      count: null,
      estimatedDays: null,
      stats: { waiting: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0 },
    });
    // A holiday greeting is no custom message.
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO campaigns (holiday, hebrew_year, eve, send_at, message) VALUES ('purim', 5787, '2027-03-22', '2027-03-22T10:00:00Z', 'x') RETURNING id",
    );
    await get(shira, `/messages/${rows[0]!.id}`).expect(404);
  });
});

describe("sending a custom message", () => {
  const WEBHOOK_SECRET = "zernio-test-secret";
  /** The 8 ready templates' names, sorted. */
  const READY_NAMES = READY_VARIANTS.map(readyTemplateName).sort();

  /** Meta approves every template in review, and the 5-minute job reads its verdicts. */
  const approveAll = async () => {
    for (const template of zernio.templates.values()) template.status = "APPROVED";
    await refreshWaitingTemplates({ db, zernio, now: () => clock });
  };
  /** The minute's run, as the server makes it, through the fake Zernio. */
  const tick = (overrides: Partial<SenderDeps> = {}) =>
    runGreetingsTick(
      {
        db,
        channel: zernioChannel(zernio),
        isAllowed: () => true,
        maxPerRun: 10,
        pacingMs: 0,
        now: () => clock,
        sleep: async () => {},
        quiet: () => false,
        dailyLimit: 250,
        mediaLink: (token) => `${MEDIA_URL}/${token}`,
        ...overrides,
      },
      "רונית ברש",
    );
  const deliver = (event: object) => {
    const server = express();
    server.use(
      "/api/zernio",
      express.raw({ type: "application/json" }),
      createZernioWebhookRouter({ db: async () => db, secret: () => WEBHOOK_SECRET, accountId: () => "acc-1", now: () => clock }),
    );
    const body = JSON.stringify({ id: randomUUID(), account: { accountId: "acc-1" }, ...event });
    return request(server)
      .post("/api/zernio/webhook")
      .set("Content-Type", "application/json")
      .set("X-Zernio-Signature", createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex"))
      .send(body);
  };
  /**
   * Runs `change` right before (or, with `after`, right after) the first query that contains `marker`, as another tab
   * or Meta's webhook landing in between would. Undone by the returned function.
   */
  const intercept = (marker: string, change: () => Promise<unknown>, when: "before" | "after" = "before") => {
    const original = db.query;
    db.query = (async (text: string, values?: unknown[]) => {
      if (!text.includes(marker)) return original.call(db, text, values);
      db.query = original;
      if (when === "before") {
        await change();
        return original.call(db, text, values);
      }
      const result = await original.call(db, text, values);
      await change();
      return result;
    }) as typeof db.query;
    return () => {
      db.query = original;
    };
  };
  /** A message waiting for approval on an approved template, with the audience of one. */
  async function waitingForApproval(extra: { isAd?: boolean } = {}): Promise<string> {
    await approveAll();
    const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
    await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] }, ...extra }).expect(200);
    await post(ronit, `/messages/${id}/submit`).expect(200);
    return id;
  }
  const testAudits = async () => (await db.query("SELECT 1 FROM audit_log WHERE action = 'message-test'")).rows.length;

  /** Written, gone on to approval, tested and approved by Ronit: it goes at the next run. */
  async function approvedMessage(audience: object): Promise<string> {
    const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
    await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience }).expect(200);
    await post(ronit, `/messages/${id}/submit`).expect(200);
    await approveAll();
    await post(ronit, `/messages/${id}/test`).expect(200);
    await post(ronit, `/messages/${id}/approve`).expect(200);
    return id;
  }

  beforeEach(async () => {
    // Tests go to your own WhatsApp.
    await post(ronit, "/users/me", { name: "רונית", whatsappPhone: "050-111-2233" }).expect(200);
    // The 5-minute job made the 8 ready templates, here and at WhatsApp; Meta hasn't decided on them yet.
    for (const name of await seedReadyTemplates(db, "PENDING")) {
      zernio.templates.set(name, { name, language: "he", body: "", examples: [], status: "PENDING" });
    }
  });

  describe("Continue to approval", () => {
    /** Runs `change` right before the step puts the message on its template, as another tab saving in between would. */
    const beforeClaim = (change: () => Promise<unknown>) => {
      const original = db.query;
      db.query = (async (text: string, values?: unknown[]) => {
        if (text.includes("SET template_name = t.name")) {
          db.query = original;
          await change();
        }
        return original.call(db, text, values);
      }) as typeof db.query;
      return () => {
        db.query = original;
      };
    };

    it("goes on at once on the ready template for its wording, and waits only for Meta's first approval", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      await post(shira, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      // Meta hasn't approved the ready templates yet: it waits, and moves on by itself.
      expect((await post(shira, `/messages/${id}/submit`).expect(200)).body.data).toMatchObject({
        status: "in-review",
        stage: "review",
        template: { status: "PENDING", reason: null },
      });
      await approveAll();
      expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({
        status: "awaiting-approval",
        stage: "approve",
        template: { status: "APPROVED" },
      });

      // From then on, a message goes straight to approval.
      const { id: next } = (await post(shira, "/messages", { title: "שינוי שעה" }).expect(201)).body.data;
      await post(shira, `/messages/${next}`, { message: "הטיסה זזה ל-10:00", isAd: false, audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      expect((await post(shira, `/messages/${next}/submit`).expect(200)).body.data).toMatchObject({
        status: "awaiting-approval",
        template: { status: "APPROVED" },
      });

      const templateOf = async (messageId: string) =>
        (await db.query<{ template_name: string }>("SELECT template_name FROM campaigns WHERE id = $1", [messageId])).rows[0]!.template_name;
      expect(await templateOf(id)).toBe("ready_v1_ad_text");
      expect(await templateOf(next)).toBe("ready_v1_plain_text");
      // Nothing went to WhatsApp: no template was made or deleted, and nothing was sent.
      expect([...zernio.templates.keys()].sort()).toEqual(READY_NAMES);
      expect(zernio.sent).toEqual([]);
    });

    it("refuses while the ready template is missing or can't be used, and takes one in appeal", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      await post(shira, `/messages/${id}`, { message: "הטיסה זזה ל-10:00", isAd: false, audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      await upload(shira, id, PDF, "application/pdf", "תוכנית.pdf").expect(200);

      // The plain wording with a PDF.
      for (const status of ["REJECTED", "PAUSED", "DISABLED", "PENDING_DELETION"] as const) {
        await applyTemplateStatus(db, "ready_v1_plain_document", status, undefined, clock);
        expect((await post(shira, `/messages/${id}/submit`).expect(409)).body).toMatchObject({
          code: "READY_TEMPLATE_UNUSABLE",
          message: "WhatsApp's message template can't be used right now",
        });
      }
      await applyTemplateStatus(db, "ready_v1_plain_document", "IN_APPEAL", undefined, clock);
      expect((await post(shira, `/messages/${id}/submit`).expect(200)).body.data).toMatchObject({
        status: "in-review",
        template: { status: "IN_APPEAL" },
      });

      // Before the job has made a version (a new server, or MEDIA_PUBLIC_URL only just set).
      await post(shira, `/messages/${id}`, { isAd: true }).expect(200);
      await db.query("DELETE FROM whatsapp_templates WHERE name = 'ready_v1_ad_document'");
      expect((await post(shira, `/messages/${id}/submit`).expect(503)).body).toMatchObject({
        code: "READY_TEMPLATES_MISSING",
        message: "WhatsApp isn't ready for messages yet; try again in a few minutes",
      });
      expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "draft", template: null });
    });

    it("takes up to 800 characters as WhatsApp gets them, and only placeholders its people can fill", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      const at = (step = "") => `/messages/${id}${step}`;
      expect((await post(shira, at("/submit")).expect(400)).body.code).toBe("EMPTY_MESSAGE");
      await post(shira, at(), { message: "{שם פרטי}" }).expect(200);
      expect((await post(shira, at("/submit")).expect(400)).body.code).toBe("EMPTY_AUDIENCE");
      await post(shira, at(), { audience: { ...NOBODY, customerIds: [sara] } }).expect(200);

      // WhatsApp gets the text as one paragraph. The editor takes 800 characters; a text saved before that can be longer.
      const write = (message: string) => db.query("UPDATE campaigns SET message = $2 WHERE id = $1", [id, message]);
      await write(`${"א".repeat(396)}\n\n\n${"ב".repeat(395)}{שם פרטי}`); // 803 as written, 801 as WhatsApp gets it
      expect((await post(shira, at("/submit")).expect(400)).body.code).toBe("TOO_LONG");
      await write(`${"א".repeat(395)}\n\n\n${"ב".repeat(395)}{שם פרטי}`); // 802 as written, 800 as WhatsApp gets it
      expect((await post(shira, at("/submit")).expect(200)).body.data).toMatchObject({ status: "in-review" });

      // A placeholder may open or close the text. {שם הקבוצה} needs one trip or group, and {גיל} is a birthday's.
      await post(shira, at(), { message: "{שם פרטי}, נתראה ב{שם הקבוצה}" }).expect(200);
      expect((await post(shira, at("/submit")).expect(400)).body.code).toBe("PLACEHOLDER_NOT_ALLOWED");
      await post(shira, at(), { message: "{שם פרטי}, מזל טוב ליום הולדת {גיל}" }).expect(200);
      expect((await post(shira, at("/submit")).expect(400)).body.code).toBe("PLACEHOLDER_NOT_ALLOWED");
      await post(shira, at(), { message: "{שם פרטי}, נתראה ב{שם הקבוצה}", audience: { ...NOBODY, groupIds: [uman] } }).expect(200);
      expect((await post(shira, at("/submit")).expect(200)).body.data).toMatchObject({ status: "in-review" });
    });

    it("never puts a message on a template when it changed meanwhile", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      await post(shira, `/messages/${id}`, { message: "שלום {שם פרטי}!", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      connected = null;
      expect((await post(shira, `/messages/${id}/submit`).expect(503)).body.code).toBe("WHATSAPP_NOT_CONNECTED");
      connected = zernio;

      // Another tab turns the advertisement switch off, then changes the people, while it goes on.
      const changes = [
        () => db.query("UPDATE campaigns SET is_ad = false WHERE id = $1", [id]),
        () => db.query("UPDATE campaigns SET audience_customer_ids = $2::uuid[] WHERE id = $1", [id, [sara, dana]]),
      ];
      for (const change of changes) {
        const restore = beforeClaim(change);
        try {
          expect((await post(shira, `/messages/${id}/submit`).expect(409)).body.code).toBe("CHANGED_MEANWHILE");
        } finally {
          restore();
        }
        expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "draft", template: null });
      }
    });

    it("goes straight to approval when Meta's verdict lands just before the message goes on", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      await post(shira, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      // WhatsApp's webhook approves the template after it was read as PENDING. Nothing would move the message on
      // after that, so the step itself must see it.
      const restore = beforeClaim(() => applyTemplateStatus(db, "ready_v1_ad_text", "APPROVED", "NONE", clock));
      try {
        expect((await post(shira, `/messages/${id}/submit`).expect(200)).body.data).toMatchObject({
          status: "awaiting-approval",
          stage: "approve",
          template: { status: "APPROVED" },
        });
      } finally {
        restore();
      }
    });

    it("moves a message on when Meta's verdict lands right after the message went on", async () => {
      for (const [verdict, expected] of [
        ["APPROVED", { status: "awaiting-approval", stage: "approve", template: { status: "APPROVED" } }],
        ["REJECTED", { status: "draft", stage: "write" }],
      ] as const) {
        const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
        await post(shira, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
        // The verdict is recorded without moving any message: the step saw PENDING and put the message in review.
        const restore = intercept(
          "SET template_name = t.name",
          () => db.query("UPDATE whatsapp_templates SET status = $1 WHERE name = 'ready_v1_ad_text'", [verdict]),
          "after",
        );
        try {
          expect((await post(shira, `/messages/${id}/submit`).expect(200)).body.data).toMatchObject(expected);
        } finally {
          restore();
        }
        await db.query("UPDATE whatsapp_templates SET status = 'PENDING' WHERE name = 'ready_v1_ad_text'");
      }
    });

    it("never puts a message on a template whose verdict landed against it after the check", async () => {
      const { id } = (await post(shira, "/messages", { title: "עדכון" }).expect(201)).body.data;
      await post(shira, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      const restore = beforeClaim(() => applyTemplateStatus(db, "ready_v1_ad_text", "REJECTED", "x", clock));
      try {
        expect((await post(shira, `/messages/${id}/submit`).expect(409)).body.code).toBe("CHANGED_MEANWHILE");
      } finally {
        restore();
      }
      expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "draft", template: null });
      const { rows } = await db.query<{ template_name: string | null }>("SELECT template_name FROM campaigns WHERE id = $1", [id]);
      expect(rows[0]!.template_name).toBeNull();
      expect((await post(shira, `/messages/${id}/submit`).expect(409)).body.code).toBe("READY_TEMPLATE_UNUSABLE");
    });
  });

  describe("the test and the approval", () => {
    it("goes on with its file, is tested, approved, sent and tracked", async () => {
      const { id } = (await post(shira, "/messages", { title: "הרשמה לאומן" }).expect(201)).body.data;
      const at = (step = "") => `/messages/${id}${step}`;
      await post(ronit, at(), { message: "{שם פרטי}, נפתחה הרשמה לאומן!", audience: { ...NOBODY, customerIds: [sara], leadStatuses: ["new"] } }).expect(200);
      await upload(ronit, id, PNG, "image/png").expect(200);
      const { rows: files } = await db.query<{ token: string }>("SELECT token FROM message_media");
      const link = `${MEDIA_URL}/${files[0]!.token}`;

      const inReview = (await post(ronit, at("/submit")).expect(200)).body.data;
      expect(inReview).toMatchObject({ status: "in-review", stage: "review", template: { status: "PENDING", reason: null } });
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NOT_REVIEWED");

      await approveAll();
      expect((await get(shira, at()).expect(200)).body.data).toMatchObject({ status: "awaiting-approval", stage: "approve", template: { status: "APPROVED" } });
      // Approving needs your own test of this very text and file.
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");
      const tested = (await post(ronit, at("/test")).expect(200)).body.data;
      expect(tested).toMatchObject({ lastTest: { at: clock.toISOString(), toUserId: ronit.id }, testedByYou: true });
      // The advertisement's picture version, with the sample name and the message's own file: no customer's details.
      expect(zernio.sent).toEqual([
        { to: "972501112233", name: "ready_v1_ad_image", language: "he", params: ["שרה", "שרה, נפתחה הרשמה לאומן!"], headerLink: link },
      ]);
      expect((await post(ronit, at("/test")).expect(429)).body.code).toBe("TEST_TOO_SOON");
      // Ronit's test is hers: Shira needs her own before she approves.
      expect((await post(shira, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");

      const approved = (await post(ronit, at("/approve")).expect(200)).body.data;
      expect(approved).toMatchObject({ status: "scheduled", stage: "track", approvedByUserId: ronit.id, sendAt: clock.toISOString() });

      // The next minute's run sends it on the ready template with the file, once per person, each with their own values.
      await tick();
      const sends = zernio.sent.slice(1).sort((a, b) => a.to.localeCompare(b.to));
      expect(sends).toEqual([
        { to: "972501111111", name: "ready_v1_ad_image", language: "he", params: ["שרה", "שרה, נפתחה הרשמה לאומן!"], headerLink: link },
        { to: "972505555555", name: "ready_v1_ad_image", language: "he", params: ["אבי", "אבי, נפתחה הרשמה לאומן!"], headerLink: link },
      ]);
      // The history keeps what Sara got: the wording with her values.
      const { rows: sent } = await db.query<{ provider_message_id: string; body: string }>(
        "SELECT provider_message_id, body FROM messages WHERE campaign_id = $1 ORDER BY to_phone",
        [id],
      );
      expect(sent[0]!.body).toBe(
        "פרסומת\nשלום שרה, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:\nשרה, נפתחה הרשמה לאומן!\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
      );
      await deliver({ event: "message.read", message: { platformMessageId: sent[0]!.provider_message_id } }).expect(200);
      await tick();
      expect((await get(shira, at()).expect(200)).body.data).toMatchObject({
        status: "completed",
        count: null,
        stats: { waiting: 0, sent: 2, delivered: 1, read: 1, failed: 0, skipped: 0 },
      });
      // The test and the approval are in the security log, by title.
      const { rows: log } = await db.query<{ action: string; details: object }>(
        "SELECT action, details FROM audit_log WHERE campaign_id = $1 AND action IN ('message-test', 'message-approve') ORDER BY action",
        [id],
      );
      expect(log).toEqual([
        { action: "message-approve", details: { title: "הרשמה לאומן", recipients: 2 } },
        { action: "message-test", details: { title: "הרשמה לאומן", to: "0501112233" } },
      ]);
      // Nothing was made or deleted at WhatsApp along the way.
      expect([...zernio.templates.keys()].sort()).toEqual(READY_NAMES);
    });

    it("tests with the sample name, the trip's name and the message's own file, never the template's sample", async () => {
      // The job stored a sample picture for the picture versions, for Meta's reviewers. A test never sends it.
      const { rows: samples } = await db.query<{ id: string }>(
        "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ('sample-token', 'image', 'image/jpeg', 'ready-sample.jpg', 10) RETURNING id",
      );
      await db.query("UPDATE whatsapp_templates SET header_media_id = $1 WHERE header_kind = 'image'", [samples[0]!.id]);
      await approveAll();
      const trip = await group("ראש השנה באומן", [sara]);
      const { id } = (await post(ronit, "/messages", { title: "לנוסעי ראש השנה" }).expect(201)).body.data;
      await post(ronit, `/messages/${id}`, { message: "שלום לנוסעי {שם הקבוצה},\nהטיסה זזה ל-06:30.", isAd: false, audience: { ...NOBODY, groupIds: [trip] } }).expect(
        200,
      );
      const { media } = (await upload(ronit, id, PNG, "image/png", "כרטיס טיסה.png").expect(200)).body.data;
      const { rows: files } = await db.query<{ token: string }>("SELECT token FROM message_media WHERE id = $1", [media.id]);
      expect((await post(ronit, `/messages/${id}/submit`).expect(200)).body.data).toMatchObject({ status: "awaiting-approval" });

      await post(ronit, `/messages/${id}/test`).expect(200);
      // One paragraph, as WhatsApp takes a value.
      expect(zernio.sent).toEqual([
        {
          to: "972501112233",
          name: "ready_v1_plain_image",
          language: "he",
          params: ["שרה", "שלום לנוסעי ראש השנה באומן, הטיסה זזה ל-06:30."],
          headerLink: `${MEDIA_URL}/${files[0]!.token}`,
        },
      ]);
    });

    it("takes no test of a message that changed after the test was read, and sends nothing", async () => {
      await approveAll();
      const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
      await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      const changes: [string, () => Promise<unknown>][] = [
        ["the text", () => db.query("UPDATE campaigns SET message = 'שלום {שם פרטי}, משהו אחר' WHERE id = $1", [id])],
        ["the advertisement switch", () => db.query("UPDATE campaigns SET is_ad = false WHERE id = $1", [id])],
        [
          "the file",
          async () => {
            const { rows } = await db.query<{ id: string }>(
              `INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes, created_by)
               VALUES ('stale-file-token', 'image', 'image/jpeg', 'a.jpg', 100, NULL) RETURNING id`,
            );
            await db.query("UPDATE campaigns SET media_id = $2 WHERE id = $1", [id, rows[0]!.id]);
          },
        ],
        ["the stage", () => db.query("UPDATE campaigns SET status = 'draft', template_name = NULL WHERE id = $1", [id])],
      ];
      for (const [, change] of changes) {
        await db.query("UPDATE campaigns SET is_ad = true, media_id = NULL, status = 'draft', template_name = NULL, message = 'שלום {שם פרטי}, יש עדכון' WHERE id = $1", [id]);
        await post(ronit, `/messages/${id}/submit`).expect(200);
        const restore = intercept("SET last_test_at = $2, last_test_by = $3", change);
        try {
          expect((await post(ronit, `/messages/${id}/test`).expect(409)).body.code).toBe("CHANGED_MEANWHILE");
        } finally {
          restore();
        }
        expect(zernio.sent).toEqual([]);
        expect(await testAudits()).toBe(0);
        const { rows } = await db.query<{ last_test_by: string | null }>("SELECT last_test_by FROM campaigns WHERE id = $1", [id]);
        expect(rows[0]!.last_test_by).toBeNull();
      }
    });

    it("answers a test too soon only when nothing changed", async () => {
      const id = await waitingForApproval();
      await post(ronit, `/messages/${id}/test`).expect(200);
      expect((await post(ronit, `/messages/${id}/test`).expect(429)).body.code).toBe("TEST_TOO_SOON");
      expect(zernio.sent).toHaveLength(1);
      expect(await testAudits()).toBe(1);
    });

    it("never lets a test of the old text approve the new one", async () => {
      const id = await waitingForApproval();
      // The test read the old text; the edit lands and the message goes on again before the test is claimed.
      const restore = intercept("SET last_test_at = $2, last_test_by = $3", async () => {
        await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון אחר" }).expect(200);
        await post(ronit, `/messages/${id}/submit`).expect(200);
      });
      try {
        expect((await post(ronit, `/messages/${id}/test`).expect(409)).body.code).toBe("CHANGED_MEANWHILE");
      } finally {
        restore();
      }
      expect((await post(ronit, `/messages/${id}/approve`).expect(409)).body.code).toBe("NEEDS_TEST");
      expect(zernio.sent).toEqual([]);
    });

    it("needs a new test after a change saved just after a test was claimed", async () => {
      const id = await waitingForApproval();
      await post(ronit, `/messages/${id}/test`).expect(200);
      // The edit began before the test was claimed, so it is stamped earlier than the test.
      const test = new Date(clock.getTime() + 60_000);
      await db.query("UPDATE campaigns SET last_test_at = $2 WHERE id = $1", [id, test]);
      await post(ronit, `/messages/${id}`, { message: "שלום {שם פרטי}, יש עדכון אחר" }).expect(200);
      await post(ronit, `/messages/${id}/submit`).expect(200);
      expect((await get(ronit, `/messages/${id}`).expect(200)).body.data.testedByYou).toBe(false);
      expect((await post(ronit, `/messages/${id}/approve`).expect(409)).body.code).toBe("NEEDS_TEST");
    });

    it("approves with a test sent at exactly the moment the content last changed", async () => {
      const id = await waitingForApproval();
      await db.query("UPDATE campaigns SET last_test_at = content_at, last_test_by = $2 WHERE id = $1", [id, ronit.id]);
      expect((await post(ronit, `/messages/${id}/approve`).expect(200)).body.data).toMatchObject({ status: "scheduled" });
    });

    it("approves only after a test sent since the text, the switch or the file last changed", async () => {
      await approveAll();
      const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
      const at = (step = "") => `/messages/${id}${step}`;
      const later = () => {
        clock = new Date(clock.getTime() + 60_000);
      };
      await post(ronit, at(), { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      await post(ronit, at("/submit")).expect(200);
      await post(ronit, at("/test")).expect(200);

      // New people keep the test: WhatsApp gets the same text, switch and file.
      later();
      await post(ronit, at(), { audience: { ...NOBODY, customerIds: [sara, dana] } }).expect(200);
      expect((await get(ronit, at()).expect(200)).body.data).toMatchObject({ status: "awaiting-approval", testedByYou: true });

      // A new text needs a new test, though it goes on the same ready template.
      await post(ronit, at(), { message: "שלום {שם פרטי}, יש עדכון חדש" }).expect(200);
      await post(ronit, at("/submit")).expect(200);
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");
      later();
      await post(ronit, at("/test")).expect(200);

      // So does a file. The next test is of the picture version, with the message's own picture.
      later();
      await upload(ronit, id, PNG, "image/png").expect(200);
      await post(ronit, at("/submit")).expect(200);
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");
      later();
      await post(ronit, at("/test")).expect(200);
      const { rows: files } = await db.query<{ token: string }>("SELECT token FROM message_media");
      expect(zernio.sent.at(-1)).toMatchObject({ name: "ready_v1_ad_image", headerLink: `${MEDIA_URL}/${files[0]!.token}` });
      expect((await post(ronit, at("/approve")).expect(200)).body.data).toMatchObject({ status: "scheduled", approvedByUserId: ronit.id });

      // The ready templates stay, here and at WhatsApp: a change never deletes one.
      expect([...zernio.templates.keys()].sort()).toEqual(READY_NAMES);
      const { rows: kept } = await db.query<{ name: string }>("SELECT name FROM whatsapp_templates WHERE purpose = 'ready'");
      expect(kept.map((row) => row.name).sort()).toEqual(READY_NAMES);
    });

    it("approves only on the approved ready template for its wording and file", async () => {
      await approveAll();
      const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
      const at = (step = "") => `/messages/${id}${step}`;
      await post(ronit, at(), { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] } }).expect(200);
      await post(ronit, at("/submit")).expect(200);
      await post(ronit, at("/test")).expect(200);

      // Behind the screens' back, it ends up on another approved template: the plain wording's, a video version's, a
      // holiday greeting's. None of them is this message's.
      await db.query(
        "INSERT INTO whatsapp_templates (name, language, purpose, source_text, body, status) VALUES ('hanukkah_5787_aaaaaa', 'he', 'holiday', 'שלום {שם פרטי}, יש עדכון', 'שלום {{1}}, יש עדכון', 'APPROVED')",
      );
      for (const other of ["ready_v1_plain_text", "ready_v1_ad_video", "hanukkah_5787_aaaaaa"]) {
        await db.query("UPDATE campaigns SET template_name = $2 WHERE id = $1", [id, other]);
        expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("CHANGED_MEANWHILE");
      }
      await db.query("UPDATE campaigns SET template_name = 'ready_v1_ad_text' WHERE id = $1", [id]);
      // Nor while Meta has paused its own.
      await applyTemplateStatus(db, "ready_v1_ad_text", "PAUSED", undefined, clock);
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NOT_REVIEWED");
      await applyTemplateStatus(db, "ready_v1_ad_text", "APPROVED", undefined, clock);
      expect((await post(ronit, at("/approve")).expect(200)).body.data).toMatchObject({ status: "scheduled", approvedByUserId: ronit.id });
    });

    it("approves only after a test that went, in time, and when someone would get it", async () => {
      const { id } = (await post(ronit, "/messages", { title: "עדכון" }).expect(201)).body.data;
      const at = (step = "") => `/messages/${id}${step}`;
      await post(ronit, at(), { message: "שלום {שם פרטי}, יש עדכון", audience: { ...NOBODY, customerIds: [sara] }, sendAt: "2026-12-08T10:10:00.000Z" }).expect(
        200,
      );
      await post(ronit, at("/submit")).expect(200);
      await approveAll();

      // A test WhatsApp didn't take is no test.
      const send = zernio.sendTemplate;
      zernio.sendTemplate = async () => {
        throw new Error("connection reset");
      };
      expect((await post(ronit, at("/test")).expect(502)).body.code).toBe("WHATSAPP_ERROR");
      zernio.sendTemplate = send;
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("NEEDS_TEST");
      clock = new Date(clock.getTime() + 31_000);
      await post(ronit, at("/test")).expect(200);

      // Sara asked to stop meanwhile: nobody would get it.
      await optOut(db, "0501111111", "replied-stop", null, clock);
      expect((await post(ronit, at("/approve")).expect(400)).body.code).toBe("EMPTY_AUDIENCE");
      await optIn(db, "0501111111", clock);

      // Its time came while it waited: it needs a new one.
      clock = new Date("2026-12-08T10:11:00Z");
      expect((await post(ronit, at("/approve")).expect(409)).body.code).toBe("SEND_TIME_PASSED");
      await post(ronit, at(), { sendAt: "2026-12-08T10:30:00.000Z" }).expect(200);
      expect((await post(ronit, at("/approve")).expect(200)).body.data).toMatchObject({ status: "scheduled", sendAt: "2026-12-08T10:30:00.000Z" });

      // Ten tests a day, holiday greetings' and messages' together: two of today's were this message's.
      for (let i = 0; i < 8; i += 1) await db.query("INSERT INTO audit_log (at, by_user_id, action) VALUES ($1, $2, 'greeting-test')", [clock, ronit.id]);
      clock = new Date(clock.getTime() + 31_000);
      expect((await post(ronit, at("/test")).expect(429)).body.code).toBe("TEST_LIMIT");
    });

    it("refuses an approval of a message that is already past it", async () => {
      const id = await approvedMessage({ ...NOBODY, customerIds: [sara] });
      expect((await post(ronit, `/messages/${id}/approve`).expect(409)).body.code).toBe("WRONG_STAGE");
    });
  });

  it("stops: whatever hasn't gone out is cancelled", async () => {
    const id = await approvedMessage({ ...NOBODY, allCustomers: true });
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("WRONG_STAGE");
    // One goes out; the other is still waiting when Shira stops it.
    await tick({ maxPerRun: 1 });
    const stopped = (await post(shira, `/messages/${id}/stop`).expect(200)).body.data;
    expect(stopped).toMatchObject({ status: "stopped", stage: "track", stoppedByUserId: shira.id, stats: { waiting: 0, sent: 1, skipped: 1 } });
    await tick();
    // Ronit's test and the one that went before the stop.
    expect(zernio.sent).toHaveLength(2);
    expect((await post(shira, `/messages/${id}/stop`).expect(409)).body.code).toBe("NOT_SENDING");
    expect((await post(shira, `/messages/${id}`, { title: "אחר" }).expect(409)).body.code).toBe("MESSAGE_SENT");
  });

  it("sends again to the ones that failed, except where it can't help", async () => {
    const noa = await customer("נועה", "0503333333");
    const id = await approvedMessage({ ...NOBODY, customerIds: [sara, dana, noa] });
    await tick();
    expect(zernio.sent).toHaveLength(4);
    // Sara's failed for a reason that can pass, Dana isn't on WhatsApp, and Noa asked to stop after hers failed.
    const fail = (phone: string, failure: string) =>
      db.query("UPDATE messages SET status = 'failed', failure = $2 WHERE campaign_id = $1 AND to_phone = $3", [id, failure, phone]);
    await fail("972501111111", "meta:131000");
    await fail("972502222222", "invalid-number");
    await fail("972503333333", "meta:131000");
    await optOut(db, "0503333333", "replied-stop", null, clock);
    await tick();
    expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "completed", stats: { failed: 3 } });

    const again = (await post(shira, `/messages/${id}/resend-failed`).expect(200)).body.data;
    expect(again).toMatchObject({ status: "sending", stats: { waiting: 1, failed: 2 } });
    await tick();
    expect(zernio.sent).toHaveLength(5);
    expect(zernio.sent.at(-1)).toMatchObject({ to: "972501111111", params: ["שרה", "שלום שרה, יש עדכון"] });
    expect((await get(shira, `/messages/${id}`).expect(200)).body.data).toMatchObject({ status: "completed", stats: { sent: 1, failed: 2 } });
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("NOTHING_TO_RESEND");
    const { rows } = await db.query<{ details: object }>("SELECT details FROM audit_log WHERE action = 'message-resend'");
    expect(rows).toEqual([{ details: { title: "עדכון", count: 1 } }]);
  });

  it("sends again only where it can't double-send: not after an uncertain failure", async () => {
    const id = await approvedMessage({ ...NOBODY, customerIds: [sara, dana] });
    await tick();
    const fail = (phone: string, failure: string) =>
      db.query("UPDATE messages SET status = 'failed', failure = $2 WHERE campaign_id = $1 AND to_phone = $3", [id, failure, phone]);
    await fail("972501111111", "zernio:NETWORK_ERROR");
    await fail("972502222222", "zernio:NETWORK_UNCERTAIN");
    await tick();
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(200)).body.data).toMatchObject({ stats: { waiting: 1, failed: 1 } });
    await tick();
    await fail("972501111111", "blocked");
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("NOTHING_TO_RESEND");
  });

  it("does not send again a send that a restart cut off, which may have gone out", async () => {
    const id = await approvedMessage({ ...NOBODY, customerIds: [sara] });
    await tick();
    await db.query("UPDATE messages SET status = 'failed', failure = 'interrupted' WHERE campaign_id = $1", [id]);
    await tick();
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("NOTHING_TO_RESEND");
  });

  it("does not offer to send again after a Zernio 502, which may have gone out", async () => {
    const id = await approvedMessage({ ...NOBODY, customerIds: [sara] });
    const gatewayTimeout = {
      ...zernio,
      sendTemplate: async () => {
        throw new ZernioError(502, "BAD_GATEWAY", "Bad gateway");
      },
    };
    await tick({ channel: zernioChannel(gatewayTimeout) });
    const { rows } = await db.query<{ failure: string }>("SELECT failure FROM messages WHERE campaign_id = $1 AND status = 'failed'", [id]);
    expect(rows.map((r) => r.failure)).toContain("zernio:NETWORK_UNCERTAIN");
    expect((await post(shira, `/messages/${id}/resend-failed`).expect(409)).body.code).toBe("NOTHING_TO_RESEND");
  });

  it("stops a scheduled message before anything went out, and logs it", async () => {
    const id = await approvedMessage({ ...NOBODY, customerIds: [sara] });
    const stopped = (await post(shira, `/messages/${id}/stop`).expect(200)).body.data;
    expect(stopped).toMatchObject({ status: "stopped", stoppedByUserId: shira.id, stats: { waiting: 0 } });
    await tick();
    expect(zernio.sent).toHaveLength(1);
    const { rows } = await db.query<{ details: object }>("SELECT details FROM audit_log WHERE action = 'message-stop' AND campaign_id = $1", [id]);
    expect(rows).toEqual([{ details: { title: "עדכון", cancelled: 0 } }]);
  });
});

describe("cards, history and the security log", () => {
  const later = () => {
    clock = new Date(clock.getTime() + 1000);
  };

  it("turns messages off by number from a lead's or a customer's card, and on again", async () => {
    // Sales have full access to leads: they can switch a lead off.
    const off = (await post(moran, `/leads/${avi}/opt-out`, { optedOut: true }).expect(200)).body.data;
    expect(off).toMatchObject({ id: avi, messagesOptOut: true });
    // A customer card with the same number is the same number: off too.
    const aviCard = await customer("אבי", "972505555555");
    expect((await get(shira, `/customers/${aviCard}`).expect(200)).body.data.messagesOptOut).toBe(true);
    const count = (await post(shira, "/messages/audience-count", { audience: { ...NOBODY, leadStatuses: ["new"] } }).expect(200)).body.data;
    expect(count).toEqual({ recipients: 0, leftOut: { noPhone: 0, optedOut: 1, noFirstName: 0, duplicates: 0 } });

    // Sales see customers but don't change them.
    later();
    expect((await post(moran, `/customers/${aviCard}/opt-out`, { optedOut: false }).expect(403)).body.code).toBe("NO_ACCESS");
    const on = (await post(shira, `/customers/${aviCard}/opt-out`, { optedOut: false }).expect(200)).body.data;
    expect(on).toMatchObject({ id: aviCard, messagesOptOut: false });
    expect((await get(moran, `/leads/${avi}`).expect(200)).body.data.messagesOptOut).toBe(false);

    // A card without a number keeps the office's wish all the same.
    later();
    const { rows } = await db.query<{ id: string }>("SELECT id FROM customers WHERE phone IS NULL");
    const moshe = rows[0]!.id;
    expect((await post(shira, `/customers/${moshe}/opt-out`, { optedOut: true }).expect(200)).body.data.messagesOptOut).toBe(true);

    const log = (await get(ronit, "/users/audit").expect(200)).body.data.filter((entry: { action: string }) => entry.action === "message-opt-out");
    expect(log).toEqual([
      expect.objectContaining({ byUserId: shira.id, name: "משה כהן", optedOut: true, customerId: moshe, leadId: null }),
      expect.objectContaining({ byUserId: shira.id, name: "אבי כהן", optedOut: false, customerId: aviCard, leadId: null }),
      expect.objectContaining({ byUserId: moran.id, name: "אבי לוי", optedOut: true, customerId: null, leadId: avi }),
    ]);
  });

  it("lists custom messages in a customer's history by title, and keeps them off the holiday screens", async () => {
    const { id } = (await post(shira, "/messages", { title: "מבצע חנוכה" }).expect(201)).body.data;
    expect((await get(shira, "/greetings/current").expect(200)).body.data).toBeNull();
    expect((await get(shira, "/greetings/history").expect(200)).body.data).toEqual([]);
    expect((await post(shira, `/greetings/${id}`, { message: "x" }).expect(404)).body.code).toBe("NOT_FOUND");
    // A holiday greeting can be started beside it.
    await post(shira, "/greetings").expect(201);

    await db.query(
      `INSERT INTO messages (kind, dedup_key, customer_id, campaign_id, to_phone, body, send_at, status, sent_at)
       VALUES ('custom', 'custom:history', $1, $2, '972501111111', 'שלום', $3, 'read', $3)`,
      [sara, id, clock],
    );
    const history = (await get(shira, `/customers/${sara}/messages`).expect(200)).body.data;
    expect(history).toEqual([expect.objectContaining({ kind: "custom", title: "מבצע חנוכה", campaignId: id, status: "read", holiday: null })]);
  });

  it("names custom messages in the security log, deleted ones too", async () => {
    const { id } = (await post(shira, "/messages", { title: "טיוטה למחיקה" }).expect(201)).body.data;
    await post(shira, `/messages/${id}`, { message: "שלום" }).expect(200);
    later();
    await post(shira, `/messages/${id}/delete`).expect(200);
    const log = (await get(ronit, "/users/audit").expect(200)).body.data.filter((entry: { action: string }) => entry.action.startsWith("message-"));
    expect(log).toEqual([
      expect.objectContaining({ action: "message-delete", byUserId: shira.id, campaignId: null, title: "טיוטה למחיקה" }),
      expect.objectContaining({ action: "message-edit", byUserId: shira.id, campaignId: null, title: "טיוטה למחיקה" }),
    ]);
  });
});
