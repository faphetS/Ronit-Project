import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { buildTd3 } from "../../lib/passport-mrz.fixture.js";
import type { PassportReading } from "../../lib/passport-reader.js";
import { openFile } from "../../lib/file-box.js";
import { parseOwnNumbers, receivePassportPhoto, retryPendingIntakes, type IntakeDeps, type PassportPhoto } from "./passport.intake.service.js";

const NOW = new Date("2026-11-02T10:00:00Z");
const SARA_MRZ = buildTd3({ surname: "COHEN", givenNames: "SARAH", number: "31195855", nationality: "ISR", birth: "900514", sex: "F", expiry: "310309" });
const SENDER = "972501111111";
const KEY = randomBytes(32);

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

let db: TestDb;
let filesDir: string;
const readPhoto = vi.fn<IntakeDeps["readPhoto"]>();

function deps(overrides: Partial<IntakeDeps> = {}): IntakeDeps {
  return { db, filesDir, filesKey: KEY, readPhoto, minConfidence: 0.8, now: () => NOW, ...overrides };
}

function photo(overrides: Partial<PassportPhoto> = {}): PassportPhoto {
  return {
    source: "whatsapp",
    externalId: "wamid.1",
    senderPhone: SENDER,
    senderName: "Sara",
    receivedAt: NOW,
    image: Buffer.from("not really a jpeg"),
    mimeType: "image/jpeg",
    ...overrides,
  };
}

async function addCustomer(firstName: string, lastName: string, phone: string | null): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO customers (first_name, last_name, phone, source) VALUES ($1, $2, $3, 'monday') RETURNING id",
    [firstName, lastName, phone],
  );
  return rows[0]!.id;
}

async function intakeRow() {
  const { rows } = await db.query<{
    status: string;
    reason: string;
    extracted: { reading?: PassportReading } | null;
    attempts: number;
    photo_path: string | null;
    reply: string | null;
  }>("SELECT status, reason, extracted, attempts, photo_path, reply FROM passport_intakes");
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
  filesDir = await mkdtemp(join(tmpdir(), "passports-"));
  readPhoto.mockReset();
  readPhoto.mockResolvedValue(saraReading());
});
afterEach(async () => {
  await rm(filesDir, { recursive: true, force: true });
});

