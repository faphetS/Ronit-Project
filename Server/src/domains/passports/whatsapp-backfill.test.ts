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
import { GreenApiError, type GreenApiHistoryMessage } from "./greenapi-client.js";
import { storeGreenApiPhoto } from "./greenapi-photos.js";
import type { IntakeDeps } from "./passport.intake.service.js";
import type { PhotoSource } from "./photo-worker.js";
import { runBackfill, type BackfillDeps } from "./whatsapp-backfill.js";

/** Made-up people, numbers and ids only. */
const NOW = new Date("2026-12-10T08:00:00Z");
const WINDOW = { since: new Date("2026-11-10T00:00:00Z"), until: new Date("2026-12-09T12:00:00Z") };
const KEY = randomBytes(32);
const SARA_CHAT = "972501111111@c.us";
const FAMILY_CHAT = "972502222222@c.us";
const TEXT_CHAT = "972503333333@c.us";
const GROUP = "120363000000000001@g.us";
const at = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

interface Person {
  surname: string;
  given: string;
  hebrewSurname: string;
  hebrewGiven: string;
  number: string;
  birth: string;
  sex: "F" | "M";
}
const SARA: Person = { surname: "COHEN", given: "SARAH", hebrewSurname: "כהן", hebrewGiven: "שרה", number: "31195855", birth: "900514", sex: "F" };
const DAVID: Person = { surname: "LEVI", given: "DAVID", hebrewSurname: "לוי", hebrewGiven: "דוד", number: "28833012", birth: "850302", sex: "M" };
const RACHEL: Person = { surname: "LEVI", given: "RACHEL", hebrewSurname: "לוי", hebrewGiven: "רחל", number: "28833013", birth: "870615", sex: "F" };

function readingOf(person: Person): PassportReading {
  const mrz = buildTd3({ surname: person.surname, givenNames: person.given, number: person.number, nationality: "ISR", birth: person.birth, sex: person.sex, expiry: "320101" });
  const birthYear = Number(person.birth.slice(0, 2)) + 1900;
  return {
    isPassport: true,
    confidence: 0.95,
    documentNumber: person.number,
    surnameLatin: person.surname,
    givenNamesLatin: person.given,
    surnameHebrew: person.hebrewSurname,
    givenNamesHebrew: person.hebrewGiven,
    nationality: "ISR",
    sex: person.sex,
    birthDate: `${birthYear}-${person.birth.slice(2, 4)}-${person.birth.slice(4, 6)}`,
    issueDate: "2022-01-02",
    expiryDate: "2032-01-01",
    mrzLine1: mrz.line1,
    mrzLine2: mrz.line2,
  };
}

/** What the AI reads in each made-up photo, by message id. */
const READINGS: Record<string, PassportReading> = {
  SARA1: readingOf(SARA),
  DAVID1: readingOf(DAVID),
  DAVID2: readingOf(DAVID),
  RACHEL1: readingOf(RACHEL),
  CAT1: { ...readingOf(SARA), isPassport: false },
};

function photoMessage(chatId: string, idMessage: string, iso: string, overrides: Record<string, unknown> = {}): GreenApiHistoryMessage {
  return { type: "incoming", idMessage, timestamp: at(iso), typeMessage: "imageMessage", chatId, senderName: "Someone", downloadUrl: "", mimeType: "image/jpeg", ...overrides };
}
function textMessage(chatId: string, idMessage: string, iso: string): GreenApiHistoryMessage {
  return { type: "incoming", idMessage, timestamp: at(iso), typeMessage: "textMessage", chatId };
}

/** Histories newest first, as GreenAPI gives them. */
function standardHistories(): Record<string, GreenApiHistoryMessage[]> {
  return {
    [SARA_CHAT]: [textMessage(SARA_CHAT, "T1", "2026-11-21T10:00:00Z"), photoMessage(SARA_CHAT, "SARA1", "2026-11-20T09:00:00Z")],
    [GROUP]: [photoMessage(GROUP, "GROUP1", "2026-11-20T09:00:00Z")],
    [FAMILY_CHAT]: [
      photoMessage(FAMILY_CHAT, "RACHEL1", "2026-11-25T09:05:00Z"),
      photoMessage(FAMILY_CHAT, "DAVID1", "2026-11-25T09:00:00Z"),
      photoMessage(FAMILY_CHAT, "OLD1", "2026-11-01T09:00:00Z"),
    ],
    [TEXT_CHAT]: [textMessage(TEXT_CHAT, "T2", "2026-11-30T10:00:00Z")],
  };
}

