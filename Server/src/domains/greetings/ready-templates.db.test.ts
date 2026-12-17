import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { logger } from "../../config/logger.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import {
  ensureReadyTemplates,
  READY_SAMPLES_DIR,
  READY_VARIANTS,
  readyBody,
  readyExamples,
  readyTemplateFor,
  readyTemplateName,
  type ReadyTemplateDeps,
} from "./ready-templates.js";
import { discardTemplate } from "./whatsapp-templates.js";
import { ZernioError, type TemplateDraft, type TemplateStatus, type ZernioClient } from "./zernio.client.js";

/**
 * The ready templates against the test database, a fake Zernio and a temporary folder for files. The samples are the
 * committed ones in Server/public/ready-samples. Nothing is sent anywhere.
 */

const MEDIA_URL = "https://srv.example.com/api/media";
const START = new Date("2026-12-17T10:00:00Z");
const ALL = READY_VARIANTS.map(readyTemplateName);
const TEXT_ONLY = ["ready_v1_ad_text", "ready_v1_plain_text"];
const WITH_FILES = ALL.filter((name) => !TEXT_ONLY.includes(name));
const WAITING = "Ready WhatsApp templates with a file wait for MEDIA_PUBLIC_URL";

interface FakeZernio extends ZernioClient {
  /** What Zernio holds: each template it has, and Meta's verdict on it. */
  templates: Map<string, TemplateStatus>;
  /** Every template it was asked to create and took, in order. */
  drafts: TemplateDraft[];
  /** Every name it was asked about, in order. */
  checked: string[];
  /** Names whose creation fails, with the error. */
  refuse: Map<string, Error>;
}

function fakeZernio(): FakeZernio {
  const fake: FakeZernio = {
    templates: new Map(),
    drafts: [],
    checked: [],
    refuse: new Map(),
    async createTemplate(draft) {
      const refused = fake.refuse.get(draft.name);
      if (refused) throw refused;
      // WhatsApp never takes a name twice; the sandbox's stand-in answers 409.
      if (fake.templates.has(draft.name)) throw new ZernioError(409, "TEMPLATE_EXISTS", "A template with this name already exists");
      fake.drafts.push(draft);
      fake.templates.set(draft.name, "PENDING");
      return { status: "PENDING" };
    },
    async templateStatus(name) {
      fake.checked.push(name);
      return fake.templates.get(name) ?? null;
    },
    async deleteTemplate(name) {
      fake.templates.delete(name);
    },
    async sendTemplate() {
      throw new Error("nothing is sent in these tests");
    },
  };
  return fake;
}

let db: TestDb;
let zernio: FakeZernio;
let mediaDir: string;
let clock: Date;

const deps = (overrides: Partial<ReadyTemplateDeps> = {}): ReadyTemplateDeps => ({
  db,
  zernio,
  language: "he",
  senderName: "רונית ברש",
  mediaDir,
  mediaPublicUrl: MEDIA_URL,
  samplesDir: READY_SAMPLES_DIR,
  now: () => clock,
  ...overrides,
});

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  vi.clearAllMocks();
  zernio = fakeZernio();
  clock = START;
  mediaDir = await mkdtemp(path.join(os.tmpdir(), "ready-templates-"));
  return () => rm(mediaDir, { recursive: true, force: true });
});

describe("READY_SAMPLES_DIR", () => {
  it("holds the three committed sample files, wherever the process started", async () => {
    for (const file of ["sample.jpg", "sample.mp4", "sample.pdf"]) {
      expect((await stat(path.join(READY_SAMPLES_DIR, file))).isFile()).toBe(true);
    }
  });
});

