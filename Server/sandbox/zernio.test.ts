import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../src/db/test-db.js";
import { createMediaRouter, storeMedia } from "../src/domains/greetings/message-media.js";
import { createZernioClient, type ZernioClient } from "../src/domains/greetings/zernio.client.js";
import { createZernioWebhookRouter, validSignature } from "../src/domains/greetings/zernio.webhook.js";
import { createStandInZernio, filledText, placeholderCount, sendRequest, signedDelivery, templateRequest, type ZernioStandIn } from "./zernio.js";

const KEY = "stand-in-test-key";
const ACCOUNT = "stand-in-test-account";
const SECRET = "stand-in-test-secret";
/** Short, but long enough that a template is still in review right after it's made. */
const TIMING = { reviewMs: 300, deliveredMs: 200, readMs: 400 };
const WAIT = { timeout: 5_000 };
/** The first bytes of a JPEG, padded to 100 bytes. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(96)]);

let db: TestDb;
let server: Server;
let base: string;
let dir: string;
let standIn: ZernioStandIn;
let zernio: ZernioClient;
let fetched: string[];

function standInFor(dataDir: string): ZernioStandIn {
  return createStandInZernio({
    apiKey: KEY,
    accountId: ACCOUNT,
    webhookSecret: SECRET,
    webhookUrl: `${base}/api/zernio/webhook`,
    mediaUrl: `${base}/api/media`,
    dataDir,
    timing: TIMING,
    fetch: (input, init) => {
      fetched.push(String(input));
      return fetch(input, init);
    },
  });
}

beforeAll(async () => {
  db = await createTestDb();
  // The stand-in beside the server's own file route and webhook, as in the sandbox.
  const app = express();
  app.use("/zernio", (req, res, next) => standIn.api(req, res, next));
  app.use("/api/media", createMediaRouter({ db: async () => db, dir: () => dir }));
  app.use(
    "/api/zernio",
    express.raw({ type: "application/json" }),
    createZernioWebhookRouter({ db: async () => db, secret: () => SECRET, accountId: () => ACCOUNT, now: () => new Date() }),
  );
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, TEST_DB_TIMEOUT_MS);

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await db.close();
});

beforeEach(async () => {
  await db.reset();
  dir = await mkdtemp(path.join(os.tmpdir(), "zernio-stand-in-"));
  fetched = [];
  standIn = standInFor(path.join(dir, "zernio"));
  zernio = createZernioClient({ apiKey: KEY, accountId: ACCOUNT, baseUrl: `${base}/zernio/api/v1` });
  return async () => {
    standIn.reset();
    await rm(dir, { recursive: true, force: true });
  };
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A picture stored as the editor stores it; returns its public link. */
async function picture(): Promise<string> {
  const media = await storeMedia(db, dir, { bytes: JPEG, type: "image/jpeg", fileName: "trip.jpg", createdBy: null, now: new Date() });
  return `${base}/api/media/${media.token}`;
}

async function templateStatusInCrm(name: string): Promise<string | undefined> {
  const { rows } = await db.query<{ status: string }>("SELECT status FROM whatsapp_templates WHERE name = $1", [name]);
  return rows[0]?.status;
}

/** A template the CRM sent for review, which the stand-in approves a moment later. */
async function approvedTemplate(name: string, header?: string): Promise<void> {
  await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body) VALUES ($1, 'he', 'custom', 'x', 'x')", [name]);
  await zernio.createTemplate({
    name,
    language: "he",
    body: "פרסומת\nשלום {{1}}",
    examples: ["שרה"],
    ...(header ? { header: { kind: "image" as const, sampleLink: header } } : {}),
  });
  await vi.waitFor(async () => expect(await templateStatusInCrm(name)).toBe("APPROVED"), WAIT);
}

/** The CRM's row for a send, as the sender writes it once Zernio answers. */
async function sentInCrm(messageId: string, to: string): Promise<void> {
  await db.query(
    `INSERT INTO messages (kind, dedup_key, to_phone, body, send_at, status, provider_message_id, sent_at)
     VALUES ('custom', $1, $2, 'x', now(), 'sent', $1, now())`,
    [messageId, to],
  );
}

async function crmMessage(messageId: string): Promise<{ status: string; failure: string | null } | undefined> {
  const { rows } = await db.query<{ status: string; failure: string | null }>("SELECT status, failure FROM messages WHERE provider_message_id = $1", [
    messageId,
  ]);
  return rows[0];
}

