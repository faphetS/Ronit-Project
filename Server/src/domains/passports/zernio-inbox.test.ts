import { describe, expect, it, vi } from "vitest";
import { ZernioError } from "../greetings/zernio.client.js";
import { createZernioInbox, permanentDownloadFailure, photoTypeOf } from "./zernio-inbox.js";

function zernio(answer: () => Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return answer();
  }) as unknown as typeof globalThis.fetch;
  const inbox = createZernioInbox({ apiKey: "key-1", accountId: "acc-1", baseUrl: "https://zernio.com/api/v1/", fetch });
  return { calls, inbox };
}

describe("downloadPhoto", () => {
  it("fetches the media path from Zernio's API, with the key", async () => {
    const { calls, inbox } = zernio(() => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), { headers: { "Content-Type": "image/jpeg" } }));

    expect(await inbox.downloadPhoto("/v1/whatsapp/media/abc123")).toEqual({ bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), mimeType: "image/jpeg" });
    expect(calls[0]!.url).toBe("https://zernio.com/api/v1/whatsapp/media/abc123");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer key-1");
  });

  it("tells the type from the bytes, whatever the header says", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    const { inbox } = zernio(() => new Response(png, { headers: { "Content-Type": "application/octet-stream" } }));
    expect(await inbox.downloadPhoto("/v1/whatsapp/media/1")).toEqual({ bytes: Buffer.from(png), mimeType: "image/png" });
  });

  it("fetches nothing but a WhatsApp media path", async () => {
    const { calls, inbox } = zernio(() => new Response("x"));

    await expect(inbox.downloadPhoto("https://elsewhere.example/x.jpg")).rejects.toMatchObject({ code: "BAD_MEDIA_PATH" });
    await expect(inbox.downloadPhoto("/v1/whatsapp/media/..")).rejects.toMatchObject({ code: "BAD_MEDIA_PATH" });
    await expect(inbox.downloadPhoto("/v1/whatsapp/media/a/../../users")).rejects.toMatchObject({ code: "BAD_MEDIA_PATH" });
    expect(calls).toHaveLength(0);
  });

  it("refuses an answer that isn't a photo, or is over 10 MB", async () => {
    const pdf = zernio(() => new Response("%PDF", { headers: { "Content-Type": "application/pdf" } }));
    await expect(pdf.inbox.downloadPhoto("/v1/whatsapp/media/1")).rejects.toMatchObject({ status: 415 });

    const big = zernio(() => new Response(new Uint8Array(11 * 1024 * 1024), { headers: { "Content-Type": "image/png" } }));
    await expect(big.inbox.downloadPhoto("/v1/whatsapp/media/1")).rejects.toMatchObject({ status: 413 });
  });

  it("tells a lasting failure from one worth trying again", async () => {
    const gone = zernio(() => new Response("expired", { status: 400 }));
    expect(permanentDownloadFailure(await gone.inbox.downloadPhoto("/v1/whatsapp/media/1").catch((err: unknown) => err))).toBe(true);

    const busy = zernio(() => new Response("busy", { status: 503 }));
    expect(permanentDownloadFailure(await busy.inbox.downloadPhoto("/v1/whatsapp/media/1").catch((err: unknown) => err))).toBe(false);
    expect(permanentDownloadFailure(new ZernioError(0, "NETWORK_ERROR", "down"))).toBe(false);
  });
});

describe("sendReply", () => {
  it("posts the text in the customer's conversation, for the account", async () => {
    const { calls, inbox } = zernio(() => Response.json({ success: true, data: { messageId: "wamid.reply", conversationId: "conv-1" } }));

    expect(await inbox.sendReply("conv-1", "תודה")).toEqual({ messageId: "wamid.reply" });
    expect(calls[0]!.url).toBe("https://zernio.com/api/v1/inbox/conversations/conv-1/messages");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ accountId: "acc-1", message: "תודה" });
  });

  it("throws Zernio's error", async () => {
    const { inbox } = zernio(() => Response.json({ error: "Outside the window", code: "131047" }, { status: 403 }));
    await expect(inbox.sendReply("conv-1", "x")).rejects.toMatchObject({ status: 403, code: "131047" });
  });
});

describe("photoTypeOf", () => {
  it("knows JPEG, PNG and WebP by their first bytes", () => {
    expect(photoTypeOf(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0]))).toBe("image/jpeg");
    expect(photoTypeOf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(photoTypeOf(Buffer.concat([Buffer.from("RIFF"), Buffer.from([1, 2, 3, 4]), Buffer.from("WEBPVP8 ")]))).toBe("image/webp");
    expect(photoTypeOf(Buffer.from("%PDF-1.7"))).toBeNull();
    expect(photoTypeOf(Buffer.alloc(0))).toBeNull();
  });
});
