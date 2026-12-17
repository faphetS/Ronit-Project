import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// The old gateway, held: if anything called it, the test would see it, and nothing would leave.
const sendGatewayMessage = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../whatsapp/whatsapp.gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../whatsapp/whatsapp.gateway.js")>()),
  sendGatewayMessage,
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { dryRunChannel, gatewayChannel, zernioChannel } from "./greetings.channels.js";
import { sendDueMessages, type SenderDeps, type WhatsAppChannel } from "./outbox.sender.js";
import { seedReadyTemplates } from "./ready-templates.fixture.js";
import { ZernioError, type ZernioClient } from "./zernio.client.js";

// A Tuesday, noon in Israel.
const NOW = new Date("2026-12-08T10:00:00Z");
/** A custom message's two values: the first name, and the office's text filled for her. */
const PARAMS = ["שרה", "שלום שרה, נפתחה הרשמה לאומן"];

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  sendGatewayMessage.mockClear();
});

/** A custom message that is due, as the queue writes it: on a ready template, with the first name and the text it carries. */
async function customMessage(): Promise<string> {
  await seedReadyTemplates(db);
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO messages (kind, dedup_key, to_phone, body, send_at, template_name, template_language, template_params)
     VALUES ('custom', 'custom:safety:972501111111', '972501111111', 'שלום שרה', $1, 'ready_v1_ad_text', 'he', $2::text::jsonb) RETURNING id`,
    [new Date(NOW.getTime() - 60_000), JSON.stringify(PARAMS)],
  );
  return rows[0]!.id;
}

function deps(channel: WhatsAppChannel, overrides: Partial<SenderDeps> = {}): SenderDeps {
  return {
    db,
    channel,
    isAllowed: () => true,
    maxPerRun: 10,
    pacingMs: 0,
    now: () => NOW,
    sleep: async () => {},
    quiet: () => false,
    dailyLimit: 250,
    mediaLink: (token) => `https://srv.test/api/media/${token}`,
    ...overrides,
  };
}

async function statusOf(id: string): Promise<{ status: string; failure: string | null }> {
  const { rows } = await db.query<{ status: string; failure: string | null }>("SELECT status, failure FROM messages WHERE id = $1", [id]);
  return rows[0]!;
}

const notUsed = async (): Promise<never> => {
  throw new Error("not used");
};

describe("a custom message", () => {
  it("never goes out through the old gateway", async () => {
    const id = await customMessage();
    expect(await sendDueMessages(deps(gatewayChannel))).toEqual({ sent: 0, failed: 0, skipped: 1, retried: 0 });
    expect(await statusOf(id)).toEqual({ status: "skipped", failure: "needs-zernio" });
    expect(sendGatewayMessage).not.toHaveBeenCalled();
  });

  it("is only logged on the dry run", async () => {
    const id = await customMessage();
    expect(await sendDueMessages(deps(dryRunChannel))).toEqual({ sent: 0, failed: 0, skipped: 1, retried: 0 });
    expect(await statusOf(id)).toEqual({ status: "skipped", failure: "dry-run" });
  });

  it("goes through Zernio, and only to a number RONIT_WA_ALLOWED_NUMBERS lets through", async () => {
    const sendTemplate = vi.fn<ZernioClient["sendTemplate"]>(async () => ({ messageId: "wamid.1" }));
    const client: ZernioClient = { createTemplate: notUsed, templateStatus: notUsed, deleteTemplate: notUsed, sendTemplate };
    const id = await customMessage();

    expect(await sendDueMessages(deps(zernioChannel(client), { isAllowed: () => false }))).toEqual({ sent: 0, failed: 0, skipped: 1, retried: 0 });
    expect(await statusOf(id)).toEqual({ status: "skipped", failure: "not-allowed" });
    expect(sendTemplate).not.toHaveBeenCalled();

    // The same message once the number is on the list.
    await db.query("UPDATE messages SET status = 'queued', failure = NULL, claimed_at = NULL WHERE id = $1", [id]);
    expect(await sendDueMessages(deps(zernioChannel(client)))).toEqual({ sent: 1, failed: 0, skipped: 0, retried: 0 });
    expect(sendTemplate).toHaveBeenCalledWith({ to: "972501111111", name: "ready_v1_ad_text", language: "he", params: PARAMS });
    expect(sendGatewayMessage).not.toHaveBeenCalled();
  });

  /** A client whose send answers with this status. */
  const failingWith = (status: number, code: string): ZernioClient => ({
    createTemplate: notUsed,
    templateStatus: notUsed,
    deleteTemplate: notUsed,
    sendTemplate: async () => {
      throw new ZernioError(status, code, "boom");
    },
  });

  it.each([502, 500, 504, 408])("a Zernio %i on a send counts as maybe sent, so nothing sends it twice", async (status) => {
    const id = await customMessage();
    expect(await sendDueMessages(deps(zernioChannel(failingWith(status, "HTTP_ERROR"))))).toEqual({ sent: 0, failed: 1, skipped: 0, retried: 0 });
    expect(await statusOf(id)).toEqual({ status: "failed", failure: "zernio:NETWORK_UNCERTAIN" });
  });

  it("a Zernio 429 still goes back to the queue", async () => {
    const id = await customMessage();
    expect(await sendDueMessages(deps(zernioChannel(failingWith(429, "RATE_LIMITED"))))).toMatchObject({ sent: 0, failed: 0, retried: 1 });
    expect((await statusOf(id)).status).toBe("queued");
  });

  it("a Zernio 400 stays an ordinary final failure", async () => {
    const id = await customMessage();
    await sendDueMessages(deps(zernioChannel(failingWith(400, "BAD_PARAM"))));
    expect(await statusOf(id)).toEqual({ status: "failed", failure: "zernio:BAD_PARAM" });
  });
});

describe("the custom messages' code", () => {
  it("names nothing that sends through GreenAPI or the old gateway", () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const files = [
      "domains/greetings/audience.ts",
      "domains/greetings/custom-text.ts",
      "domains/greetings/daily-limit.ts",
      "domains/greetings/message-media.ts",
      "domains/greetings/numbers.ts",
      "domains/greetings/opt-outs.ts",
      "domains/greetings/quiet-times.ts",
      "domains/greetings/ready-templates.ts",
      "domains/dashboard/messages.service.ts",
      "domains/dashboard/messages.steps.ts",
      "domains/dashboard/opt-out.service.ts",
      "domains/dashboard/upload.ts",
    ];
    for (const file of files) {
      expect(readFileSync(join(src, file), "utf8"), file).not.toMatch(/greenapi|waInstance|sendGatewayMessage|gatewayChannel|sendText/i);
    }
  });
});
