import { describe, expect, it, vi } from "vitest";
import { EMPTY_AUDIENCE } from "../rules";
import { NotFoundError } from "../services";
import { createApiClient } from "./client";
import { createHttpMessagesService } from "./messages";

const ORIGIN = "https://api.example.com";

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(status < 400 ? { status: "ok", data } : { status: "error", code: "NOT_FOUND", message: "Not found" }), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** The messages service on a fetch that answers every call with `status`, and records what was asked. */
function setup(status = 200, data: unknown = {}) {
  const send = vi.fn<typeof fetch>(async () => json(status, data));
  return { send, messages: createHttpMessagesService(createApiClient({ baseUrl: ORIGIN, fetch: send })) };
}

describe("the HTTP messages service", () => {
  it("reads and changes messages at their own paths", async () => {
    const { send, messages } = setup();
    await messages.list();
    await messages.get("m-1");
    await messages.create({ title: "עדכון לנוסעים", leadIds: ["l-1"] });
    await messages.update("m-1", { message: "שלום {שם פרטי}", sendAt: null });
    await messages.count(EMPTY_AUDIENCE, "שלום");
    await messages.remove("m-1");
    for (const step of ["submit", "sendTest", "approve", "stop", "resendFailed"] as const) await messages[step]("m-1");
    expect(send.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
      [`${ORIGIN}/api/dashboard/messages`, "GET", undefined],
      [`${ORIGIN}/api/dashboard/messages/m-1`, "GET", undefined],
      [`${ORIGIN}/api/dashboard/messages`, "POST", JSON.stringify({ title: "עדכון לנוסעים", leadIds: ["l-1"] })],
      [`${ORIGIN}/api/dashboard/messages/m-1`, "POST", JSON.stringify({ message: "שלום {שם פרטי}", sendAt: null })],
      [`${ORIGIN}/api/dashboard/messages/audience-count`, "POST", JSON.stringify({ audience: EMPTY_AUDIENCE, message: "שלום" })],
      [`${ORIGIN}/api/dashboard/messages/m-1/delete`, "POST", "{}"],
      [`${ORIGIN}/api/dashboard/messages/m-1/submit`, "POST", "{}"],
      [`${ORIGIN}/api/dashboard/messages/m-1/test`, "POST", "{}"],
      [`${ORIGIN}/api/dashboard/messages/m-1/approve`, "POST", "{}"],
      [`${ORIGIN}/api/dashboard/messages/m-1/stop`, "POST", "{}"],
      [`${ORIGIN}/api/dashboard/messages/m-1/resend-failed`, "POST", "{}"],
    ]);
  });

  it("sends a file as it is, with its type and name in the headers, and reads it back by version", async () => {
    const { send, messages } = setup();
    const file = new File([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)], "טיסה לאומן.jpg", { type: "image/jpeg" });
    await messages.attach("m-1", file);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe(`${ORIGIN}/api/dashboard/messages/m-1/media`);
    expect(init).toMatchObject({
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "image/jpeg", "X-File-Name": encodeURIComponent("טיסה לאומן.jpg") },
    });
    expect(init?.body).toBe(file);
    expect(messages.mediaUrl("m-1", "f-9")).toBe(`${ORIGIN}/api/dashboard/messages/m-1/media?v=f-9`);
  });

  it("turns a 404 into the NotFoundError the screens recognise", async () => {
    const { messages } = setup(404);
    await expect(messages.get("m-404")).rejects.toBeInstanceOf(NotFoundError);
  });
});
