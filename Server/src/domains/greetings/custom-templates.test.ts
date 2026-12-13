import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { AD_LINE, adFooter, customTemplateText } from "./custom-text.js";
import { submitTemplate, templateProblem } from "./whatsapp-templates.js";
import type { TemplateDraft, ZernioClient } from "./zernio.client.js";

const NOW = new Date("2026-12-08T10:00:00Z");

describe("the advertisement lines", () => {
  it("opens an advertisement with פרסומת, and leaves a plain update as written", () => {
    expect(AD_LINE).toBe("פרסומת");
    expect(customTemplateText("  שלום {שם פרטי}, יש מקומות!  ", true)).toBe("פרסומת\nשלום {שם פרטי}, יש מקומות!");
    expect(customTemplateText("הטיסה זזה ל-10:00", false)).toBe("הטיסה זזה ל-10:00");
  });

  it("names the sender and how to stop in the footer, within WhatsApp's 60 characters", () => {
    expect(adFooter("רונית ברש")).toBe("רונית ברש. להסרה השיבו הסר");
    expect(adFooter("א".repeat(40)).length).toBeLessThanOrEqual(60);
  });

  it("lets a text use the trip's name only when it goes to one trip", () => {
    const text = customTemplateText("שלום {שם פרטי}, נתראה ב{שם הקבוצה}!", true);
    expect(templateProblem(text, ["firstName"])).toBe("placeholder-not-allowed");
    expect(templateProblem(text, ["firstName", "groupName"])).toBeNull();
    // The advertisement's first line keeps a placeholder from opening the text.
    expect(templateProblem(customTemplateText("{שם פרטי}, שלום!", true), ["firstName"])).toBeNull();
    expect(templateProblem(customTemplateText("{שם פרטי}, שלום!", false), ["firstName"])).toBe("starts-with-placeholder");
  });
});

describe("submitTemplate for a custom message", () => {
  let db: TestDb;
  const drafts: TemplateDraft[] = [];
  const zernio: ZernioClient = {
    async createTemplate(draft) {
      drafts.push(draft);
      return { status: "PENDING" };
    },
    async templateStatus() {
      return null;
    },
    async deleteTemplate() {},
    async sendTemplate() {
      return { messageId: "wamid.x" };
    },
  };

  beforeAll(async () => {
    db = await createTestDb();
  }, TEST_DB_TIMEOUT_MS);
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
    drafts.length = 0;
  });

  it("sends the file and the footer for review, and records them with the template", async () => {
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ('tok', 'image', 'image/png', 'flyer.png', 10) RETURNING id",
    );
    const template = await submitTemplate(
      { db, zernio, language: "he", now: () => NOW },
      {
        purpose: "custom",
        sourceText: customTemplateText("שלום {שם פרטי}, יש מקומות!", true),
        nameBase: "message",
        createdBy: null,
        header: { kind: "image", mediaId: rows[0]!.id, sampleLink: "https://srv.test/api/media/tok" },
        footer: adFooter("רונית ברש"),
      },
    );
    expect(template).toMatchObject({
      purpose: "custom",
      body: "פרסומת\nשלום {{1}}, יש מקומות!",
      tokens: ["firstName"],
      status: "PENDING",
      header_kind: "image",
      header_media_id: rows[0]!.id,
      footer: "רונית ברש. להסרה השיבו הסר",
    });
    expect(template.name).toMatch(/^message_[0-9a-f]{6}$/);
    expect(drafts).toEqual([
      {
        name: template.name,
        language: "he",
        body: "פרסומת\nשלום {{1}}, יש מקומות!",
        examples: ["שרה"],
        header: { kind: "image", sampleLink: "https://srv.test/api/media/tok" },
        footer: "רונית ברש. להסרה השיבו הסר",
      },
    ]);
  });

  it("sends a greeting's text alone, as before", async () => {
    const template = await submitTemplate(
      { db, zernio, language: "he", now: () => NOW },
      { purpose: "holiday", sourceText: "חג שמח {שם פרטי}!", nameBase: "hanukkah_5787", createdBy: null },
    );
    expect(template).toMatchObject({ header_kind: null, header_media_id: null, footer: null });
    expect(drafts[0]).toEqual({ name: template.name, language: "he", body: "חג שמח {{1}}!", examples: ["שרה"] });
  });
});