describe("ensureReadyTemplates", () => {
  it("creates the 8 templates: the wording, the footer, the sample file and Meta's examples", async () => {
    expect(await ensureReadyTemplates(deps())).toEqual({ created: ALL, adopted: [], skipped: [], failed: [] });

    const sample = async (fileName: string) =>
      (await db.query<{ id: string; token: string }>("SELECT id, token FROM message_media WHERE file_name = $1", [fileName])).rows[0]!;
    const jpg = await sample("ready-sample.jpg");
    const mp4 = await sample("ready-sample.mp4");
    const pdf = await sample("ready-sample.pdf");

    const ad = { language: "he", body: readyBody(true, "רונית ברש"), examples: readyExamples(true), footer: "רונית ברש. להסרה השיבו הסר" };
    const plain = { language: "he", body: readyBody(false, "רונית ברש"), examples: readyExamples(false) };
    const header = (kind: string, token: string) => ({ header: { kind, sampleLink: `${MEDIA_URL}/${token}` } });
    expect(zernio.drafts).toEqual([
      { name: "ready_v1_ad_text", ...ad },
      { name: "ready_v1_ad_image", ...ad, ...header("image", jpg.token) },
      { name: "ready_v1_ad_video", ...ad, ...header("video", mp4.token) },
      { name: "ready_v1_ad_document", ...ad, ...header("document", pdf.token) },
      { name: "ready_v1_plain_text", ...plain },
      { name: "ready_v1_plain_image", ...plain, ...header("image", jpg.token) },
      { name: "ready_v1_plain_video", ...plain, ...header("video", mp4.token) },
      { name: "ready_v1_plain_document", ...plain, ...header("document", pdf.token) },
    ]);

    const { rows } = await db.query<{ name: string }>(
      `SELECT name, language, purpose, ready_ad, source_text, body, tokens, status, header_kind, header_media_id, footer, created_by, checked_at
       FROM whatsapp_templates`,
    );
    const row = (isAd: boolean, kind: string | null, mediaId: string | null) => ({
      language: "he",
      purpose: "ready",
      ready_ad: isAd,
      source_text: readyBody(isAd, "רונית ברש"),
      body: readyBody(isAd, "רונית ברש"),
      tokens: [],
      status: "PENDING",
      header_kind: kind,
      header_media_id: mediaId,
      footer: isAd ? "רונית ברש. להסרה השיבו הסר" : null,
      created_by: null,
      checked_at: START,
    });
    expect(Object.fromEntries(rows.map(({ name, ...rest }) => [name, rest]))).toEqual({
      ready_v1_ad_text: row(true, null, null),
      ready_v1_ad_image: row(true, "image", jpg.id),
      ready_v1_ad_video: row(true, "video", mp4.id),
      ready_v1_ad_document: row(true, "document", pdf.id),
      ready_v1_plain_text: row(false, null, null),
      ready_v1_plain_image: row(false, "image", jpg.id),
      ready_v1_plain_video: row(false, "video", mp4.id),
      ready_v1_plain_document: row(false, "document", pdf.id),
    });

    // The samples are message files like any other, made by nobody, each stored on disk under its id.
    const size = async (file: string) => (await stat(path.join(READY_SAMPLES_DIR, file))).size;
    const { rows: media } = await db.query("SELECT kind, mime_type, file_name, size_bytes, created_by FROM message_media ORDER BY file_name");
    expect(media).toEqual([
      { kind: "image", mime_type: "image/jpeg", file_name: "ready-sample.jpg", size_bytes: await size("sample.jpg"), created_by: null },
      { kind: "video", mime_type: "video/mp4", file_name: "ready-sample.mp4", size_bytes: await size("sample.mp4"), created_by: null },
      { kind: "document", mime_type: "application/pdf", file_name: "ready-sample.pdf", size_bytes: await size("sample.pdf"), created_by: null },
    ]);
    expect((await readdir(mediaDir)).sort()).toEqual([jpg.id, mp4.id, pdf.id].sort());
    expect((await readFile(path.join(mediaDir, mp4.id))).equals(await readFile(path.join(READY_SAMPLES_DIR, "sample.mp4")))).toBe(true);
  });

  it("stores each sample once, and adds nothing on the next run", async () => {
    await ensureReadyTemplates(deps());
    expect(await ensureReadyTemplates(deps())).toEqual({ created: [], adopted: [], skipped: [], failed: [] });
    expect(zernio.drafts).toHaveLength(8);
    const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM message_media");
    expect(rows[0]!.n).toBe(3);
  });

  it("never takes a file someone uploaded under a sample's name", async () => {
    const [office] = (
      await db.query<{ id: string }>("INSERT INTO staff_users (email, name, role) VALUES ('office@example.com', 'משרד', 'office') RETURNING id")
    ).rows;
    await db.query(
      "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes, created_by) VALUES ('t-upload', 'image', 'image/jpeg', 'ready-sample.jpg', 10, $1)",
      [office.id],
    );
    await ensureReadyTemplates(deps());
    const { rows } = await db.query(
      "SELECT m.created_by FROM whatsapp_templates t JOIN message_media m ON m.id = t.header_media_id WHERE t.name = 'ready_v1_ad_image'",
    );
    expect(rows).toEqual([{ created_by: null }]);
  });

  it("waits with the picture, video and PDF versions while there's no MEDIA_PUBLIC_URL, with one log line per run", async () => {
    expect(await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }))).toEqual({
      created: TEXT_ONLY,
      adopted: [],
      skipped: WITH_FILES,
      failed: [],
    });
    const waits = vi.mocked(logger.info).mock.calls.filter(([, message]) => message === WAITING);
    expect(waits).toEqual([[{ skipped: WITH_FILES }, WAITING]]);
    expect((await db.query("SELECT id FROM message_media")).rows).toEqual([]);

    // Once the server has a public link, the next run adds them.
    expect(await ensureReadyTemplates(deps())).toEqual({ created: WITH_FILES, adopted: [], skipped: [], failed: [] });
  });

  it("adopts a template Zernio already has when creating it fails", async () => {
    // A run that stopped after Zernio took the template, before it was recorded here.
    zernio.templates.set("ready_v1_ad_text", "APPROVED");
    expect(await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }))).toEqual({
      created: ["ready_v1_plain_text"],
      adopted: ["ready_v1_ad_text"],
      skipped: WITH_FILES,
      failed: [],
    });
    expect(zernio.checked).toEqual(["ready_v1_ad_text"]);
    const { rows } = await db.query("SELECT status, purpose, ready_ad FROM whatsapp_templates WHERE name = 'ready_v1_ad_text'");
    expect(rows).toEqual([{ status: "APPROVED", purpose: "ready", ready_ad: true }]);
  });

  it("logs a failure when Zernio refuses a name it doesn't know, and tries again on the next run", async () => {
    const refused = new ZernioError(400, "INVALID_TEMPLATE", "The name was used by a deleted template");
    zernio.refuse.set("ready_v1_plain_text", refused);
    expect(await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }))).toEqual({
      created: ["ready_v1_ad_text"],
      adopted: [],
      skipped: WITH_FILES,
      failed: ["ready_v1_plain_text"],
    });
    expect(logger.error).toHaveBeenCalledWith(
      { err: refused, template: "ready_v1_plain_text" },
      "Couldn't add a ready WhatsApp template; the next run tries again",
    );
    expect((await db.query("SELECT name FROM whatsapp_templates")).rows).toEqual([{ name: "ready_v1_ad_text" }]);

    zernio.refuse.clear();
    expect((await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }))).created).toEqual(["ready_v1_plain_text"]);
  });

  it("still adds the text versions when the samples can't be read", async () => {
    expect(await ensureReadyTemplates(deps({ samplesDir: path.join(mediaDir, "missing") }))).toEqual({
      created: TEXT_ONLY,
      adopted: [],
      skipped: [],
      failed: WITH_FILES,
    });
  });
});

