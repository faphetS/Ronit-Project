import { describe, expect, it } from "vitest";
import {
  callHeader,
  clipNote,
  extraPhoneNote,
  NO_SUMMARY,
  NOTE_MAX,
  PLACEHOLDER_NAME,
  readablePhone,
  returningNote,
  SOURCE_WORD,
} from "./lead-intake.text.js";

describe("the intake's fixed texts", () => {
  it("names each source", () => {
    expect(SOURCE_WORD).toEqual({
      "landing-page": "האתר",
      instagram: "אינסטגרם",
      facebook: "פייסבוק",
      whatsapp: "וואטסאפ",
      referral: "המלצה",
      manual: "הוספה ידנית",
    });
    expect(returningNote("landing-page")).toBe("פנתה שוב דרך האתר");
    expect(PLACEHOLDER_NAME).toBe("פנייה מאינסטגרם");
    expect(NO_SUMMARY).toBe("(ללא סיכום)");
  });

  it("shows a number the way the dashboard shows numbers", () => {
    expect(readablePhone("972500000101")).toBe("050-000-0101");
    expect(readablePhone("97220000101")).toBe("02-000-0101");
    expect(readablePhone("12345678")).toBe("12345678");
    expect(extraPhoneNote("972500000101")).toBe("מספר נוסף: 050-000-0101");
  });

  it("writes a call's header line", () => {
    expect(callHeader({ inbound: false, durationSec: 252, agentName: "test.agent" })).toBe("שיחה יוצאת · 4:12 · test.agent");
    expect(callHeader({ inbound: true, durationSec: 5, agentName: null })).toBe("שיחה נכנסת · 0:05");
    expect(callHeader({ inbound: true, durationSec: 600.4, agentName: "  " })).toBe("שיחה נכנסת · 10:00");
    expect(callHeader({ inbound: true, durationSec: Number.NaN, agentName: null })).toBe("שיחה נכנסת · 0:00");
  });

  it("cuts a note to the notes' 2000 characters", () => {
    expect(clipNote("  קצר  ")).toBe("קצר");
    const long = clipNote("א".repeat(2500));
    expect(Array.from(long)).toHaveLength(NOTE_MAX);
    expect(long.endsWith("…")).toBe(true);
    expect(clipNote("א".repeat(NOTE_MAX))).toBe("א".repeat(NOTE_MAX));
  });
});
