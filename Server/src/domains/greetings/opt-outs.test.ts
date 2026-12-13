import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { isMessageable, numberOf } from "./numbers.js";
import { asksToStop, isOptedOut, optedOutNumbers, optIn, optOut } from "./opt-outs.js";

const NOW = new Date("2026-12-08T10:00:00Z");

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

describe("numberOf and isMessageable", () => {
  it("writes a phone as digits with the country code", () => {
    expect(numberOf("050-111-2233")).toBe("972501112233");
    expect(numberOf("+972 50 111 2233")).toBe("972501112233");
    expect(numberOf("972501112233")).toBe("972501112233");
    expect(numberOf("")).toBeNull();
    expect(numberOf(null)).toBeNull();
    expect(numberOf("לא ידוע")).toBeNull();
    // 0 and ten digits is a mistyped Israeli number, never a Philippine one.
    expect(numberOf("050-1234-5678")).toBeNull();
  });

  it("takes Israeli mobiles and full numbers abroad only", () => {
    expect(isMessageable("972501112233")).toBe(true);
    // A landline in Tel Aviv, and a mobile a digit short.
    expect(isMessageable("97236123456")).toBe(false);
    expect(isMessageable("97250111223")).toBe(false);
    expect(isMessageable("447700900123")).toBe(true);
    expect(isMessageable("15551234567")).toBe(true);
    expect(isMessageable("123456789")).toBe(false);
  });
});

describe("asksToStop", () => {
  it("takes a reply that is only a stop word, in any case and with punctuation", () => {
    for (const text of ["הסר", " הסרה ", "להסרה!", "STOP", "Unsubscribe.", "stop 🙏"]) expect(asksToStop(text), text).toBe(true);
  });

  it("takes a request to stop in other words, with greetings, please and thanks around it", () => {
    for (const text of [
      "תודה, הסר אותי בבקשה",
      "תסירו אותי",
      "נא להסיר מהרשימה",
      "אפשר להסיר אותי מרשימת התפוצה?",
      "אשמח שתסירו אותי",
      "רציתי להסיר את עצמי",
      "אני רוצה להסיר את המספר שלי",
      "תורידו אותי מהרשימה",
      "אל תשלחו לי יותר הודעות",
      "תפסיקו לשלוח לי",
      "אני לא מעוניינת לקבל הודעות",
      "stop please",
      "Please unsubscribe me",
      "remove me from your list",
      "Don't message me again",
      "opt-out",
    ]) expect(asksToStop(text), text).toBe(true);
  });

  it("leaves every other reply alone, even one about removing something else", () => {
    for (const text of [
      "מתי הטיסה?",
      "אל תסירו אותי",
      "לא להסיר",
      "תסירו אותי מהטיסה של ראשון ותוסיפו אותי לשני",
      "רציתי להסיר את אמא שלי מההזמנה",
      "אל תשלחו לי את הכרטיס במייל",
      "לא תודה",
      "לא מעוניין",
      "is there a stop in Kyiv?",
      "Don't stop sending these!",
      "🙏",
      "",
      null,
    ]) expect(asksToStop(text), String(text)).toBe(false);
  });
});

describe("the opt-out list", () => {
  it("keeps numbers off by number, whatever way the card writes it", async () => {
    await optOut(db, "050-111-2233", "replied-stop", null, NOW);
    expect(await optedOutNumbers(db)).toEqual(new Set(["972501112233"]));
    expect(await isOptedOut(db, "+972501112233")).toBe(true);
    expect(await isOptedOut(db, "0502223344")).toBe(false);
    expect(await isOptedOut(db, null)).toBe(false);
  });

  it("honours the old greetings switch, and sets it on customers with a number put on the list", async () => {
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO customers (first_name, phone, greetings_opt_out) VALUES ('רחל', '0503334455', true), ('נועה', '972504445566', false) RETURNING id",
    );
    expect(await optedOutNumbers(db)).toEqual(new Set(["972503334455"]));
    await optOut(db, "0504445566", "whatsapp-block", null, NOW);
    const { rows: flags } = await db.query<{ greetings_opt_out: boolean }>("SELECT greetings_opt_out FROM customers WHERE id = $1", [rows[1]!.id]);
    expect(flags[0]!.greetings_opt_out).toBe(true);
  });

  it("takes a number off the list and clears the old switch when the office turns messages back on", async () => {
    await db.query("INSERT INTO customers (first_name, phone, greetings_opt_out) VALUES ('רחל', '0503334455', true)");
    await optOut(db, "0503334455", "office", null, NOW);
    await optIn(db, "972503334455", NOW);
    expect(await optedOutNumbers(db)).toEqual(new Set());
  });

  it("keeps the first reason when a number is put on twice", async () => {
    await optOut(db, "0501112233", "whatsapp-block", null, NOW);
    await optOut(db, "0501112233", "office", null, NOW);
    const { rows } = await db.query("SELECT reason FROM message_opt_outs");
    expect(rows).toEqual([{ reason: "whatsapp-block" }]);
  });
});