describe("receivePassportPhoto", () => {
  it("makes a new card with the sender's number when nobody has the name", async () => {
    const outcome = await receivePassportPhoto(deps(), photo());

    expect(outcome).toMatchObject({ status: "new-card", reason: "no-match" });
    const { rows } = await db.query(
      `SELECT c.first_name, c.last_name, c.first_name_latin, c.last_name_latin, c.phone, c.source,
              p.number, p.nationality, p.sex, p.birth_date, p.issue_date, p.expiry_date, p.received_via
       FROM customers c JOIN passports p ON p.customer_id = c.id`,
    );
    expect(rows).toEqual([
      {
        first_name: "שרה",
        last_name: "כהן",
        first_name_latin: "SARAH",
        last_name_latin: "COHEN",
        phone: SENDER,
        source: "whatsapp",
        number: "31195855",
        nationality: "ISR",
        sex: "F",
        birth_date: "1990-05-14",
        issue_date: "2021-03-10",
        expiry_date: "2031-03-09",
        received_via: "whatsapp",
      },
    ]);
    expect(await readdir(filesDir)).toEqual([`${outcome.intakeId}.sealed`]);
    const saved = await readFile(join(filesDir, `${outcome.intakeId}.sealed`));
    expect(saved.includes(Buffer.from("not really a jpeg"))).toBe(false);
    expect(openFile(saved, KEY, outcome.intakeId)).toEqual(Buffer.from("not really a jpeg"));
    const audit = await db.query("SELECT action, customer_id FROM audit_log");
    expect(audit.rows).toEqual([{ action: "passport-received", customer_id: outcome.customerId }]);
  });

  it("adds the passport to the customer with the same name and fills in a missing phone", async () => {
    const saraId = await addCustomer("שרה", "כהן", null);

    const outcome = await receivePassportPhoto(deps(), photo());

    expect(outcome).toEqual({ intakeId: outcome.intakeId, status: "matched", reason: "name", customerId: saraId });
    const { rows } = await db.query("SELECT phone, first_name_latin FROM customers WHERE id = $1", [saraId]);
    expect(rows).toEqual([{ phone: SENDER, first_name_latin: "SARAH" }]);
    expect((await db.query("SELECT 1 FROM customers")).rows).toHaveLength(1);
  });

  it("makes a new card for a family member, noting whose number sent it", async () => {
    await addCustomer("רחל", "כהן", SENDER);

    const outcome = await receivePassportPhoto(deps(), photo());

    expect(outcome).toMatchObject({ status: "new-card", reason: "phone-of-other-customer" });
    expect((await db.query("SELECT 1 FROM customers")).rows).toHaveLength(2);
  });

  it("asks again for a passport whose MRZ doesn't check out, keeping nothing and deleting the photo", async () => {
    // The birth date misread, its check digit as printed: the check fails.
    readPhoto.mockResolvedValue(saraReading({ mrzLine2: SARA_MRZ.line2.replace("900514", "900515") }));

    const outcome = await receivePassportPhoto(deps({ recordReplies: true }), photo());

    expect(outcome).toMatchObject({ status: "unreadable", reason: "mrz-unverified", customerId: null });
    expect((await db.query("SELECT 1 FROM customers")).rows).toHaveLength(0);
    expect(await intakeRow()).toMatchObject({ extracted: null, photo_path: null, reply: "unreadable" });
    expect(await readdir(filesDir)).toEqual([]);
  });

  it("asks again when the model isn't sure of its reading", async () => {
    readPhoto.mockResolvedValue(saraReading({ confidence: 0.5 }));
    expect(await receivePassportPhoto(deps(), photo())).toMatchObject({ status: "unreadable", reason: "low-confidence" });
  });

  it("files a photo that isn't a passport without keeping it or what was read, and without a reply", async () => {
    readPhoto.mockResolvedValue(saraReading({ isPassport: false }));

    expect(await receivePassportPhoto(deps(), photo())).toMatchObject({ status: "not-passport", reason: "not-a-passport" });
    expect(await intakeRow()).toMatchObject({ extracted: null, photo_path: null, reply: null });
    expect(await readdir(filesDir)).toEqual([]);
  });

  it("keeps a passport whose name several cards share for the office, and thanks the sender", async () => {
    await addCustomer("שרה", "כהן", "972502222222");
    await addCustomer("שרה", "כהן", "972503333333");

    expect(await receivePassportPhoto(deps({ recordReplies: true }), photo())).toMatchObject({ status: "needs-review", reason: "several-name-matches" });
    expect(await intakeRow()).toMatchObject({ reply: "received" });
    expect(await readdir(filesDir)).toHaveLength(1);
  });

  it("thanks a WhatsApp sender, and answers nobody for a photo fed by the script", async () => {
    await receivePassportPhoto(deps({ recordReplies: true }), photo());
    await receivePassportPhoto(deps({ recordReplies: true }), photo({ source: "script", externalId: null }));

    const { rows } = await db.query<{ source: string; reply: string | null }>("SELECT source, reply FROM passport_intakes ORDER BY source DESC");
    expect(rows).toEqual([
      { source: "whatsapp", reply: "received" },
      { source: "script", reply: null },
    ]);
  });

  it("records no reply unless replies are on, as in phase 1, where nothing is sent", async () => {
    await receivePassportPhoto(deps(), photo());
    expect(await intakeRow()).toMatchObject({ reply: null });
  });

  it("processes a WhatsApp message only once", async () => {
    const first = await receivePassportPhoto(deps(), photo());
    const second = await receivePassportPhoto(deps(), photo());

    expect(second).toEqual(first);
    expect(readPhoto).toHaveBeenCalledTimes(1);
    expect(await readdir(filesDir)).toHaveLength(1);
  });

  it("refuses a file type it can't keep", async () => {
    await expect(receivePassportPhoto(deps(), photo({ mimeType: "application/pdf" }))).rejects.toMatchObject({ statusCode: 400 });
  });

  it("saves no photo without the key", async () => {
    await expect(receivePassportPhoto(deps({ filesKey: null }), photo())).rejects.toMatchObject({ code: "PASSPORT_FILES_KEY_MISSING" });
    expect(await readdir(filesDir)).toEqual([]);
    expect((await db.query("SELECT 1 FROM passport_intakes")).rows).toHaveLength(0);
  });
});