describe("readyTemplateFor", () => {
  it("finds the template for a message's wording and file, or nothing before it's made", async () => {
    expect(await readyTemplateFor(db, false, "video")).toBeNull();
    await ensureReadyTemplates(deps());
    await db.query("UPDATE whatsapp_templates SET status = 'APPROVED' WHERE name = 'ready_v1_ad_text'");
    expect(await readyTemplateFor(db, true, null)).toEqual({ name: "ready_v1_ad_text", status: "APPROVED" });
    expect(await readyTemplateFor(db, false, "video")).toEqual({ name: "ready_v1_plain_video", status: "PENDING" });
    expect(await readyTemplateFor(db, true, "document")).toEqual({ name: "ready_v1_ad_document", status: "PENDING" });
  });
});

describe("discardTemplate", () => {
  it("never deletes a ready template, at Zernio or here, and still deletes a custom one nothing uses", async () => {
    await ensureReadyTemplates(deps({ mediaPublicUrl: undefined }));
    await discardTemplate({ db, zernio, now: () => clock }, "ready_v1_ad_text");
    expect(zernio.templates.has("ready_v1_ad_text")).toBe(true);
    expect((await db.query("SELECT name FROM whatsapp_templates WHERE name = 'ready_v1_ad_text'")).rows).toHaveLength(1);

    zernio.templates.set("message_aaaaaa", "APPROVED");
    await db.query("INSERT INTO whatsapp_templates (name, language, purpose, source_text, body) VALUES ('message_aaaaaa', 'he', 'custom', 'x', 'x')");
    await discardTemplate({ db, zernio, now: () => clock }, "message_aaaaaa");
    expect(zernio.templates.has("message_aaaaaa")).toBe(false);
    expect((await db.query("SELECT name FROM whatsapp_templates WHERE name = 'message_aaaaaa'")).rows).toEqual([]);
  });
});
