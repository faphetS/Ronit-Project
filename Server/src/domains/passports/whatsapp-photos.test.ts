import { createHmac } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { createZernioWebhookRouter } from "../greetings/zernio.webhook.js";
import { photoIntakeSettings, storeIncomingPhotos, testList, type IncomingMessageEvent, type PhotoIntakeConfig, type PhotoIntakeSettings } from "./whatsapp-photos.js";

const NOW = new Date("2026-11-08T10:00:00Z");
const LIVE: PhotoIntakeSettings = { accountId: "acc-ronit", allowedNumbers: null };
type Message = NonNullable<IncomingMessageEvent["message"]>;

function event(overrides: Partial<Message> = {}, accountId = "acc-ronit"): IncomingMessageEvent {
  return {
    account: { accountId },
    message: {
      conversationId: "conv-1",
      platform: "whatsapp",
      platformMessageId: "wamid.A",
      direction: "incoming",
      sentAt: "2026-11-08T09:59:00Z",
      sender: { name: "Sara", phoneNumber: "+972501111111" },
      attachments: [{ type: "image", mimeType: "image/jpeg", url: "/v1/whatsapp/media/m1" }],
      ...overrides,
    },
  };
}

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
});

async function stored() {
  const { rows } = await db.query<Record<string, unknown>>(
    "SELECT message_key, channel, chat_id, message_id, sender_phone, sender_name, media_ref, mime_type FROM whatsapp_photos ORDER BY message_key",
  );
  return rows;
}

describe("storeIncomingPhotos", () => {
  it("stores a customer's photo, once", async () => {
    expect(await storeIncomingPhotos(db, event(), LIVE, NOW)).toBe(1);
    expect(await storeIncomingPhotos(db, event(), LIVE, NOW)).toBe(0);
    expect(await stored()).toEqual([
      {
        message_key: "wamid.A#0",
        channel: "zernio",
        chat_id: "conv-1",
        message_id: "wamid.A",
        sender_phone: "972501111111",
        sender_name: "Sara",
        media_ref: "/v1/whatsapp/media/m1",
        mime_type: "image/jpeg",
      },
    ]);
  });

  it("takes each image of a message, an image sent as a file too, and nothing else", async () => {
    const attachments = [
      { type: "image", mimeType: "image/png", url: "/v1/whatsapp/media/m1" },
      { type: "file", mimeType: "image/jpeg", url: "/v1/whatsapp/media/m2" },
      { type: "file", mimeType: "application/pdf", url: "/v1/whatsapp/media/m3" },
      { type: "sticker", mimeType: "image/webp", url: "/v1/whatsapp/media/m4" },
      { type: "image", mimeType: "image/png", url: "https://elsewhere.example/m5" },
    ];
    expect(await storeIncomingPhotos(db, event({ attachments }), LIVE, NOW)).toBe(2);
    expect((await stored()).map((row) => row.message_key)).toEqual(["wamid.A#0", "wamid.A#1"]);
  });

  it("ignores text, the team's own messages, other accounts, old messages, and everything while off", async () => {
    expect(await storeIncomingPhotos(db, event({ attachments: [] }), LIVE, NOW)).toBe(0);
    expect(await storeIncomingPhotos(db, event({ direction: "outgoing" }), LIVE, NOW)).toBe(0);
    expect(await storeIncomingPhotos(db, event({}, "acc-other"), LIVE, NOW)).toBe(0);
    expect(await storeIncomingPhotos(db, event({ sentAt: "2026-11-07T09:00:00Z" }), LIVE, NOW)).toBe(0);
    expect(await storeIncomingPhotos(db, event(), null, NOW)).toBe(0);
    expect(await stored()).toEqual([]);
  });

  it("in test mode reads only the numbers on the list", async () => {
    const test: PhotoIntakeSettings = { accountId: "acc-ronit", allowedNumbers: new Set(["972502222222"]) };
    expect(await storeIncomingPhotos(db, event(), test, NOW)).toBe(0);
    expect(await storeIncomingPhotos(db, event({ sender: { name: "Dana", phoneNumber: "+972502222222" } }), test, NOW)).toBe(1);
    expect(await storeIncomingPhotos(db, event({ platformMessageId: "wamid.B", sender: { name: "No number", phoneNumber: null } }), test, NOW)).toBe(0);
  });

  it("stops at 20 photos per conversation per hour", async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ type: "image", mimeType: "image/jpeg", url: `/v1/whatsapp/media/m${i}` }));
    expect(await storeIncomingPhotos(db, event({ attachments: many }), LIVE, NOW)).toBe(20);
    expect(await storeIncomingPhotos(db, event({ platformMessageId: "wamid.B" }), LIVE, NOW)).toBe(0);

    const nextHour = new Date(NOW.getTime() + 3_600_001);
    expect(await storeIncomingPhotos(db, event({ platformMessageId: "wamid.C", sentAt: "2026-11-08T11:00:00Z" }), LIVE, nextHour)).toBe(1);
  });
});