describe("the business's own numbers (Ronit forwarding someone's passport)", () => {
  const OWN = new Set([SENDER]);

  it("files the passport on a new card without her number, and still records who sent it", async () => {
    const outcome = await receivePassportPhoto(deps({ ownNumbers: OWN }), photo());

    expect(outcome).toMatchObject({ status: "new-card", reason: "no-match" });
    expect((await db.query("SELECT phone, first_name_latin FROM customers")).rows).toEqual([{ phone: null, first_name_latin: "SARAH" }]);
    expect((await db.query("SELECT sender_phone FROM passport_intakes")).rows).toEqual([{ sender_phone: SENDER }]);
  });

  it("never fills a matched card's missing number with hers", async () => {
    const saraId = await addCustomer("שרה", "כהן", null);

    const outcome = await receivePassportPhoto(deps({ ownNumbers: OWN }), photo());

    expect(outcome).toEqual({ intakeId: outcome.intakeId, status: "matched", reason: "name", customerId: saraId });
    expect((await db.query("SELECT phone, first_name_latin FROM customers WHERE id = $1", [saraId])).rows).toEqual([{ phone: null, first_name_latin: "SARAH" }]);
  });

  it("never lets her number pick between cards of the same name", async () => {
    // Her number on one of them by mistake: the office decides, as with any two cards of one name.
    await addCustomer("שרה", "כהן", SENDER);
    await addCustomer("שרה", "כהן", "972503333333");

    expect(await receivePassportPhoto(deps({ ownNumbers: OWN }), photo())).toMatchObject({ status: "needs-review", reason: "several-name-matches" });
  });

  it("never counts her number as a relative's", async () => {
    await addCustomer("רחל", "כהן", SENDER);

    expect(await receivePassportPhoto(deps({ ownNumbers: OWN }), photo())).toMatchObject({ status: "new-card", reason: "no-match" });
    expect((await db.query("SELECT phone FROM customers WHERE first_name = 'שרה'")).rows).toEqual([{ phone: null }]);
  });

  it("still gives a customer's number to her card", async () => {
    await receivePassportPhoto(deps({ ownNumbers: new Set(["972509999999"]) }), photo());

    expect((await db.query("SELECT phone FROM customers")).rows).toEqual([{ phone: SENDER }]);
  });
});

describe("parseOwnNumbers", () => {
  it("reads numbers written any usual way, comma-separated, and skips what isn't one", () => {
    expect(parseOwnNumbers("+972 50-111-1111, 050 222 2222;972503333333")).toEqual(new Set(["972501111111", "972502222222", "972503333333"]));
    expect(parseOwnNumbers("")).toEqual(new Set());
    expect(parseOwnNumbers("none, -")).toEqual(new Set());
  });
});

describe("retryPendingIntakes", () => {
  it("records a failure, then files the photo on the retry", async () => {
    readPhoto.mockRejectedValueOnce(new Error("OpenRouter 502"));

    const first = await receivePassportPhoto(deps(), photo());
    expect(first.status).toBe("failed");
    expect(await intakeRow()).toMatchObject({ status: "failed", attempts: 1 });

    // A minute ahead of the database clock, so the failed intake counts as old enough.
    const later = deps({ now: () => new Date(Date.now() + 60_000) });
    expect(await retryPendingIntakes(later, { olderThanMs: 0 })).toBe(1);
    expect(await intakeRow()).toMatchObject({ status: "new-card", attempts: 2 });
  });

  it("gives up after the last attempt", async () => {
    readPhoto.mockRejectedValue(new Error("still down"));
    await receivePassportPhoto(deps(), photo());

    const later = deps({ now: () => new Date(Date.now() + 60_000) });
    await retryPendingIntakes(later, { olderThanMs: 0, maxAttempts: 2 });
    expect(await retryPendingIntakes(later, { olderThanMs: 0, maxAttempts: 2 })).toBe(0);
    expect(await intakeRow()).toMatchObject({ status: "failed", attempts: 2 });
  });
});

