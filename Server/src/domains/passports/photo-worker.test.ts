import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { buildTd3 } from "../../lib/passport-mrz.fixture.js";
import type { PassportReading } from "../../lib/passport-reader.js";
import { ZernioError } from "../greetings/zernio.client.js";
import type { IntakeDeps } from "./passport.intake.service.js";
import { createPhotoWorker, processDuePhotos, replyText, sendPendingReplies, type PhotoSource, type PhotoWorkerDeps, type ReplySender } from "./photo-worker.js";
import { storeIncomingPhotos, type IncomingMessageEvent } from "./whatsapp-photos.js";
import { permanentDownloadFailure } from "./zernio-inbox.js";

const START = new Date("2026-11-08T10:00:00Z");
const KEY = randomBytes(32);
const SARA_MRZ = buildTd3({ surname: "COHEN", givenNames: "SARAH", number: "31195855", nationality: "ISR", birth: "900514", sex: "F", expiry: "310309" });
const TEXTS = { received: "תודה רבה! הדרכון של {שם} התקבל ונשמר אצלנו 🙏", unreadable: "אפשר צילום ברור יותר?" };

function saraReading(overrides: Partial<PassportReading> = {}): PassportReading {
  return {
    isPassport: true,
    confidence: 0.95,
    documentNumber: "31195855",
    surnameLatin: "COHEN",
    givenNamesLatin: "SARAH",
    surnameHebrew: "כהן",
    givenNamesHebrew: "שרה",
    nationality: "ISR",
    sex: "F",
    birthDate: "1990-05-14",
    issueDate: "2021-03-10",
    expiryDate: "2031-03-09",
    mrzLine1: SARA_MRZ.line1,
    mrzLine2: SARA_MRZ.line2,
    ...overrides,
  };
}

interface FakeChannel extends PhotoSource, ReplySender {
  media: Map<string, Buffer>;
  sent: Array<{ chatId: string; text: string }>;
  failDownloads: number;
  failReplies: number;
}

function fakeChannel(): FakeChannel {
  const channel: FakeChannel = {
    media: new Map(),
    sent: [],
    failDownloads: 0,
    failReplies: 0,
    async downloadPhoto(photo) {
      if (channel.failDownloads > 0) {
        channel.failDownloads -= 1;
        throw new ZernioError(503, "HTTP_503", "busy");
      }
      const bytes = channel.media.get(photo.mediaRef);
      if (!bytes) throw new ZernioError(400, "HTTP_400", "Meta no longer has it");
      return { bytes, mimeType: "image/jpeg" };
    },
    isPermanent: permanentDownloadFailure,
    async sendReply(chatId, text) {
      if (channel.failReplies > 0) {
        channel.failReplies -= 1;
        throw new ZernioError(500, "HTTP_500", "down");
      }
      channel.sent.push({ chatId, text });
      return { messageId: `wamid.reply.${channel.sent.length}` };
    },
  };
  return channel;
}

let db: TestDb;
let filesDir: string;
let clock: Date;
let channel: FakeChannel;
const readPhoto = vi.fn<IntakeDeps["readPhoto"]>();

function deps(): PhotoWorkerDeps {
  return { intake: { db, filesDir, filesKey: KEY, readPhoto, minConfidence: 0.8, now: () => clock }, source: channel, sender: channel, texts: TEXTS };
}

/** Phase 1: WhatsApp is read-only, so the worker has no sender. */
function readOnlyDeps(): PhotoWorkerDeps {
  return { ...deps(), sender: null };
}

const minutes = (n: number) => new Date(clock.getTime() + n * 60_000);

async function run(): Promise<void> {
  await processDuePhotos(deps());
  await sendPendingReplies(deps());
}

/** A photo arrives on the webhook, the way Zernio sends it. */
async function photoArrives(id: string, sentAt: Date = clock): Promise<void> {
  const url = `/v1/whatsapp/media/${id}`;
  channel.media.set(url, Buffer.from(`photo ${id}`));
  const event: IncomingMessageEvent = {
    account: { accountId: "acc-ronit" },
    message: {
      conversationId: "conv-1",
      platform: "whatsapp",
      platformMessageId: `wamid.${id}`,
      direction: "incoming",
      sentAt: sentAt.toISOString(),
      sender: { name: "Sara", phoneNumber: "+972501111111" },
      attachments: [{ type: "image", mimeType: "image/jpeg", url }],
    },
  };
  expect(await storeIncomingPhotos(db, event, { accountId: "acc-ronit", allowedNumbers: null }, clock)).toBe(1);
}

async function photoRows() {
  const { rows } = await db.query<{ message_key: string; status: string; attempts: number; next_try_at: Date; intake_id: string | null }>(
    "SELECT message_key, status, attempts, next_try_at, intake_id FROM whatsapp_photos ORDER BY message_key",
  );
  return rows;
}

async function intakeRows() {
  const { rows } = await db.query<{
    status: string;
    reply: string | null;
    reply_sent_at: Date | null;
    reply_message_id: string | null;
    reply_failure: string | null;
  }>("SELECT status, reply, reply_sent_at, reply_message_id, reply_failure FROM passport_intakes ORDER BY created_at");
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
  filesDir = await mkdtemp(join(tmpdir(), "photos-"));
  clock = START;
  channel = fakeChannel();
  readPhoto.mockReset();
  readPhoto.mockResolvedValue(saraReading());
});
afterEach(async () => {
  await rm(filesDir, { recursive: true, force: true });
});

