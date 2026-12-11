import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { createMediaRouter, fileProblem, mediaLink, newMediaToken, removeMediaIfUnused, safeFileName, storeMedia } from "./message-media.js";

const NOW = new Date("2026-12-08T10:00:00Z");
const MB = 1024 * 1024;

/** The first bytes of each type, then padding to `size`. */
const jpeg = (size = 100) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 4)]);
const png = (size = 100) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(size - 8)]);
const mp4 = (size = 100) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42", "latin1"), Buffer.alloc(size - 12)]);
const pdf = (size = 100) => Buffer.concat([Buffer.from("%PDF-1.7\n", "latin1"), Buffer.alloc(size - 9)]);

let db: TestDb;
let dir: string;

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  dir = await mkdtemp(path.join(os.tmpdir(), "message-media-"));
  return () => rm(dir, { recursive: true, force: true });
});

const server = () => {
  const app = express();
  app.use("/api/media", createMediaRouter({ db: async () => db, dir: () => dir }));
  return app;
};

describe("fileProblem", () => {
  it("takes pictures, videos and PDFs by their first bytes", () => {
    expect(fileProblem(jpeg(), "image/jpeg")).toBeNull();
    expect(fileProblem(png(), "image/png")).toBeNull();
    expect(fileProblem(mp4(), "video/mp4")).toBeNull();
    expect(fileProblem(pdf(), "application/pdf")).toBeNull();
  });

  it("refuses other types, empty files and files that aren't what they say", () => {
    expect(fileProblem(jpeg(), "image/gif")).toBe("unsupported-type");
    expect(fileProblem(Buffer.alloc(0), "image/jpeg")).toBe("empty");
    expect(fileProblem(png(), "image/jpeg")).toBe("not-what-it-says");
    expect(fileProblem(pdf(), "video/mp4")).toBe("not-what-it-says");
  });

  it("keeps pictures to 5 MB, and videos and PDFs to 16 MB", () => {
    expect(fileProblem(jpeg(5 * MB), "image/jpeg")).toBeNull();
    expect(fileProblem(jpeg(5 * MB + 1), "image/jpeg")).toBe("too-large");
    expect(fileProblem(mp4(16 * MB), "video/mp4")).toBeNull();
    expect(fileProblem(mp4(16 * MB + 1), "video/mp4")).toBe("too-large");
  });
});

describe("names and tokens", () => {
  it("keeps a file's own name, without folders, and gives one when there's none", () => {
    expect(safeFileName("../../etc/passwd", "application/pdf")).toBe("passwd");
    expect(safeFileName("C:\\טיולים\\תוכנית.pdf", "application/pdf")).toBe("תוכנית.pdf");
    expect(safeFileName(undefined, "application/pdf")).toBe("file.pdf");
    expect(safeFileName("א".repeat(200), "video/mp4")).toHaveLength(120);
  });

  it("makes tokens of 43 URL-safe characters that never repeat", () => {
    const a = newMediaToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newMediaToken()).not.toBe(a);
  });

  it("builds the public link only when the server has one", () => {
    expect(mediaLink("https://example.com/api/media/", "abc")).toBe("https://example.com/api/media/abc");
    expect(mediaLink(undefined, "abc")).toBeNull();
  });
});

describe("stored files", () => {
  it("serves a file to anyone with its link, with its type, length and a day's caching", async () => {
    const bytes = png(2048);
    const media = await storeMedia(db, dir, { bytes, type: "image/png", fileName: "flyer.png", createdBy: null, now: NOW });
    expect(media).toMatchObject({ kind: "image", mime_type: "image/png", file_name: "flyer.png", size_bytes: 2048 });

    const res = await request(server()).get(`/api/media/${media.token}`).buffer(true).expect(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["content-length"]).toBe("2048");
    expect(res.headers["cache-control"]).toBe("public, max-age=86400");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.compare(res.body as Buffer, bytes)).toBe(0);
  });

  it("names a PDF, and answers nothing for unknown or malformed links", async () => {
    const media = await storeMedia(db, dir, { bytes: pdf(), type: "application/pdf", fileName: "תוכנית אומן.pdf", createdBy: null, now: NOW });
    const res = await request(server()).get(`/api/media/${media.token}`).expect(200);
    expect(res.headers["content-disposition"]).toBe("inline; filename*=UTF-8''%D7%AA%D7%95%D7%9B%D7%A0%D7%99%D7%AA%20%D7%90%D7%95%D7%9E%D7%9F.pdf");
    await request(server()).get(`/api/media/${newMediaToken()}`).expect(404);
    await request(server()).get("/api/media/..%2F..%2Fetc%2Fpasswd").expect(404);
  });

  it("answers a plain 404 when the row's file is gone from disk", async () => {
    const media = await storeMedia(db, dir, { bytes: pdf(), type: "application/pdf", fileName: "x.pdf", createdBy: null, now: NOW });
    await rm(path.join(dir, media.id));
    const res = await request(server()).get(`/api/media/${media.token}`).expect(404);
    expect(res.headers["content-type"]).toMatch(/json/);
    expect(res.headers["cache-control"] ?? "").not.toContain("public");
    expect(res.headers["content-disposition"]).toBeUndefined();
  });

  it("refuses a file that isn't what it says, and stores nothing", async () => {
    await expect(storeMedia(db, dir, { bytes: png(), type: "image/jpeg", createdBy: null, now: NOW })).rejects.toMatchObject({ problem: "not-what-it-says" });
    expect(await readdir(dir)).toEqual([]);
  });

  it("removes a file nothing uses, and keeps one a message holds", async () => {
    const unused = await storeMedia(db, dir, { bytes: jpeg(), type: "image/jpeg", createdBy: null, now: NOW });
    const held = await storeMedia(db, dir, { bytes: jpeg(), type: "image/jpeg", createdBy: null, now: NOW });
    await db.query("INSERT INTO campaigns (kind, title, message, audience_kind, media_id) VALUES ('custom', 'x', '', 'mixed', $1)", [held.id]);

    expect(await removeMediaIfUnused(db, dir, unused.id)).toBe(true);
    expect(await removeMediaIfUnused(db, dir, held.id)).toBe(false);
    expect(await readdir(dir)).toEqual([held.id]);
    await request(server()).get(`/api/media/${unused.token}`).expect(404);
  });
});
