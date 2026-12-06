import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { GreenApiError } from "./greenapi-client.js";
import { FIXTURE_NOW, incomingPhoto, incomingText } from "./greenapi.fixture.js";
import {
  createGreenApiPhotoSource,
  greenApiPhotoSettings,
  linkAllowed,
  photoFromNotification,
  storeGreenApiPhoto,
  type GreenApiIntakeConfig,
  type GreenApiPhoto,
  type GreenApiPhotoSettings,
} from "./greenapi-photos.js";
import { MAX_PHOTO_BYTES } from "./photo-file.js";

const LIVE: GreenApiPhotoSettings = { allowedNumbers: null };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const HOUR = 3_600_000;

function keep(body: unknown, settings = LIVE, now = FIXTURE_NOW): GreenApiPhoto {
  const result = photoFromNotification(body, settings, now);
  if (!("photo" in result)) throw new Error(`passed over: ${result.passed}`);
  return result.photo;
}

const passed = (body: unknown, settings = LIVE, now = FIXTURE_NOW) => {
  const result = photoFromNotification(body, settings, now);
  return "passed" in result ? result.passed : "kept";
};

describe("photoFromNotification", () => {
  it("keeps a customer's photo, with its key, chat, number, name and link", () => {
    expect(keep(incomingPhoto())).toEqual({
      messageKey: "greenapi:BAE5F4886F6F2D05",
      messageId: "BAE5F4886F6F2D05",
      chatId: "972501111111@c.us",
      senderPhone: "972501111111",
      senderName: "Sara",
      downloadUrl: "https://media.example/BAE5F4886F6F2D05.jpg",
      mimeType: "image/jpeg",
      sentAt: new Date(FIXTURE_NOW.getTime() - 60_000),
    });
  });

  it("keeps a photo sent as a file, and passes over a PDF, a sticker and a text", () => {
    const asFile = { typeMessage: "documentMessage", fileMessageData: { downloadUrl: "https://media.example/a.png", mimeType: "image/png" } };
    expect(keep(incomingPhoto({ messageData: asFile })).mimeType).toBe("image/png");
    const pdf = { typeMessage: "documentMessage", fileMessageData: { downloadUrl: "https://media.example/a.pdf", mimeType: "application/pdf" } };
    expect(passed(incomingPhoto({ messageData: pdf }))).toBe("not-a-photo");
    const sticker = { typeMessage: "stickerMessage", fileMessageData: { downloadUrl: "https://media.example/s.webp", mimeType: "image/webp" } };
    expect(passed(incomingPhoto({ messageData: sticker }))).toBe("not-a-photo");
    expect(passed(incomingText())).toBe("not-a-photo");
  });

  it("passes over groups, statuses, outgoing messages and old ones", () => {
    expect(passed(incomingPhoto({ senderData: { chatId: "120363000000000001@g.us", senderName: "Group" } }))).toBe("not-private");
    expect(passed(incomingPhoto({ senderData: { chatId: "status@broadcast", senderName: "Sara" } }))).toBe("not-private");
    expect(passed(incomingPhoto({ typeWebhook: "outgoingMessageReceived" }))).toBe("not-incoming");
    expect(passed(incomingPhoto({ typeWebhook: "outgoingAPIMessageReceived" }))).toBe("not-incoming");
    expect(passed(incomingPhoto(), LIVE, new Date(FIXTURE_NOW.getTime() + 24 * HOUR))).toBe("too-old");
  });

  it("in test mode reads only the numbers on the list", () => {
    const test: GreenApiPhotoSettings = { allowedNumbers: new Set(["972502222222"]) };
    expect(passed(incomingPhoto(), test)).toBe("not-on-test-list");
    expect(keep(incomingPhoto({ senderData: { chatId: "972502222222@c.us", senderName: "Dana" } }), test).senderPhone).toBe("972502222222");
  });

  it("passes over what it can't make sense of", () => {
    expect(passed(null)).toBe("not-incoming");
    expect(passed(incomingPhoto({ idMessage: "" }))).toBe("malformed");
    expect(passed(incomingPhoto({ timestamp: "yesterday" }))).toBe("malformed");
  });
});

