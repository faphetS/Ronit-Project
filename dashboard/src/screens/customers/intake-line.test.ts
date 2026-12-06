import { describe, expect, it } from "vitest";
import { customersCopy } from "../../content/customers.he";
import type { PassportIntake } from "../../data/types";
import { intakeMatchLine } from "./customer-helpers";

const intake = (overrides: Partial<PassportIntake> = {}): PassportIntake => ({
  id: "intake-1",
  name: "דנה טסטר",
  phone: "050-0000000",
  receivedAt: "2026-12-06T09:00:00Z",
  result: "unreadable",
  reason: "mrz-unverified",
  customerId: null,
  asked: false,
  ...overrides,
});
const lines = { match: customersCopy.passport.match, askForClearer: customersCopy.passport.askForClearer };

describe("intakeMatchLine", () => {
  it("tells the office to ask for a clearer photo when nobody asked", () => {
    expect(intakeMatchLine(intake(), "השורות שבתחתית לא נקראו", lines)).toBe("השורות שבתחתית לא נקראו. כדאי לבקש מהלקוח צילום ברור יותר.");
  });

  it("says we asked only when a reply really went out", () => {
    expect(intakeMatchLine(intake({ asked: true }), "השורות שבתחתית לא נקראו", lines)).toBe("השורות שבתחתית לא נקראו. ביקשנו מהלקוח צילום ברור יותר.");
  });

  it("leaves the other results as they were", () => {
    expect(intakeMatchLine(intake({ result: "matched", reason: "name" }), "השם תואם", lines)).toBe(
      "השם תואם. הדרכון נוסף לכרטיס הקיים ומספר הוואטסאפ נשמר.",
    );
  });
});
