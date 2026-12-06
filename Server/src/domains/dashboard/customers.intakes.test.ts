import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { listIntakes } from "./customers.service.js";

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

describe("listIntakes", () => {
  it("lists passports only, newest first, with the new unreadable result", async () => {
    const intakes: Array<[string, string | null]> = [
      ["matched", "name"],
      ["new-card", "no-match"],
      ["needs-review", "several-name-matches"],
      ["unreadable", "mrz-unverified"],
      ["not-passport", "not-a-passport"],
      ["failed", null],
      ["received", null],
    ];
    for (const [index, [status, reason]] of intakes.entries()) {
      await db.query(
        `INSERT INTO passport_intakes (source, external_id, sender_phone, sender_name, received_at, photo_path, photo_mime, status, reason)
         VALUES ('whatsapp', $1, '972501111111', $2, $3, NULL, 'image/jpeg', $4, $5)`,
        [`wamid.${index}`, `Sender ${index}`, new Date(Date.UTC(2026, 10, 8, 9, index)), status, reason],
      );
    }

    expect((await listIntakes(db)).map((intake) => [intake.result, intake.reason])).toEqual([
      ["unreadable", "mrz-unverified"],
      ["needs-review", "several-name-matches"],
      ["new-card", "no-match"],
      ["matched", "name"],
    ]);
  });

  it("says the customer was asked for a clearer photo only when a reply really went out", async () => {
    await db.query(
      `INSERT INTO passport_intakes (source, external_id, sender_phone, sender_name, received_at, photo_mime, status, reason, reply, reply_sent_at)
       VALUES ('whatsapp', 'gid.asked', '972501111111', 'Sender', $1, 'image/jpeg', 'unreadable', 'low-confidence', 'unreadable', $1),
              ('whatsapp', 'gid.read-only', '972501111111', 'Sender', $2, 'image/jpeg', 'unreadable', 'mrz-unverified', NULL, NULL)`,
      [new Date(Date.UTC(2026, 11, 6, 9, 0)), new Date(Date.UTC(2026, 11, 6, 9, 1))],
    );
    expect((await listIntakes(db)).map((intake) => [intake.reason, intake.asked])).toEqual([
      ["mrz-unverified", false],
      ["low-confidence", true],
    ]);
  });
});