async function optOuts(): Promise<Array<{ phone: string; reason: string }>> {
  const { rows } = await db.query<{ phone: string; reason: string }>("SELECT phone, reason FROM message_opt_outs ORDER BY phone");
  return rows;
}

describe("the stand-in's pieces", () => {
  it("signs a delivery the way the server's webhook checks it", () => {
    const { body, signature } = signedDelivery(SECRET, { id: "evt_1", event: "message.read" });
    expect(validSignature(Buffer.from(body), signature, SECRET)).toBe(true);
    expect(validSignature(Buffer.from(body), signature, "another-secret")).toBe(false);
  });

  it("counts a template's values and fills them in", () => {
    expect(placeholderCount("שלום {{1}}, נתראה ב{{2}}")).toBe(2);
    expect(placeholderCount("שלום")).toBe(0);
    expect(filledText("שלום {{1}}, נתראה ב{{2}}", ["שרה", "טיסה לאומן"])).toBe("שלום שרה, נתראה בטיסה לאומן");
  });

  it("takes the requests the server's client makes, and nothing else", () => {
    const template = {
      accountId: "acc-1",
      name: "message_1a2b3c",
      category: "MARKETING",
      language: "he",
      components: [
        { type: "header", format: "video", example: { header_handle: ["http://127.0.0.1:3300/api/media/tok"] } },
        { type: "body", text: "פרסומת\nשלום {{1}}", example: { body_text: [["שרה"]] } },
        { type: "footer", text: "משרד לדוגמה. להסרה השיבו הסר" },
      ],
    };
    expect(templateRequest(template)).toMatchObject({
      name: "message_1a2b3c",
      body: "פרסומת\nשלום {{1}}",
      examples: ["שרה"],
      footer: "משרד לדוגמה. להסרה השיבו הסר",
      header: { format: "video", link: "http://127.0.0.1:3300/api/media/tok" },
    });
    expect(templateRequest({ ...template, components: [{ type: "BODY", text: "x" }] })).toMatch(/^a component Zernio doesn't take/);
    expect(templateRequest({ ...template, components: [{ type: "body", text: "שלום {{1}}" }] })).toBe("the body's placeholders (1) and examples (0) don't match");
    expect(templateRequest({ ...template, extra: true })).toBe("fields Zernio doesn't take here: extra");

    const send = {
      accountId: "acc-1",
      participantId: "972500000401",
      templateName: "message_1a2b3c",
      templateLanguage: "he",
      templateParams: ["שרה"],
      headerMedia: { link: "http://127.0.0.1:3300/api/media/tok" },
    };
    expect(sendRequest(send)).toEqual({
      accountId: "acc-1",
      to: "972500000401",
      template: "message_1a2b3c",
      language: "he",
      params: ["שרה"],
      headerLink: "http://127.0.0.1:3300/api/media/tok",
    });
    expect(sendRequest({ ...send, participantId: "+972500000401" })).toBe("participantId must be the number's digits, no +");
    expect(sendRequest({ ...send, headerMedia: "http://127.0.0.1:3300/api/media/tok" })).toBe("headerMedia must be { link }");
  });
});

describe("templates", () => {
  it("fetches a template's picture from its link, and gives the verdict when asked and on the webhook", async () => {
    const link = await picture();
    await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body) VALUES ('message_aaaaaa', 'he', 'custom', 'x', 'x')");
    expect(
      await zernio.createTemplate({
        name: "message_aaaaaa",
        language: "he",
        body: "פרסומת\nשלום {{1}}",
        examples: ["שרה"],
        header: { kind: "image", sampleLink: link },
        footer: "משרד לדוגמה. להסרה השיבו הסר",
      }),
    ).toEqual({ status: "PENDING" });
    expect(fetched).toContain(link);
    expect(standIn.templates()).toMatchObject([
      { name: "message_aaaaaa", status: "PENDING", footer: "משרד לדוגמה. להסרה השיבו הסר", header: { format: "image", mimeType: "image/jpeg", size: 100 } },
    ]);
    expect(await zernio.templateStatus("message_aaaaaa", "he")).toBe("PENDING");

    await vi.waitFor(async () => expect(await templateStatusInCrm("message_aaaaaa")).toBe("APPROVED"), WAIT);
    expect(await zernio.templateStatus("message_aaaaaa", "he")).toBe("APPROVED");
    expect(standIn.alarms()).toEqual([]);
  });

  it("turns a template down when asked, and leaves the verdict to the server's check when the webhook is held", async () => {
    standIn.toggles.rejectNextTemplate = true;
    standIn.toggles.verdictsByPollOnly = true;
    await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body) VALUES ('message_bbbbbb', 'he', 'custom', 'x', 'x')");
    await zernio.createTemplate({ name: "message_bbbbbb", language: "he", body: "עדכון לטיסה", examples: [] });

    await vi.waitFor(async () => expect(await zernio.templateStatus("message_bbbbbb", "he")).toBe("REJECTED"), WAIT);
    await sleep(200);
    expect(await templateStatusInCrm("message_bbbbbb")).toBe("PENDING");
    expect(standIn.toggles.rejectNextTemplate).toBe(false);
  });

  it("refuses a sample its link doesn't serve", async () => {
    await expect(
      zernio.createTemplate({
        name: "message_cccccc",
        language: "he",
        body: "x",
        examples: [],
        header: { kind: "image", sampleLink: `${base}/api/media/${"x".repeat(43)}` },
      }),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_HEADER_SAMPLE" });
    expect(standIn.templates()).toEqual([]);
  });

  it("keeps its templates when the sandbox starts again", async () => {
    await approvedTemplate("message_dddddd");
    const again = standInFor(path.join(dir, "zernio"));
    expect(again.templates().map((template) => [template.name, template.status])).toEqual([["message_dddddd", "APPROVED"]]);
  });
});