describe("the passport's date and the sender's number", () => {
  const OLDER_MRZ = buildTd3({ surname: "COHEN", givenNames: "SARAH", number: "29900011", nationality: "ISR", birth: "900514", sex: "F", expiry: "290101" });
  const olderReading = () =>
    saraReading({ documentNumber: "29900011", issueDate: "2019-01-02", expiryDate: "2029-01-01", mrzLine1: OLDER_MRZ.line1, mrzLine2: OLDER_MRZ.line2 });

  it("dates the passport by when the customer sent it, not when it was filed", async () => {
    const sent = new Date("2026-11-20T08:30:00Z");

    await receivePassportPhoto(deps(), photo({ receivedAt: sent }));

    const { rows } = await db.query<{ at: number }>("SELECT extract(epoch FROM received_at)::float8 AS at FROM passports");
    expect(rows).toEqual([{ at: sent.getTime() / 1000 }]);
  });

  it("makes a new card without the sender's number when told not to give it", async () => {
    const outcome = await receivePassportPhoto(deps({ fillSenderPhone: false }), photo());

    expect(outcome).toMatchObject({ status: "new-card" });
    expect((await db.query("SELECT phone, first_name_latin FROM customers")).rows).toEqual([{ phone: null, first_name_latin: "SARAH" }]);
    // The intake still says who sent it.
    expect((await db.query("SELECT sender_phone FROM passport_intakes")).rows).toEqual([{ sender_phone: SENDER }]);
  });

  it("leaves a matched card's missing number empty when told not to give it, and still fills its Latin name", async () => {
    const saraId = await addCustomer("שרה", "כהן", null);

    const outcome = await receivePassportPhoto(deps({ fillSenderPhone: false }), photo());

    expect(outcome).toMatchObject({ status: "matched", customerId: saraId });
    expect((await db.query("SELECT phone, first_name_latin FROM customers WHERE id = $1", [saraId])).rows).toEqual([{ phone: null, first_name_latin: "SARAH" }]);
  });

  it("never replaces a newer passport with an older one, and keeps no photo of the older one", async () => {
    const saraId = await addCustomer("שרה", "כהן", SENDER);
    const newer = await receivePassportPhoto(deps(), photo({ externalId: "wamid.newer", receivedAt: NOW }));
    readPhoto.mockResolvedValueOnce(olderReading());

    const older = await receivePassportPhoto(deps(), photo({ externalId: "wamid.older", receivedAt: new Date(NOW.getTime() - 20 * 86_400_000) }));

    expect(older).toMatchObject({ status: "matched", customerId: saraId });
    const passports = await db.query("SELECT number, photo_path FROM passports");
    expect(passports.rows).toEqual([{ number: "31195855", photo_path: `${newer.intakeId}.sealed` }]);
    expect(await readdir(filesDir)).toEqual([`${newer.intakeId}.sealed`]);
    const intake = await db.query("SELECT photo_path FROM passport_intakes WHERE id = $1", [older.intakeId]);
    expect(intake.rows).toEqual([{ photo_path: null }]);
    expect((await db.query("SELECT action FROM audit_log")).rows).toEqual([{ action: "passport-received" }]);
  });

  it("replaces an older passport with a newer one, and deletes the photo no card shows any more", async () => {
    await addCustomer("שרה", "כהן", SENDER);
    readPhoto.mockResolvedValueOnce(olderReading());
    const older = await receivePassportPhoto(deps(), photo({ externalId: "wamid.older", receivedAt: new Date(NOW.getTime() - 20 * 86_400_000) }));

    const newer = await receivePassportPhoto(deps(), photo({ externalId: "wamid.newer", receivedAt: NOW }));

    expect((await db.query("SELECT number, photo_path FROM passports")).rows).toEqual([{ number: "31195855", photo_path: `${newer.intakeId}.sealed` }]);
    expect(await readdir(filesDir)).toEqual([`${newer.intakeId}.sealed`]);
    expect((await db.query("SELECT photo_path FROM passport_intakes WHERE id = $1", [older.intakeId])).rows).toEqual([{ photo_path: null }]);
  });
});