describe("storeGreenApiPhoto", () => {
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

  it("stores a photo once, as GreenAPI's, for the worker", async () => {
    expect(await storeGreenApiPhoto(db, keep(incomingPhoto()), FIXTURE_NOW)).toBe("stored");
    expect(await storeGreenApiPhoto(db, keep(incomingPhoto()), FIXTURE_NOW)).toBe("duplicate");
    const { rows } = await db.query("SELECT message_key, channel, chat_id, message_id, sender_phone, media_ref, status FROM whatsapp_photos");
    expect(rows).toEqual([
      {
        message_key: "greenapi:BAE5F4886F6F2D05",
        channel: "greenapi",
        chat_id: "972501111111@c.us",
        message_id: "BAE5F4886F6F2D05",
        sender_phone: "972501111111",
        media_ref: "https://media.example/BAE5F4886F6F2D05.jpg",
        status: "pending",
      },
    ]);
  });

  it("stops at 20 photos per chat per hour", async () => {
    for (let i = 0; i < 20; i += 1) {
      expect(await storeGreenApiPhoto(db, keep(incomingPhoto({ idMessage: `BAE5CAP${i}` })), FIXTURE_NOW)).toBe("stored");
    }
    expect(await storeGreenApiPhoto(db, keep(incomingPhoto({ idMessage: "BAE5CAP20" })), FIXTURE_NOW)).toBe("hourly-cap");
    const later = new Date(FIXTURE_NOW.getTime() + HOUR + 1);
    const fresh = { ...keep(incomingPhoto({ idMessage: "BAE5CAP21" })), sentAt: later };
    expect(await storeGreenApiPhoto(db, fresh, later)).toBe("stored");
  });
});

