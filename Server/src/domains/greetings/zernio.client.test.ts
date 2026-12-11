import { describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { zernioChannel } from "./greetings.channels.js";
import { createZernioClient } from "./zernio.client.js";

interface Call {
  url: string;
  method: string;
  body: unknown;
}

/** Zernio, answering every call with `status` and `answer`, and keeping what was asked. */
function fakeFetch(status: number, answer: unknown) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(answer), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

const client = (fetch: typeof globalThis.fetch) => createZernioClient({ apiKey: "key", accountId: "acc-1", baseUrl: "https://zernio.test/api/v1", fetch });

describe("createTemplate", () => {
  it("sends a video above the text and a footer under it, the way Zernio takes them", async () => {
    const { calls, fetch } = fakeFetch(200, { template: { status: "PENDING" } });
    const answer = await client(fetch).createTemplate({
      name: "message_1a2b3c",
      language: "he",
      body: "פרסומת\nשלום {{1}}",
      examples: ["שרה"],
      header: { kind: "video", sampleLink: "https://srv.test/api/media/tok" },
      footer: "רונית ברש. להסרה השיבו הסר",
    });
    expect(answer).toEqual({ status: "PENDING" });
    expect(calls).toEqual([
      {
        url: "https://zernio.test/api/v1/whatsapp/templates",
        method: "POST",
        body: {
          accountId: "acc-1",
          name: "message_1a2b3c",
          category: "MARKETING",
          language: "he",
          components: [
            { type: "header", format: "video", example: { header_handle: ["https://srv.test/api/media/tok"] } },
            { type: "body", text: "פרסומת\nשלום {{1}}", example: { body_text: [["שרה"]] } },
            { type: "footer", text: "רונית ברש. להסרה השיבו הסר" },
          ],
        },
      },
    ]);
  });

  it("keeps a greeting's template to its text alone", async () => {
    const { calls, fetch } = fakeFetch(200, { template: { status: "APPROVED" } });
    await client(fetch).createTemplate({ name: "hanukkah_5787_aaaaaa", language: "he", body: "חג שמח", examples: [] });
    expect((calls[0]!.body as { components: unknown[] }).components).toEqual([{ type: "body", text: "חג שמח" }]);
  });
});

describe("sendTemplate", () => {
  it("sends the file's link as this send's header, and nothing extra without one", async () => {
    const { calls, fetch } = fakeFetch(201, { data: { messageId: "wamid.1" } });
    const zernio = client(fetch);
    const sent = await zernio.sendTemplate({
      to: "972501112233",
      name: "message_1",
      language: "he",
      params: ["שרה"],
      headerLink: "https://srv.test/api/media/tok",
    });
    expect(sent).toEqual({ messageId: "wamid.1" });
    await zernio.sendTemplate({ to: "972501112233", name: "birthday_1", language: "he", params: [] });
    expect(calls.map((call) => call.body)).toEqual([
      {
        accountId: "acc-1",
        participantId: "972501112233",
        templateName: "message_1",
        templateLanguage: "he",
        templateParams: ["שרה"],
        headerMedia: { link: "https://srv.test/api/media/tok" },
      },
      { accountId: "acc-1", participantId: "972501112233", templateName: "birthday_1", templateLanguage: "he", templateParams: [] },
    ]);
  });

  it("keeps Zernio's status on its errors", async () => {
    const busy = client(fakeFetch(429, { error: "Rate limit exceeded. Please retry after 12 seconds." }).fetch);
    await expect(busy.sendTemplate({ to: "972501112233", name: "x", language: "he", params: [] })).rejects.toMatchObject({
      status: 429,
      code: "HTTP_429",
    });
  });
});

describe("zernioChannel", () => {
  it("asks for another try when Zernio is busy, and for no other failure", async () => {
    const busy = zernioChannel(client(fakeFetch(429, { error: "Rate limit exceeded." }).fetch));
    expect(await busy.sendTemplate!("972501112233", { name: "m", language: "he", params: [] })).toEqual({
      ok: false,
      error: "zernio:rate-limited",
      retry: true,
    });
    const refused = zernioChannel(client(fakeFetch(400, { error: "Too many messages sent to this recipient", code: "131056" }).fetch));
    expect(await refused.sendTemplate!("972501112233", { name: "m", language: "he", params: [] })).toEqual({ ok: false, error: "zernio:131056" });
  });
});
