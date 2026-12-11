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
import type { TemplateDraft, TemplateSend, TemplateStatus, ZernioClient } from "../greetings/zernio.client.js";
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
    mirror: { enabled: false, deps: notUsed },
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
      ad: { firstLine: "פרסומת", footer: "רונית ברש. להסרה השיבו הסר" },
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
