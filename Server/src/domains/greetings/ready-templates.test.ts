import { describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  NO_NAME_GREETING,
  READY_SAMPLE_NAME,
  READY_TEXT_LIMIT,
  READY_VARIANTS,
  READY_VERSION,
  readyBody,
  readyExamples,
  readyFilledBody,
  readyFooter,
  readyFrame,
  readyParams,
  readyTemplateName,
  readyText,
} from "./ready-templates.js";
import { TEMPLATE_BODY_LIMIT } from "./whatsapp-templates.js";

const SENDER = "רונית ברש";

describe("the ready templates' names", () => {
  it("names the 8 versions: two wordings, each as text only and with a picture, a video or a PDF", () => {
    expect(READY_VERSION).toBe("v1");
    expect(READY_VARIANTS.map(readyTemplateName)).toEqual([
      "ready_v1_ad_text",
      "ready_v1_ad_image",
      "ready_v1_ad_video",
      "ready_v1_ad_document",
      "ready_v1_plain_text",
      "ready_v1_plain_image",
      "ready_v1_plain_video",
      "ready_v1_plain_document",
    ]);
  });
});

describe("the wording", () => {
  it("opens an advertisement with פרסומת and the sender, then the office's text, then how to answer", () => {
    expect(readyBody(true, ` ${SENDER} `)).toBe(
      "פרסומת\nשלום {{1}}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:\n{{2}}\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
    );
    expect(readyFooter(true, SENDER)).toBe("רונית ברש. להסרה השיבו הסר");
  });

  it("words a plain update without the advertisement's lines", () => {
    expect(readyBody(false, SENDER)).toBe("שלום {{1}}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:\n{{2}}\nלשאלות אפשר להשיב להודעה הזאת.");
    expect(readyFooter(false, SENDER)).toBeNull();
  });

  it("shows Meta's reviewers a sample name and a text that fits each wording", () => {
    expect(READY_SAMPLE_NAME).toBe("שרה");
    expect(readyExamples(true)).toEqual(["שרה", "ההרשמה לטיסה לראש השנה נפתחה, ומספר המקומות מוגבל."]);
    expect(readyExamples(false)).toEqual(["שרה", "שעת ההמראה עודכנה ל-06:30. נא להגיע לשדה שלוש שעות לפני."]);
  });

  it("leaves room in WhatsApp's 1,024 characters for 800 characters of text and a 40-letter name, with the longest sender name", () => {
    expect(READY_TEXT_LIMIT).toBe(800);
    const longest = "א".repeat(40);
    for (const isAd of [true, false]) {
      expect(readyFilledBody(isAd, longest, ["ש".repeat(40), "ב".repeat(READY_TEXT_LIMIT)]).length).toBeLessThanOrEqual(TEMPLATE_BODY_LIMIT);
    }
  });
});

describe("the values", () => {
  it("flattens the office's text the way Meta takes a value: one paragraph, no runs of 4 spaces", () => {
    expect(readyText("  הטיסה זזה.\nנא להגיע\t\tמוקדם.     תודה  ")).toBe("הטיסה זזה. נא להגיע מוקדם.   תודה");
    expect(readyText(" \n\t ")).toBe("");
  });

  it("fills {{1}} with the first name, or רב when there's none, and {{2}} with the filled text", () => {
    expect(NO_NAME_GREETING).toBe("רב");
    expect(readyParams(" שרה\n", "נתראה בטיסה\nלאומן")).toEqual(["שרה", "נתראה בטיסה לאומן"]);
    expect(readyParams(null, "נתראה")).toEqual(["רב", "נתראה"]);
    expect(readyParams(undefined, "נתראה")).toEqual(["רב", "נתראה"]);
    expect(readyParams("  ", "נתראה")).toEqual(["רב", "נתראה"]);
    expect(readyParams("שרה", " \n ")).toBeNull();
  });

  it("writes the message as the person got it, for the history: the wording with both values, no footer", () => {
    expect(readyFilledBody(true, SENDER, ["שרה", "ההרשמה נפתחה."])).toBe(
      "פרסומת\nשלום שרה, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:\nההרשמה נפתחה.\nלפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
    );
    expect(readyFilledBody(false, SENDER, ["רב", "הטיסה זזה."])).toBe(
      "שלום רב, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:\nהטיסה זזה.\nלשאלות אפשר להשיב להודעה הזאת.",
    );
  });

  it("keeps a value as written, even one that looks like a placeholder or a replacement pattern", () => {
    expect(readyFilledBody(false, SENDER, ["{{2}}", "מחיר: $& ו-$1"])).toBe(
      "שלום {{2}}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:\nמחיר: $& ו-$1\nלשאלות אפשר להשיב להודעה הזאת.",
    );
  });
});

describe("readyFrame", () => {
  it("splits each wording around the office's text, for the dashboard's preview", () => {
    expect(readyFrame(true, SENDER)).toEqual({
      before: "פרסומת\nשלום {שם פרטי}, יש עדכון מרונית ברש (אור הצדיק) על הנסיעות לאומן:",
      after: "לפרטים ולהרשמה אפשר להשיב להודעה הזאת.",
      footer: "רונית ברש. להסרה השיבו הסר",
    });
    expect(readyFrame(false, SENDER)).toEqual({
      before: "שלום {שם פרטי}, עדכון מרונית ברש (אור הצדיק) לגבי הנסיעה לאומן:",
      after: "לשאלות אפשר להשיב להודעה הזאת.",
      footer: null,
    });
  });
});