function fakeClient(histories: Record<string, GreenApiHistoryMessage[]>, failing: ReadonlySet<string> = new Set()) {
  const asked: Array<[string, number]> = [];
  return {
    asked,
    client: {
      getChats: async () => Object.keys(histories).map((id) => ({ id })),
      getChatHistory: async (chatId: string, count: number) => {
        asked.push([chatId, count]);
        if (failing.has(chatId)) throw new GreenApiError(500, "HTTP_500", "GreenAPI getChatHistory answered 500");
        return (histories[chatId] ?? []).slice(0, count);
      },
    },
  };
}

function fakeSource(failing: ReadonlySet<string> = new Set()): PhotoSource & { downloads: string[] } {
  const downloads: string[] = [];
  return {
    downloads,
    async downloadPhoto(photo) {
      downloads.push(photo.messageId);
      if (failing.has(photo.messageId)) throw new GreenApiError(500, "HTTP_500", "GreenAPI downloadFile answered 500");
      return { bytes: Buffer.from(`photo:${photo.messageId}`), mimeType: "image/jpeg" };
    },
    isPermanent: () => false,
  };
}

let db: TestDb;
let filesDir: string;
const readPhoto = vi.fn<IntakeDeps["readPhoto"]>();

function deps(overrides: Partial<BackfillDeps> = {}, histories = standardHistories()): BackfillDeps & { asked: Array<[string, number]>; downloads: string[] } {
  const { client, asked } = fakeClient(histories);
  const source = fakeSource();
  return {
    intake: { db, filesDir, filesKey: KEY, readPhoto, minConfidence: 0.8, now: () => NOW },
    client,
    source,
    allowedNumbers: null,
    sleep: async () => {},
    asked,
    downloads: source.downloads,
    ...overrides,
  };
}

async function addCustomer(firstName: string, lastName: string, phone: string | null): Promise<string> {
  const { rows } = await db.query<{ id: string }>("INSERT INTO customers (first_name, last_name, phone, source) VALUES ($1, $2, $3, 'monday') RETURNING id", [
    firstName,
    lastName,
    phone,
  ]);
  return rows[0]!.id;
}

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  filesDir = await mkdtemp(join(tmpdir(), "backfill-"));
  readPhoto.mockReset();
  readPhoto.mockImplementation(async (image) => {
    const id = image.toString().replace("photo:", "");
    const reading = READINGS[id] ?? (id.startsWith("CAT") ? READINGS.CAT1 : undefined);
    if (!reading) throw new Error("no reading for this made-up photo");
    return reading;
  });
});
afterEach(async () => {
  await rm(filesDir, { recursive: true, force: true });
});