describe("the Zernio webhook", () => {
  it("stores a signed photo event once, answers at once, and starts the reading", async () => {
    const photosArrived = vi.fn();
    const app = express();
    app.use("/api/zernio/webhook", express.raw({ type: "application/json", limit: "100kb" }));
    app.use(
      "/api/zernio",
      createZernioWebhookRouter({
        db: async () => db,
        secret: () => "s3cret",
        accountId: () => "acc-ronit",
        now: () => NOW,
        photoIntake: () => LIVE,
        photosArrived,
      }),
    );
    const body = JSON.stringify({ id: "evt-1", event: "message.received", ...event() });
    const deliver = () =>
      request(app)
        .post("/api/zernio/webhook")
        .set("Content-Type", "application/json")
        .set("X-Zernio-Signature", createHmac("sha256", "s3cret").update(body).digest("hex"))
        .send(body);

    await deliver().expect(200);
    await deliver().expect(200);

    expect(await stored()).toHaveLength(1);
    expect(photosArrived).toHaveBeenCalledTimes(1);
  });
});

describe("photoIntakeSettings", () => {
  const base: PhotoIntakeConfig = {
    passportsEnabled: true,
    mode: "live",
    filesKey: Buffer.alloc(32, 1),
    zernioApiKey: "key-1",
    accountId: "acc-ronit",
    allowedNumbers: "",
  };

  it("is off unless everything is in place", () => {
    expect(photoIntakeSettings({ ...base, mode: "off" })).toBeNull();
    expect(photoIntakeSettings({ ...base, passportsEnabled: false })).toBeNull();
    expect(photoIntakeSettings({ ...base, filesKey: null })).toBeNull();
    expect(photoIntakeSettings({ ...base, zernioApiKey: undefined })).toBeNull();
    expect(photoIntakeSettings({ ...base, accountId: undefined })).toBeNull();
  });

  it("reads everyone in live mode", () => {
    expect(photoIntakeSettings(base)).toEqual({ accountId: "acc-ronit", allowedNumbers: null });
  });

  it("reads only the listed numbers in test mode", () => {
    const settings = photoIntakeSettings({ ...base, mode: "test", allowedNumbers: "0502222222, +972 50-333-3333" });
    expect(settings?.allowedNumbers).toEqual(new Set(["972502222222", "972503333333"]));
  });

  it("reads the test list the same way everywhere", () => {
    expect(testList("0502222222, +972 50-333-3333, all, ")).toEqual(new Set(["972502222222", "972503333333"]));
  });

  it("reads nobody in test mode when the list is 'all' or empty", () => {
    expect(photoIntakeSettings({ ...base, mode: "test", allowedNumbers: "all" })?.allowedNumbers).toEqual(new Set());
    expect(photoIntakeSettings({ ...base, mode: "test", allowedNumbers: "" })?.allowedNumbers).toEqual(new Set());
  });
});
