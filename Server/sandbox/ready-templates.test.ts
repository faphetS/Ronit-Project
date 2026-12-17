import { existsSync, statSync } from "node:fs";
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
import { createMediaRouter, storeMedia, type MediaKind } from "../src/domains/greetings/message-media.js";
import {
  ensureReadyTemplates,
  READY_VARIANTS,
  readyBody,
  readyFilledBody,
  readyFooter,
  readyParams,
  readyTemplateName,
  runTemplateChecks,
  type ReadyTemplateDeps,
} from "../src/domains/greetings/ready-templates.js";
import { createZernioClient, type ZernioClient } from "../src/domains/greetings/zernio.client.js";
import { createZernioWebhookRouter } from "../src/domains/greetings/zernio.webhook.js";
import { SAMPLE_FILES_DIR } from "./config.js";
import { resetCrmAndZernio } from "./crm.js";
import { createStandInZernio, type ZernioStandIn } from "./zernio.js";

const KEY = "ready-test-key";
const ACCOUNT = "ready-test-account";
const SECRET = "ready-test-secret";
/** A made-up sender, in place of MESSAGES_SENDER_NAME. */
const SENDER = "משרד לדוגמה";
/** Short, but long enough that a template is still in review right after it's made. */
const TIMING = { reviewMs: 300, deliveredMs: 200, readMs: 400 };
const WAIT = { timeout: 5_000 };
/** The first bytes of a JPEG, padded to 100 bytes: a message's own picture. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(96)]);
/** Each header kind's sample, as committed in Server/public/ready-samples. */
const SAMPLES: Record<MediaKind, { file: string; mimeType: string }> = {
  image: { file: "sample.jpg", mimeType: "image/jpeg" },
  video: { file: "sample.mp4", mimeType: "video/mp4" },
  document: { file: "sample.pdf", mimeType: "application/pdf" },
};
const READY_NAMES = READY_VARIANTS.map(readyTemplateName).sort();

let db: TestDb;
let server: Server;
let base: string;
let dir: string;
/** The server's message files (MESSAGE_MEDIA_DIR): a folder of its own, as in the sandbox, so a reset can remove it. */
let media: string;
let standIn: ZernioStandIn;
let zernio: ZernioClient;

beforeAll(async () => {
  db = await createTestDb();
  // The stand-in beside the server's own file route and webhook, as in the sandbox.
  const app = express();
  app.use("/zernio", (req, res, next) => standIn.api(req, res, next));
  app.use("/api/media", createMediaRouter({ db: async () => db, dir: () => media }));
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
  dir = await mkdtemp(path.join(os.tmpdir(), "ready-templates-"));
  media = path.join(dir, "message-media");
  standIn = createStandInZernio({
    apiKey: KEY,
    accountId: ACCOUNT,
    webhookSecret: SECRET,
    webhookUrl: `${base}/api/zernio/webhook`,
    mediaUrl: `${base}/api/media`,
    dataDir: path.join(dir, "zernio"),
    timing: TIMING,
  });
  zernio = createZernioClient({ apiKey: KEY, accountId: ACCOUNT, baseUrl: `${base}/zernio/api/v1` });
  return async () => {
    standIn.reset();
    await rm(dir, { recursive: true, force: true });
  };
});

/** What sending.ts gives the templates job, with this test's stand-in and folders. */
function readyDeps(): ReadyTemplateDeps {
  return {
    db,
    zernio,
    language: "he",
    senderName: SENDER,
    mediaDir: media,
    mediaPublicUrl: `${base}/api/media`,
    samplesDir: SAMPLE_FILES_DIR,
    now: () => new Date(),
  };
}

/** Waits until the CRM has all 8 ready templates, approved: the stand-in's verdicts came in on the webhook. */
async function allApproved(): Promise<void> {
  await vi.waitFor(async () => {
    const { rows } = await db.query<{ status: string; n: number }>(
      "SELECT status, count(*)::int AS n FROM whatsapp_templates WHERE purpose = 'ready' GROUP BY status",
    );
    expect(rows).toEqual([{ status: "APPROVED", n: 8 }]);
  }, WAIT);
}