describe("runBackfill", () => {
  it("only counts in a dry run: nothing downloaded, read or changed", async () => {
    const run = deps();

    const counts = await runBackfill(run, { ...WINDOW, dryRun: true });

    expect(counts).toMatchObject({ chats: 3, chatErrors: 0, chatsWithPhotos: 2, photos: 3, known: 0, matched: 0, newCards: 0 });
    expect(run.downloads).toEqual([]);
    expect(readPhoto).not.toHaveBeenCalled();
    for (const table of ["passport_intakes", "customers", "passports", "whatsapp_photos"]) {
      expect((await db.query(`SELECT 1 FROM ${table}`)).rows).toEqual([]);
    }
  });

  it("files each chat's passports through the intake, dated by when they were sent, and records each photo as done", async () => {
    const counts = await runBackfill(deps(), { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ chats: 3, chatsWithPhotos: 2, photos: 3, known: 0, notDownloaded: 0, newCards: 3, readingFailed: 0 });
    const passports = await db.query<{ number: string; at: number; via: string }>(
      "SELECT number, extract(epoch FROM received_at)::float8 AS at, received_via AS via FROM passports ORDER BY number",
    );
    expect(passports.rows).toEqual([
      { number: "28833012", at: at("2026-11-25T09:00:00Z"), via: "whatsapp" },
      { number: "28833013", at: at("2026-11-25T09:05:00Z"), via: "whatsapp" },
      { number: "31195855", at: at("2026-11-20T09:00:00Z"), via: "whatsapp" },
    ]);
    const photos = await db.query("SELECT message_key, status, media_ref, (intake_id IS NOT NULL) AS filed FROM whatsapp_photos ORDER BY message_key");
    expect(photos.rows).toEqual([
      { message_key: "greenapi:DAVID1", status: "done", media_ref: "", filed: true },
      { message_key: "greenapi:RACHEL1", status: "done", media_ref: "", filed: true },
      { message_key: "greenapi:SARA1", status: "done", media_ref: "", filed: true },
    ]);
    // No reply is recorded: nothing ever waits to go out.
    expect((await db.query("SELECT 1 FROM passport_intakes WHERE reply IS NOT NULL")).rows).toEqual([]);
  });

  it("gives the number to the card when the chat sent one person's passport, and to no card when it sent a family's", async () => {
    const counts = await runBackfill(deps(), { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ numbersAdded: 1, sharedNumbers: 1 });
    const cards = await db.query("SELECT first_name, phone FROM customers ORDER BY first_name");
    expect(cards.rows).toEqual([
      { first_name: "דוד", phone: null },
      { first_name: "רחל", phone: null },
      { first_name: "שרה", phone: "972501111111" },
    ]);
  });

  it("gives no card the number of one of the business's own phones, even when it sent one person's passport", async () => {
    const run = deps();

    const counts = await runBackfill({ ...run, intake: { ...run.intake, ownNumbers: new Set(["972501111111"]) } }, { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ numbersAdded: 0, sharedNumbers: 1 });
    expect((await db.query("SELECT first_name, phone FROM customers WHERE first_name = 'שרה'")).rows).toEqual([{ first_name: "שרה", phone: null }]);
  });

  it("never changes a number a card already has", async () => {
    const saraId = await addCustomer("שרה", "כהן", "972509999999");

    const counts = await runBackfill(deps(), { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ matched: 1, numbersAdded: 0 });
    expect((await db.query("SELECT phone FROM customers WHERE id = $1", [saraId])).rows).toEqual([{ phone: "972509999999" }]);
  });

  it("skips a photo the live intake already has, and stores nothing for a failed download so a second run tries again", async () => {
    await db.query(
      `INSERT INTO whatsapp_photos (message_key, channel, chat_id, message_id, media_ref, sent_at, status)
       VALUES ('greenapi:SARA1', 'greenapi', $1, 'SARA1', '', $2, 'done')`,
      [SARA_CHAT, new Date("2026-11-20T09:00:00Z")],
    );
    const run = deps({ source: fakeSource(new Set(["DAVID1"])) });

    const counts = await runBackfill(run, { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ photos: 3, known: 1, notDownloaded: 1, newCards: 1 });
    expect((await db.query("SELECT message_key FROM whatsapp_photos ORDER BY message_key")).rows).toEqual([
      { message_key: "greenapi:RACHEL1" },
      { message_key: "greenapi:SARA1" },
    ]);
    // A chat with a photo still to read may hold someone else's passport: its number waits.
    expect((await db.query("SELECT phone FROM customers")).rows).toEqual([{ phone: null }]);

    const second = await runBackfill(deps(), { ...WINDOW, dryRun: false });
    expect(second).toMatchObject({ known: 2, newCards: 1 });
  });

  it("files a photo that isn't a passport without keeping it", async () => {
    const histories = { [SARA_CHAT]: [photoMessage(SARA_CHAT, "CAT1", "2026-11-20T09:00:00Z")] };

    const counts = await runBackfill(deps({}, histories), { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ photos: 1, notPassport: 1, numbersAdded: 0 });
    expect((await db.query("SELECT status, photo_path FROM passport_intakes")).rows).toEqual([{ status: "not-passport", photo_path: null }]);
  });

  it("tries a failed reading twice more at once, and reads it again on a later run, as the server's retries stop at three", async () => {
    readPhoto.mockRejectedValue(new Error("OpenRouter 502"));
    const histories = { [SARA_CHAT]: [photoMessage(SARA_CHAT, "SARA1", "2026-11-20T09:00:00Z")] };

    const counts = await runBackfill(deps({}, histories), { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ readingFailed: 1, numbersAdded: 0, numbersHeld: 0 });
    expect(readPhoto).toHaveBeenCalledTimes(3);
    expect((await db.query("SELECT status, attempts FROM passport_intakes")).rows).toEqual([{ status: "failed", attempts: 3 }]);

    // A reading tried a moment ago may still be under way: only one left a while is read again.
    await db.query("UPDATE passport_intakes SET updated_at = now() - interval '10 minutes'");
    expect(await runBackfill(deps({}, histories), { ...WINDOW, dryRun: true })).toMatchObject({ photos: 1, known: 0, readAgain: 1 });
    readPhoto.mockReset();
    readPhoto.mockResolvedValue(READINGS.SARA1!);

    const second = await runBackfill(deps({}, histories), { ...WINDOW, dryRun: false });

    expect(second).toMatchObject({ known: 0, readAgain: 1, newCards: 1, readingFailed: 0, numbersAdded: 1 });
    expect((await db.query("SELECT status FROM passport_intakes")).rows).toEqual([{ status: "new-card" }]);
    expect((await db.query("SELECT message_key FROM whatsapp_photos")).rows).toEqual([{ message_key: "greenapi:SARA1" }]);
    expect((await db.query("SELECT phone FROM customers")).rows).toEqual([{ phone: "972501111111" }]);
  });

  it("stops when five readings in a row fail, as the AI isn't answering, before reading the next chat", async () => {
    readPhoto.mockRejectedValue(new Error("OpenRouter 502"));
    const cats = Array.from({ length: 7 }, (_, index) => photoMessage(SARA_CHAT, `CAT${index}`, `2026-11-20T09:0${index}:00Z`));
    const run = deps({}, { [SARA_CHAT]: cats, [FAMILY_CHAT]: standardHistories()[FAMILY_CHAT]! });

    const counts = await runBackfill(run, { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ photos: 7, readingFailed: 5, stoppedEarly: true });
    expect(readPhoto).toHaveBeenCalledTimes(15);
    expect(run.asked.map(([chatId]) => chatId)).toEqual([SARA_CHAT]);
  });

  it("gives no card the number when the chat also sent a passport the office has to place", async () => {
    await addCustomer("שרה", "כהן", null);
    await addCustomer("שרה", "כהן", null);
    const histories = {
      [FAMILY_CHAT]: [photoMessage(FAMILY_CHAT, "DAVID1", "2026-11-25T09:00:00Z"), photoMessage(FAMILY_CHAT, "SARA1", "2026-11-24T09:00:00Z")],
    };

    const counts = await runBackfill(deps({}, histories), { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ needsReview: 1, newCards: 1, numbersAdded: 0, numbersHeld: 1 });
    expect((await db.query("SELECT phone FROM customers WHERE first_name = 'דוד'")).rows).toEqual([{ phone: null }]);
  });

  it("still holds the number on a later run, while that passport waits for the office", async () => {
    await addCustomer("שרה", "כהן", null);
    await addCustomer("שרה", "כהן", null);
    const first = [photoMessage(FAMILY_CHAT, "DAVID1", "2026-11-25T09:00:00Z"), photoMessage(FAMILY_CHAT, "SARA1", "2026-11-24T09:00:00Z")];
    await runBackfill(deps({}, { [FAMILY_CHAT]: first }), { ...WINDOW, dryRun: false });

    const later = [photoMessage(FAMILY_CHAT, "DAVID2", "2026-11-28T09:00:00Z"), ...first];
    const counts = await runBackfill(deps({}, { [FAMILY_CHAT]: later }), { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ known: 2, matched: 1, numbersAdded: 0, numbersHeld: 1 });
    expect((await db.query("SELECT phone FROM customers WHERE first_name = 'דוד'")).rows).toEqual([{ phone: null }]);
  });

  it("holds the number while a photo from that chat waits for the live intake", async () => {
    await db.query(
      `INSERT INTO whatsapp_photos (message_key, channel, chat_id, message_id, media_ref, sent_at, status)
       VALUES ('greenapi:LIVE1', 'greenapi', $1, 'LIVE1', 'https://media.example/live1.jpg', $2, 'pending')`,
      [SARA_CHAT, NOW],
    );
    const histories = { [SARA_CHAT]: [photoMessage(SARA_CHAT, "SARA1", "2026-11-20T09:00:00Z")] };

    const counts = await runBackfill(deps({}, histories), { ...WINDOW, dryRun: false });

    expect(counts).toMatchObject({ newCards: 1, numbersAdded: 0, numbersHeld: 1 });
    expect((await db.query("SELECT phone FROM customers")).rows).toEqual([{ phone: null }]);
  });

  it("leaves the live intake's hourly limit per chat alone: imported photos count in the hour they were sent", async () => {
    const cats = Array.from({ length: 21 }, (_, index) => photoMessage(SARA_CHAT, `CAT${index}`, `2026-11-20T09:${String(index).padStart(2, "0")}:00Z`));
    await runBackfill(deps({}, { [SARA_CHAT]: cats }), { ...WINDOW, dryRun: false });

    const live = {
      messageKey: "greenapi:LIVE1",
      messageId: "LIVE1",
      chatId: SARA_CHAT,
      senderPhone: "972501111111",
      senderName: null,
      downloadUrl: "",
      mimeType: "image/jpeg",
      sentAt: NOW,
    };
    expect(await storeGreenApiPhoto(db, live, NOW)).toBe("stored");
  });

  it("never reads a group's history, and in test mode reads only the numbers on the list", async () => {
    const everyone = deps();
    await runBackfill(everyone, { ...WINDOW, dryRun: true });
    expect(everyone.asked.map(([chatId]) => chatId)).toEqual([SARA_CHAT, FAMILY_CHAT, TEXT_CHAT]);

    const listed = deps({ allowedNumbers: new Set(["972502222222"]) });
    await runBackfill(listed, { ...WINDOW, dryRun: true });
    expect(listed.asked.map(([chatId]) => chatId)).toEqual([FAMILY_CHAT]);
  });

  it("reads a long chat in full, asking for more while the page is full and still inside the window", async () => {
    const texts = Array.from({ length: 1200 }, (_, index) => textMessage(SARA_CHAT, `T${index}`, new Date(Date.UTC(2026, 11, 1) - index * 60_000).toISOString()));
    const histories = { [SARA_CHAT]: [...texts, photoMessage(SARA_CHAT, "SARA1", "2026-11-11T09:00:00Z")] };
    const run = deps({}, histories);

    const counts = await runBackfill(run, { ...WINDOW, dryRun: true });

    expect(run.asked).toEqual([
      [SARA_CHAT, 500],
      [SARA_CHAT, 1000],
      [SARA_CHAT, 2000],
    ]);
    expect(counts).toMatchObject({ photos: 1 });
  });

  it("reads at most 16,000 messages of a chat, and counts the chats cut short inside the window", async () => {
    const texts = Array.from({ length: 16_001 }, (_, index) => textMessage(SARA_CHAT, `T${index}`, new Date(Date.UTC(2026, 11, 1) - index * 1000).toISOString()));
    const run = deps({}, { [SARA_CHAT]: texts });

    const counts = await runBackfill(run, { ...WINDOW, dryRun: true });

    expect(run.asked.map(([, count]) => count)).toEqual([500, 1000, 2000, 4000, 8000, 16_000]);
    expect(counts).toMatchObject({ chats: 1, cutChats: 1 });
  });

  it("skips a chat whose history fails three times, and carries on with the next", async () => {
    const { client, asked } = fakeClient(standardHistories(), new Set([SARA_CHAT]));

    const counts = await runBackfill(deps({ client }), { ...WINDOW, dryRun: true });

    expect(asked.filter(([chatId]) => chatId === SARA_CHAT)).toHaveLength(3);
    expect(counts).toMatchObject({ chats: 2, chatErrors: 1, photos: 2 });
  });

  it("stops after the first chats when told to", async () => {
    const run = deps();

    const counts = await runBackfill(run, { ...WINDOW, dryRun: true, maxChats: 1 });

    expect(run.asked.map(([chatId]) => chatId)).toEqual([SARA_CHAT]);
    expect(counts).toMatchObject({ chats: 1, photos: 1 });
  });
});