describe("sends", () => {
  it("fetches the file, answers with WhatsApp's id, and the CRM sees it delivered and then read", async () => {
    const link = await picture();
    await approvedTemplate("message_eeeeee", link);
    const { messageId } = await zernio.sendTemplate({ to: "972500000401", name: "message_eeeeee", language: "he", params: ["אורי"], headerLink: link });
    await sentInCrm(messageId, "972500000401");

    await vi.waitFor(async () => expect(await crmMessage(messageId)).toEqual({ status: "read", failure: null }), WAIT);
    expect(standIn.sends()).toMatchObject([
      {
        id: messageId,
        to: "972500000401",
        template: "message_eeeeee",
        params: ["אורי"],
        refused: null,
        text: "פרסומת\nשלום אורי",
        header: { link, mimeType: "image/jpeg", size: 100, problem: null },
        receipts: ["delivered", "read"],
      },
    ]);
    // Once for WhatsApp's review, once for the send.
    expect(fetched.filter((url) => url === link)).toHaveLength(2);
    expect(standIn.alarms()).toEqual([]);
  });

  it("fails a send with WhatsApp's block (131050) when asked, and the CRM puts the number on its opt-out list", async () => {
    await approvedTemplate("message_ffffff");
    standIn.toggles.blockNextSend = true;
    const { messageId } = await zernio.sendTemplate({ to: "972500000402", name: "message_ffffff", language: "he", params: ["נועה"] });
    await sentInCrm(messageId, "972500000402");

    await vi.waitFor(async () => expect(await optOuts()).toEqual([{ phone: "972500000402", reason: "whatsapp-block" }]), WAIT);
    expect(await crmMessage(messageId)).toEqual({ status: "failed", failure: "blocked" });
    expect(standIn.sends()[0]!.receipts).toEqual(["failed 131050"]);
  });

  it("fails a send whose file can't be fetched (131053)", async () => {
    const link = await picture();
    await approvedTemplate("message_gggggg", link);
    const gone = `${base}/api/media/${"x".repeat(43)}`;
    const { messageId } = await zernio.sendTemplate({ to: "972500000403", name: "message_gggggg", language: "he", params: ["אבי"], headerLink: gone });
    await sentInCrm(messageId, "972500000403");

    await vi.waitFor(async () => expect(await crmMessage(messageId)).toEqual({ status: "failed", failure: "meta:131053" }), WAIT);
    expect(standIn.sends()[0]!.header).toEqual({ link: gone, mimeType: null, size: null, problem: "HTTP 404" });
  });

  it("posts a reply asking to stop, and the CRM puts the number on its opt-out list", async () => {
    await approvedTemplate("message_hhhhhh");
    const { messageId } = await zernio.sendTemplate({ to: "972500000404", name: "message_hhhhhh", language: "he", params: ["תמר"] });

    expect(await standIn.reply(messageId, "הסר")).toBe(true);
    expect(await optOuts()).toEqual([{ phone: "972500000404", reason: "replied-stop" }]);
    expect(standIn.sends()[0]!.replies).toEqual(["הסר"]);
    expect(await standIn.reply("wamid.unknown", "הסר")).toBe(false);
  });

  it("answers 'too many requests' when asked, and refuses what WhatsApp would refuse", async () => {
    await approvedTemplate("message_iiiiii");
    standIn.toggles.busyNextSend = true;
    const send = { to: "972500000404", name: "message_iiiiii", language: "he" };
    await expect(zernio.sendTemplate({ ...send, params: ["תמר"] })).rejects.toMatchObject({ status: 429, code: "HTTP_429" });
    await expect(zernio.sendTemplate({ ...send, params: [] })).rejects.toMatchObject({ status: 400, code: "INVALID_TEMPLATE_PARAMS" });
    await expect(zernio.sendTemplate({ ...send, name: "message_none", params: [] })).rejects.toMatchObject({ status: 404, code: "TEMPLATE_NOT_FOUND" });

    expect(standIn.sends().map((entry) => entry.refused)).toEqual([
      "Template not found",
      "Values: the template has 1, the send 0",
      "Rate limit exceeded. Please retry after 60 seconds.",
    ]);
    expect(standIn.alarms()).toEqual([]);
  });

  it("refuses a value WhatsApp refuses: empty, or with a line break, a tab or more than 4 spaces in a row", async () => {
    // Two values, as in a ready template: the first name, then the office's text.
    await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body) VALUES ('message_kkkkkk', 'he', 'custom', 'x', 'x')");
    await zernio.createTemplate({
      name: "message_kkkkkk",
      language: "he",
      body: "שלום {{1}}, עדכון לגבי הנסיעה:\n{{2}}\nלשאלות השיבו להודעה.",
      examples: ["שרה", "שעת ההמראה עודכנה."],
    });
    await vi.waitFor(async () => expect(await templateStatusInCrm("message_kkkkkk")).toBe("APPROVED"), WAIT);
    const send = { to: "972500000401", name: "message_kkkkkk", language: "he" };
    const refused = ["נשארו מקומות.\nלפרטים השיבו.", "נשארו מקומות.\tלפרטים השיבו.", `נשארו מקומות.${" ".repeat(5)}לפרטים השיבו.`, "   "];
    for (const text of refused) {
      await expect(zernio.sendTemplate({ ...send, params: ["אורי", text] })).rejects.toMatchObject({ status: 400, code: "INVALID_TEMPLATE_PARAMS" });
    }
    // Four spaces in a row are still a value WhatsApp takes.
    const fourSpaces = `נשארו מקומות.${" ".repeat(4)}לפרטים השיבו.`;
    const { messageId } = await zernio.sendTemplate({ ...send, params: ["אורי", fourSpaces] });

    expect(standIn.sends().map((entry) => entry.refused)).toEqual([
      null,
      "Value 2 is empty, which WhatsApp refuses",
      "Value 2 has more than 4 spaces in a row, which WhatsApp refuses",
      "Value 2 has a tab, which WhatsApp refuses",
      "Value 2 has a line break, which WhatsApp refuses",
    ]);
    expect(standIn.sends()[0]).toMatchObject({ id: messageId, text: `שלום אורי, עדכון לגבי הנסיעה:\n${fourSpaces}\nלשאלות השיבו להודעה.` });
    expect(standIn.alarms()).toEqual([]);
  });
});

