import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createGreenApiClient, GREENAPI_READ_METHODS, GreenApiError } from "./greenapi-client.js";

const READ_URL =
  /^(GET|POST|DELETE) https:\/\/7103\.api\.greenapi\.com\/waInstance1101000001\/(receiveNotification|deleteNotification|downloadFile|getSettings|getStateInstance|getChats|getChatHistory)\/token-123(\/\d+|\?receiveTimeout=\d+)?$/;

function recordingClient(answers: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const client = createGreenApiClient({
    apiUrl: "https://7103.api.greenapi.com/",
    instanceId: "1101000001",
    apiToken: "token-123",
    fetch: async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      const method = /\/waInstance\d+\/(\w+)\//.exec(url)?.[1] ?? "";
      return new Response(JSON.stringify(answers[method] ?? null), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });
  return { client, calls };
}

describe("the GreenAPI client", () => {
  it("has only the read methods", () => {
    expect(Object.keys(recordingClient().client).sort()).toEqual([...GREENAPI_READ_METHODS].sort());
  });

  it("calls GreenAPI only on the read methods' URLs", async () => {
    const { client, calls } = recordingClient({
      receiveNotification: { receiptId: 7, body: { typeWebhook: "incomingMessageReceived" } },
      deleteNotification: { result: true },
      downloadFile: { downloadUrl: "https://media.example/x.jpg" },
      getSettings: { keepOnlineStatus: "no" },
      getStateInstance: { stateInstance: "authorized" },
      getChats: [{ id: "972501111111@c.us", name: "Sara" }, { id: "120363000000000001@g.us", name: "A group" }, { name: "no id" }],
      getChatHistory: [{ type: "incoming", idMessage: "BAE5A", timestamp: 1765000000, typeMessage: "imageMessage" }],
    });

    expect(await client.receiveNotification(20)).toEqual({ receiptId: 7, body: { typeWebhook: "incomingMessageReceived" } });
    await client.deleteNotification(7);
    expect(await client.downloadFile("972501111111@c.us", "BAE5A")).toBe("https://media.example/x.jpg");
    expect(await client.getSettings()).toEqual({ keepOnlineStatus: "no" });
    expect(await client.getStateInstance()).toBe("authorized");
    // Only the chats' ids are kept: no names.
    expect(await client.getChats()).toEqual([{ id: "972501111111@c.us" }, { id: "120363000000000001@g.us" }]);
    expect(await client.getChatHistory("972501111111@c.us", 500)).toEqual([
      { type: "incoming", idMessage: "BAE5A", timestamp: 1765000000, typeMessage: "imageMessage" },
    ]);

    expect(calls).toHaveLength(7);
    for (const call of calls) expect(call).toMatch(READ_URL);
    expect(calls[0]).toBe("GET https://7103.api.greenapi.com/waInstance1101000001/receiveNotification/token-123?receiveTimeout=20");
    expect(calls[1]).toBe("DELETE https://7103.api.greenapi.com/waInstance1101000001/deleteNotification/token-123/7");
    expect(calls[5]).toBe("GET https://7103.api.greenapi.com/waInstance1101000001/getChats/token-123");
    expect(calls[6]).toBe("POST https://7103.api.greenapi.com/waInstance1101000001/getChatHistory/token-123");
  });

  it("asks for a chat's history by its id and a whole number of messages, and refuses an answer that isn't a list", async () => {
    const bodies: unknown[] = [];
    const client = createGreenApiClient({
      apiUrl: "https://7103.api.greenapi.com",
      instanceId: "1101000001",
      apiToken: "token-123",
      fetch: async (_input, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ not: "a list" }), { status: 200 });
      },
    });
    const refused = await client.getChatHistory("972501111111@c.us", 250.4).catch((err: unknown) => err);
    expect(bodies).toEqual([{ chatId: "972501111111@c.us", count: 250 }]);
    expect(refused).toMatchObject({ status: 502, code: "BAD_HISTORY" });
  });

  it("reads an empty queue as no notification, and keeps the wait between 5 and 60 seconds", async () => {
    const { client, calls } = recordingClient();
    expect(await client.receiveNotification(1)).toBeNull();
    await client.receiveNotification(600);
    expect(calls.map((call) => call.split("=")[1])).toEqual(["5", "60"]);
  });

  it("never puts the URL, which holds the token, in an error", async () => {
    const offline = createGreenApiClient({
      apiUrl: "https://7103.api.greenapi.com",
      instanceId: "1101000001",
      apiToken: "token-123",
      fetch: async () => {
        throw new TypeError("fetch failed: https://7103.api.greenapi.com/waInstance1101000001/getSettings/token-123");
      },
    });
    const unreachable = await offline.getSettings().catch((err: unknown) => err);
    expect(unreachable).toBeInstanceOf(GreenApiError);
    expect(unreachable).toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    expect((unreachable as Error).message).not.toContain("token-123");

    const refused = createGreenApiClient({
      apiUrl: "https://7103.api.greenapi.com",
      instanceId: "1101000001",
      apiToken: "token-123",
      fetch: async () => new Response("no", { status: 401 }),
    });
    const denied = await refused.getStateInstance().catch((err: unknown) => err);
    expect(denied).toMatchObject({ status: 401, code: "HTTP_401" });
    expect((denied as Error).message).not.toContain("token-123");
  });
});

describe("the server's code", () => {
  it("builds GreenAPI URLs only in the read-only client, which names no method that sends or changes anything", () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) files.push(path);
      }
    };
    walk(src);
    const building = files.filter((path) => readFileSync(path, "utf8").includes("waInstance"));
    expect(building.map((path) => path.slice(src.length + 1).replaceAll("\\", "/"))).toEqual(["domains/passports/greenapi-client.ts"]);

    const client = readFileSync(join(src, "domains", "passports", "greenapi-client.ts"), "utf8");
    for (const method of [
      "sendMessage",
      "sendFileByUrl",
      "sendFileByUpload",
      "sendPoll",
      "sendLocation",
      "sendContact",
      "sendInteractiveButtons",
      "forwardMessages",
      "readChat",
      "setSettings",
      "editMessage",
      "deleteMessage",
      "sendTyping",
      "logout",
      "reboot",
    ]) {
      expect(client).not.toContain(method);
    }
  });
});