describe("the GreenAPI photo source", () => {
  const stored = { mediaRef: "https://media.example/old.jpg", chatId: "972501111111@c.us", messageId: "BAE5F4886F6F2D05" };

  function files(answers: Record<string, () => Response>) {
    const fetched: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      fetched.push({ url, init });
      return answers[url]?.() ?? new Response("gone", { status: 404 });
    };
    return { fetch, fetched };
  }

  function client(fresh: string | Error = "https://media.example/fresh.jpg") {
    const calls: Array<[string, string]> = [];
    return {
      calls,
      downloadFile: async (chatId: string, idMessage: string) => {
        calls.push([chatId, idMessage]);
        if (fresh instanceof Error) throw fresh;
        return fresh;
      },
    };
  }

  it("downloads a photo by its link, with no token, and tells its type by its bytes", async () => {
    const { fetch, fetched } = files({ [stored.mediaRef]: () => new Response(JPEG) });
    const greenapi = client();
    const photo = await createGreenApiPhotoSource(greenapi, { fetch }).downloadPhoto(stored);

    expect(photo.mimeType).toBe("image/jpeg");
    expect(photo.bytes.equals(JPEG)).toBe(true);
    expect(new Headers(fetched[0]!.init?.headers).get("authorization")).toBeNull();
    expect(greenapi.calls).toEqual([]);
  });

  it("asks GreenAPI for a fresh link once when the stored one has expired", async () => {
    const { fetch, fetched } = files({
      [stored.mediaRef]: () => new Response("expired", { status: 410 }),
      "https://media.example/fresh.jpg": () => new Response(JPEG),
    });
    const greenapi = client();
    const photo = await createGreenApiPhotoSource(greenapi, { fetch }).downloadPhoto(stored);

    expect(photo.mimeType).toBe("image/jpeg");
    expect(greenapi.calls).toEqual([["972501111111@c.us", "BAE5F4886F6F2D05"]]);
    expect(fetched.map((call) => call.url)).toEqual([stored.mediaRef, "https://media.example/fresh.jpg"]);
  });

  it("gives up on a fresh link that fails too, a file over 10 MB, a file that isn't a photo, or a message GreenAPI no longer has", async () => {
    const failure = async (answers: Record<string, () => Response>, fresh?: string | Error) => {
      const source = createGreenApiPhotoSource(client(fresh), { fetch: files(answers).fetch });
      const err = await source.downloadPhoto(stored).catch((caught: unknown) => caught);
      return { err, permanent: source.isPermanent(err) };
    };

    expect(await failure({})).toMatchObject({ err: { code: "FILE_HTTP_404" }, permanent: true });
    expect(await failure({ [stored.mediaRef]: () => new Response(Buffer.alloc(MAX_PHOTO_BYTES + 1, 0xff)) })).toMatchObject({
      err: { code: "TOO_LARGE" },
      permanent: true,
    });
    expect(await failure({ [stored.mediaRef]: () => new Response("hello") })).toMatchObject({ err: { code: "NOT_A_PHOTO" }, permanent: true });
    expect(await failure({}, new GreenApiError(404, "HTTP_404", "GreenAPI downloadFile answered 404"))).toMatchObject({ permanent: true });
  });

  it("tries again later when the link or GreenAPI is down", async () => {
    const busy = createGreenApiPhotoSource(client(), { fetch: files({ [stored.mediaRef]: () => new Response("busy", { status: 503 }) }).fetch });
    expect(busy.isPermanent(await busy.downloadPhoto(stored).catch((err: unknown) => err))).toBe(false);

    const down = createGreenApiPhotoSource(client(new GreenApiError(500, "HTTP_500", "GreenAPI downloadFile answered 500")), { fetch: files({}).fetch });
    expect(down.isPermanent(await down.downloadPhoto(stored).catch((err: unknown) => err))).toBe(false);
  });

  it("fetches https links only (the sandbox's own stand-in aside), and asks for a fresh link in place of any other", async () => {
    expect(linkAllowed("https://media.example/a.jpg", false)).toBe(true);
    expect(linkAllowed("http://media.example/a.jpg", false)).toBe(false);
    expect(linkAllowed("http://127.0.0.1:3300/greenapi/files/a", false)).toBe(false);
    expect(linkAllowed("http://127.0.0.1:3300/greenapi/files/a", true)).toBe(true);
    expect(linkAllowed("http://10.0.0.1/a.jpg", true)).toBe(false);

    const { fetch, fetched } = files({ "https://media.example/fresh.jpg": () => new Response(JPEG) });
    const greenapi = client();
    await createGreenApiPhotoSource(greenapi, { fetch }).downloadPhoto({ ...stored, mediaRef: "http://media.example/a.jpg" });
    expect(greenapi.calls).toHaveLength(1);
    expect(fetched.map((call) => call.url)).toEqual(["https://media.example/fresh.jpg"]);
  });
});

describe("greenApiPhotoSettings", () => {
  const base: GreenApiIntakeConfig = {
    passportsEnabled: true,
    mode: "live",
    filesKey: Buffer.alloc(32, 1),
    apiUrl: "https://7103.api.greenapi.com",
    instanceId: "1101000001",
    apiToken: "token-123",
    allowedNumbers: "",
  };

  it("is off unless everything is in place", () => {
    expect(greenApiPhotoSettings({ ...base, mode: "off" })).toBeNull();
    expect(greenApiPhotoSettings({ ...base, passportsEnabled: false })).toBeNull();
    expect(greenApiPhotoSettings({ ...base, filesKey: null })).toBeNull();
    expect(greenApiPhotoSettings({ ...base, apiUrl: undefined })).toBeNull();
    expect(greenApiPhotoSettings({ ...base, instanceId: undefined })).toBeNull();
    expect(greenApiPhotoSettings({ ...base, apiToken: undefined })).toBeNull();
  });

  it("reads everyone in live mode, and only the listed numbers in test mode", () => {
    expect(greenApiPhotoSettings(base)).toEqual({ allowedNumbers: null });
    expect(greenApiPhotoSettings({ ...base, mode: "test", allowedNumbers: "0502222222" })).toEqual({ allowedNumbers: new Set(["972502222222"]) });
  });
});