describe("the ready templates at the stand-in Zernio", () => {
  it("have their three samples where the sandbox looks for them", () => {
    for (const sample of Object.values(SAMPLES)) expect(existsSync(path.join(SAMPLE_FILES_DIR, sample.file))).toBe(true);
  });

  it("are made by the templates job with their samples, in the shape the stand-in takes, and approved a moment later", async () => {
    await runTemplateChecks(readyDeps());

    const made = new Map(standIn.templates().map((template) => [template.name, template]));
    expect([...made.keys()].sort()).toEqual(READY_NAMES);
    for (const variant of READY_VARIANTS) {
      const template = made.get(readyTemplateName(variant))!;
      expect(template).toMatchObject({
        language: "he",
        category: "MARKETING",
        body: readyBody(variant.isAd, SENDER),
        footer: readyFooter(variant.isAd, SENDER),
      });
      if (variant.kind === null) {
        expect(template.header).toBeNull();
      } else {
        // The stand-in fetched the sample from the server's file route, as Zernio does for WhatsApp's review.
        const sample = SAMPLES[variant.kind];
        expect(template.header).toEqual({
          format: variant.kind,
          link: expect.stringContaining(`${base}/api/media/`),
          mimeType: sample.mimeType,
          size: statSync(path.join(SAMPLE_FILES_DIR, sample.file)).size,
        });
      }
    }
    // Each sample is stored once, and both wordings' templates use it.
    for (const kind of ["image", "video", "document"] as const) {
      expect(made.get(readyTemplateName({ isAd: true, kind }))!.header!.link).toBe(made.get(readyTemplateName({ isAd: false, kind }))!.header!.link);
    }
    const { rows: samples } = await db.query<{ file_name: string }>(
      "SELECT file_name FROM message_media WHERE created_by IS NULL ORDER BY file_name",
    );
    expect(samples.map((row) => row.file_name)).toEqual(["ready-sample.jpg", "ready-sample.mp4", "ready-sample.pdf"]);

    await allApproved();
    expect(standIn.alarms()).toEqual([]);
  });

  it("carry a message's two values and its own file to the stand-in, filled into the template as the person reads it", async () => {
    await runTemplateChecks(readyDeps());
    await allApproved();
    const own = await storeMedia(db, media, { bytes: JPEG, type: "image/jpeg", fileName: "trip.jpg", createdBy: null, now: new Date() });
    const link = `${base}/api/media/${own.token}`;
    const ad = readyParams("שרה", "ההרשמה לטיסה נפתחה.\nנשארו מקומות אחרונים.")!;
    const plain = readyParams(null, "שעת ההמראה עודכנה ל-06:30.")!;
    // The text is one paragraph, as WhatsApp takes it, and "רב" stands in for a missing first name.
    expect(ad).toEqual(["שרה", "ההרשמה לטיסה נפתחה. נשארו מקומות אחרונים."]);
    expect(plain).toEqual(["רב", "שעת ההמראה עודכנה ל-06:30."]);

    const first = await zernio.sendTemplate({ to: "972500000201", name: "ready_v1_ad_image", language: "he", params: ad, headerLink: link });
    const second = await zernio.sendTemplate({ to: "972500000301", name: "ready_v1_plain_text", language: "he", params: plain });

    // The stand-in fetches the file after it answers, as WhatsApp does for each send.
    await vi.waitFor(() => expect(standIn.sends()[1]!.header).toEqual({ link, mimeType: "image/jpeg", size: JPEG.length, problem: null }), WAIT);
    expect(standIn.sends()).toMatchObject([
      { id: second.messageId, template: "ready_v1_plain_text", params: plain, refused: null, text: readyFilledBody(false, SENDER, plain), footer: null, header: null },
      { id: first.messageId, template: "ready_v1_ad_image", params: ad, refused: null, text: readyFilledBody(true, SENDER, ad), footer: readyFooter(true, SENDER) },
    ]);
    // What the person reads, which is also the CRM's history of the message (messages.body).
    expect(standIn.sends()[0]!.text).toBe(
      "שלום רב, עדכון ממשרד לדוגמה (אור הצדיק) לגבי הנסיעה לאומן:\nשעת ההמראה עודכנה ל-06:30.\nלשאלות אפשר להשיב להודעה הזאת.",
    );
    expect(standIn.alarms()).toEqual([]);
  });

  it("are adopted when the CRM lost them but the stand-in kept them: its 409, then its status", async () => {
    await runTemplateChecks(readyDeps());
    await allApproved();
    await db.query("DELETE FROM whatsapp_templates WHERE purpose = 'ready'");

    const outcome = await ensureReadyTemplates(readyDeps());
    expect({ ...outcome, adopted: [...outcome.adopted].sort() }).toEqual({ created: [], adopted: READY_NAMES, skipped: [], failed: [] });
    expect(standIn.templates()).toHaveLength(8);
    await allApproved();
  });

  it("come back by themselves after 'Reset everything', samples and all", async () => {
    await runTemplateChecks(readyDeps());
    await allApproved();

    // What run.ts's reset does, here with the message files' folder only.
    await resetCrmAndZernio(db, { fileDirs: [media], zernio: standIn });
    expect(standIn.templates()).toEqual([]);
    const { rows: left } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM whatsapp_templates");
    expect(left[0]!.n).toBe(0);
    expect(existsSync(media)).toBe(false);

    // The next run makes them all again, with no 409: the stand-in forgot them too.
    await runTemplateChecks(readyDeps());
    expect(standIn.templates().map((template) => template.name).sort()).toEqual(READY_NAMES);
    await allApproved();
    const { rows: samples } = await db.query<{ id: string }>("SELECT id FROM message_media WHERE created_by IS NULL");
    expect(samples).toHaveLength(3);
    for (const { id } of samples) expect(existsSync(path.join(media, id))).toBe(true);
    expect(standIn.alarms()).toEqual([]);
  });
});
