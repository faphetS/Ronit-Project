import { describe, it, expect } from "vitest";
import {
  hasEnoughDigits,
  isLittleMoreThanPhone,
  textWithoutPhone,
  PHONE_ONLY_MAX_EXTRA_CHARS,
} from "./phone-only.js";

describe("isLittleMoreThanPhone — the real messages that must be saved", () => {
  it.each([
    "0546338010",
    "0507712621. תודה רבה ❤️",
    "0527515761 טליה",
    "היי אשמח שיחזרו אלי ביום ראשון בעזרת השם \n054-350-4808",
    "+972 54 350 4808",
    "054.350.4808 תתקשרו",
    "(054) 350-4808",
  ])("%s", (text) => {
    expect(isLittleMoreThanPhone(text)).toBe(true);
  });
});

describe("isLittleMoreThanPhone — a longer text with a number is a pitch", () => {
  it("is false when more than the limit is left once the number is removed", () => {
    const pitch =
      "שלום, אנחנו חברת שיווק דיגיטלי ומציעים קידום ממומן לעסקים קטנים במחירים מיוחדים, צרו קשר 0501234567";
    expect(isLittleMoreThanPhone(pitch)).toBe(false);
  });

  it("counts exactly the limit as still fine, and one more as too much", () => {
    const sixty = "א".repeat(PHONE_ONLY_MAX_EXTRA_CHARS);
    expect(isLittleMoreThanPhone(`${sixty} 0501234567`)).toBe(true);
    expect(isLittleMoreThanPhone(`${sixty}א 0501234567`)).toBe(false);
  });

  it("counts an emoji as one character, not its UTF-16 pair", () => {
    const text = `${"א".repeat(PHONE_ONLY_MAX_EXTRA_CHARS - 1)}😀 0501234567`;
    expect(isLittleMoreThanPhone(text)).toBe(true);
    expect(isLittleMoreThanPhone(`${"א".repeat(PHONE_ONLY_MAX_EXTRA_CHARS)}😀 0501234567`)).toBe(false);
  });
});

describe("textWithoutPhone", () => {
  it("removes an Israeli number written with dashes, spaces or a country code", () => {
    expect(textWithoutPhone("תודה 054-350-4808 רבה")).toBe("תודה רבה");
    expect(textWithoutPhone("+972 54 350 4808")).toBe("");
    expect(textWithoutPhone("0 5 4 3 5 0 4 8 0 8")).toBe("");
  });

  it("removes a Philippine mobile too", () => {
    expect(textWithoutPhone("0917 123 4567 hi")).toBe("hi");
  });

  it("leaves text without a number alone", () => {
    expect(textWithoutPhone("אומן")).toBe("אומן");
  });
});

describe("hasEnoughDigits — what the classifier calls a phone must look like one", () => {
  it("accepts nine digits or more, however they are written", () => {
    expect(hasEnoughDigits("0501234567")).toBe(true);
    expect(hasEnoughDigits("+972 50-123-4567")).toBe(true);
    expect(hasEnoughDigits("501234567")).toBe(true);
  });

  it("refuses an order number, a code, or nothing", () => {
    expect(hasEnoughDigits("12345678")).toBe(false);
    expect(hasEnoughDigits("4521")).toBe(false);
    expect(hasEnoughDigits("")).toBe(false);
    expect(hasEnoughDigits(null)).toBe(false);
  });
});
