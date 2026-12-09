import { describe, expect, it } from "vitest";
import { photosFromHistory } from "./greenapi-history.js";

/** Made-up numbers and ids only. */
const CHAT = "972501111111@c.us";
const WINDOW = { since: new Date("2026-11-10T00:00:00Z"), until: new Date("2026-12-09T12:00:00Z") };
const at = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

function message(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "incoming",
    idMessage: "BAE5000000000001",
    timestamp: at("2026-11-20T09:00:00Z"),
    typeMessage: "imageMessage",
    chatId: CHAT,
    senderName: " Sara ",
    downloadUrl: "",
    mimeType: "image/jpeg",
    ...overrides,
  };
}

const ids = (messages: Record<string, unknown>[]) => photosFromHistory(CHAT, messages, WINDOW).map((photo) => photo.messageId);

describe("photosFromHistory", () => {
  it("keeps a customer's image sent inside the window as a photo to read", () => {
    expect(photosFromHistory(CHAT, [message()], WINDOW)).toEqual([
      {
        messageKey: "greenapi:BAE5000000000001",
        messageId: "BAE5000000000001",
        chatId: CHAT,
        senderPhone: "972501111111",
        senderName: "Sara",
        downloadUrl: "",
        mimeType: "image/jpeg",
        sentAt: new Date("2026-11-20T09:00:00Z"),
      },
    ]);
  });

  it("keeps a photo sent as a file, and an image whose type isn't given, with any link GreenAPI gave", () => {
    const photos = photosFromHistory(
      CHAT,
      [
        message({ idMessage: "FILE", typeMessage: "documentMessage", mimeType: "image/PNG" }),
        message({ idMessage: "NOTYPE", mimeType: "", downloadUrl: "https://media.example/x.jpg", senderName: undefined }),
      ],
      WINDOW,
    );
    expect(photos.map((photo) => [photo.messageId, photo.mimeType, photo.downloadUrl, photo.senderName])).toEqual([
      ["FILE", "image/png", "", "Sara"],
      ["NOTYPE", null, "https://media.example/x.jpg", null],
    ]);
  });

  it("leaves out what was sent from Ronit's side, texts, PDFs and image types the intake can't read", () => {
    expect(
      ids([
        message({ idMessage: "OUT", type: "outgoing" }),
        message({ idMessage: "TEXT", typeMessage: "textMessage", mimeType: undefined }),
        message({ idMessage: "PDF", typeMessage: "documentMessage", mimeType: "application/pdf" }),
        message({ idMessage: "HEIC", mimeType: "image/heic" }),
        message({ idMessage: "STICKER", typeMessage: "stickerMessage", mimeType: "image/webp" }),
      ]),
    ).toEqual([]);
  });

  it("leaves out photos sent before the window, or from its end on", () => {
    expect(
      ids([
        message({ idMessage: "BEFORE", timestamp: at("2026-11-09T23:59:59Z") }),
        message({ idMessage: "FIRST", timestamp: at("2026-11-10T00:00:00Z") }),
        message({ idMessage: "END", timestamp: at("2026-12-09T12:00:00Z") }),
      ]),
    ).toEqual(["FIRST"]);
  });

  it("leaves out a photo the customer deleted", () => {
    expect(ids([message({ idMessage: "DELETED", isDeleted: true }), message({ idMessage: "KEPT", isDeleted: false })])).toEqual(["KEPT"]);
  });

  it("leaves out messages without a usable id or time", () => {
    expect(ids([message({ idMessage: "has spaces" }), message({ idMessage: 7 }), message({ timestamp: "yesterday" }), message({ timestamp: Number.NaN })])).toEqual([]);
  });

  it("reads nothing in a group or a status, and nothing that claims another chat", () => {
    expect(photosFromHistory("120363000000000001@g.us", [message({ chatId: "120363000000000001@g.us" })], WINDOW)).toEqual([]);
    expect(photosFromHistory("status@broadcast", [message({ chatId: "status@broadcast" })], WINDOW)).toEqual([]);
    expect(ids([message({ chatId: "972502222222@c.us" })])).toEqual([]);
  });

  it("lists the photos oldest first", () => {
    expect(
      ids([
        message({ idMessage: "THIRD", timestamp: at("2026-12-01T10:00:00Z") }),
        message({ idMessage: "FIRST", timestamp: at("2026-11-11T10:00:00Z") }),
        message({ idMessage: "SECOND", timestamp: at("2026-11-21T10:00:00Z") }),
      ]),
    ).toEqual(["FIRST", "SECOND", "THIRD"]);
  });
});