describe("the photo worker", () => {
  it("files a customer's passport and thanks them by the passport's name, once", async () => {
    await photoArrives("m1");
    await run();
    await run();

    expect(await photoRows()).toMatchObject([{ message_key: "wamid.m1#0", status: "done" }]);
    expect(await intakeRows()).toMatchObject([{ status: "new-card", reply: "received", reply_message_id: "wamid.reply.1", reply_failure: null }]);
    expect(channel.sent).toEqual([{ chatId: "conv-1", text: "תודה רבה! הדרכון של שרה כהן התקבל ונשמר אצלנו 🙏" }]);
  });

  it("asks for a clearer photo at most once an hour per conversation", async () => {
    readPhoto.mockResolvedValue(saraReading({ mrzLine2: null }));
    await photoArrives("m1");
    await photoArrives("m2");
    await run();

    expect(channel.sent).toEqual([{ chatId: "conv-1", text: TEXTS.unreadable }]);
    expect((await intakeRows()).map((row) => row.reply_failure)).toEqual([null, "asked-recently"]);

    clock = minutes(61);
    await photoArrives("m3");
    await run();
    expect(channel.sent).toHaveLength(2);
  });

  it("says nothing about a photo that isn't a passport", async () => {
    readPhoto.mockResolvedValue(saraReading({ isPassport: false }));
    await photoArrives("m1");
    await run();

    expect(await intakeRows()).toMatchObject([{ status: "not-passport", reply: null }]);
    expect(channel.sent).toEqual([]);
  });

  it("tries a failed download again after 1, 5, 15 and 60 minutes, then gives up without a reply", async () => {
    channel.failDownloads = 5;
    await photoArrives("m1");
    for (const delay of [1, 5, 15, 60]) {
      await run();
      const [row] = await photoRows();
      expect(row).toMatchObject({ status: "pending" });
      expect(row!.next_try_at).toEqual(minutes(delay));
      clock = minutes(delay);
    }
    await run();

    expect(await photoRows()).toMatchObject([{ status: "failed", attempts: 5, intake_id: null }]);
    expect(await intakeRows()).toEqual([]);
    expect(channel.sent).toEqual([]);
  });

  it("gives up at once when Meta no longer has the photo", async () => {
    await photoArrives("m1");
    channel.media.clear();
    await run();

    expect(await photoRows()).toMatchObject([{ status: "failed", attempts: 1 }]);
  });

  it("doesn't send a reply again after a failed send", async () => {
    channel.failReplies = 1;
    await photoArrives("m1");
    await run();
    await run();

    expect(await intakeRows()).toMatchObject([{ status: "new-card", reply_sent_at: null, reply_failure: "HTTP_500" }]);
    expect(channel.sent).toEqual([]);
  });

  it("doesn't answer once WhatsApp's 24 hours are over", async () => {
    await photoArrives("m1", minutes(-23 * 60));
    clock = minutes(2 * 60);
    await run();

    expect(await intakeRows()).toMatchObject([{ status: "new-card", reply_failure: "window-closed" }]);
    expect(channel.sent).toEqual([]);
  });

  it("read-only, with no sender: files the passport, records no reply, sends nothing, and forgets the link", async () => {
    await photoArrives("m1");
    await createPhotoWorker(readOnlyDeps()).run();

    expect(await photoRows()).toMatchObject([{ status: "done" }]);
    expect(await intakeRows()).toMatchObject([{ status: "new-card", reply: null, reply_sent_at: null }]);
    expect((await db.query("SELECT media_ref FROM whatsapp_photos")).rows).toEqual([{ media_ref: "" }]);
    expect(channel.sent).toEqual([]);
  });

  it("read-only: an unreadable passport records no request for a clearer photo", async () => {
    readPhoto.mockResolvedValue(saraReading({ mrzLine2: null }));
    await photoArrives("m1");
    await createPhotoWorker(readOnlyDeps()).run();

    expect(await intakeRows()).toMatchObject([{ status: "unreadable", reply: null }]);
    expect(channel.sent).toEqual([]);
  });

  it("runs once more when started during a run, never twice at once", async () => {
    const worker = createPhotoWorker(deps());
    await photoArrives("m1");
    await Promise.all([worker.run(), worker.run()]);

    expect(channel.sent).toHaveLength(1);
  });
});

describe("replyText", () => {
  it("names the passport's holder in Hebrew, or in Latin letters in title case", () => {
    expect(replyText(TEXTS, { reply: "received", extracted: { reading: saraReading() } }, START)).toBe(
      "תודה רבה! הדרכון של שרה כהן התקבל ונשמר אצלנו 🙏",
    );
    const latinOnly = saraReading({ surnameHebrew: null, givenNamesHebrew: null });
    expect(replyText(TEXTS, { reply: "received", extracted: { reading: latinOnly } }, START)).toBe(
      "תודה רבה! הדרכון של Sarah Cohen התקבל ונשמר אצלנו 🙏",
    );
    expect(replyText(TEXTS, { reply: "unreadable", extracted: null }, START)).toBe(TEXTS.unreadable);
  });
});