describe("the alarm", () => {
  it("goes off on a call it doesn't know, a wrong key, another account, and a file link off this computer, which it never fetches", async () => {
    const terminal = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const call = (route: string, key = KEY) =>
      fetch(`${base}/zernio/api/v1${route}`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: "{}" });
    expect((await call("/whatsapp/messages")).status).toBe(404);
    expect((await call("/whatsapp/templates", "wrong-key")).status).toBe(401);
    const elsewhere = createZernioClient({ apiKey: KEY, accountId: "another-account", baseUrl: `${base}/zernio/api/v1` });
    await expect(elsewhere.templateStatus("message_x", "he")).rejects.toMatchObject({ status: 403 });
    await expect(
      zernio.createTemplate({ name: "message_jjjjjj", language: "he", body: "x", examples: [], header: { kind: "image", sampleLink: "https://example.com/trip.jpg" } }),
    ).rejects.toMatchObject({ status: 400 });

    expect(fetched.some((url) => url.includes("example.com"))).toBe(false);
    expect(standIn.alarms()).toEqual([
      "POST /zernio/api/v1/whatsapp/messages: a call the stand-in doesn't know",
      "POST /zernio/api/v1/whatsapp/templates: a missing or wrong API key",
      "GET /zernio/api/v1/whatsapp/templates/message_x: another account (another-account)",
      "POST /zernio/api/v1/whatsapp/templates: a sample link off this computer: https://example.com/trip.jpg",
    ]);
    // The terminal says it too.
    expect(terminal).toHaveBeenCalledTimes(4);
    terminal.mockRestore();
  });
});
