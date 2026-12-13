import { createHmac } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { createZernioWebhookRouter } from "./zernio.webhook.js";

const SECRET = "zernio-test-secret";
const NOW = new Date("2026-12-08T10:00:00Z");

let db: TestDb;
let events = 0;

function server() {
  const app = express();
  app.use(
    "/api/zernio",
    express.raw({ type: "application/json" }),
    createZernioWebhookRouter({ db: async () => db, secret: () => SECRET, accountId: () => "acc-1", now: () => NOW }),
  );
  return app;
}

/** A signed delivery from Zernio, each with its own event id. */
function deliver(event: object) {
  events += 1;
  const body = JSON.stringify({ id: `evt-${events}`, account: { accountId: "acc-1" }, ...event });
  return request(server())
    .post("/api/zernio/webhook")
    .set("Content-Type", "application/json")
    .set("X-Zernio-Signature", createHmac("sha256", SECRET).update(body).digest("hex"))
    .send(body)
    .expect(200);
}

/** A reply to the sending number. */
const reply = (text: string, sender: object, extra: object = {}) => ({
  event: "message.received",
  message: { platform: "whatsapp", direction: "incoming", text, sender, attachments: [], ...extra },
});

async function optOuts() {
  const { rows } = await db.query<{ phone: string; reason: string }>("SELECT phone, reason FROM message_opt_outs ORDER BY phone");
  return rows;
}

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
});

describe("replies asking to stop", () => {
  it("puts the sender's number on the list, however the stop word is written", async () => {
    await deliver(reply("הסר", { id: "972501110001", phoneNumber: "+972501110001" }));
    await deliver(reply(" הסרה!! ", { id: "972501110002" }));
    await deliver(reply("להסרה", { id: "972501110003" }));
    await deliver(reply("STOP", { id: "972501110004" }));
    await deliver(reply("Unsubscribe 🙏", { id: "972501110005" }));

    expect(await optOuts()).toEqual(
      ["972501110001", "972501110002", "972501110003", "972501110004", "972501110005"].map((phone) => ({ phone, reason: "replied-stop" })),
    );
  });

  it("leaves other replies, the business's own messages and other accounts' events alone", async () => {
    const sender = { id: "972501110001", phoneNumber: "+972501110001" };
    await deliver(reply("הסר אותי מהקבוצה של אומן", sender));
    await deliver(reply("תודה!", sender));
    await deliver(reply("הסר", sender, { direction: "outgoing" }));
    await deliver({ ...reply("הסר", sender), account: { accountId: "acc-2" } });
    expect(await optOuts()).toEqual([]);
  });

  it("ignores a stop word from another platform, whose sender id is not a phone number", async () => {
    await deliver(reply("stop", { id: "17841400000000001" }, { platform: "instagram" }));
    expect(await optOuts()).toEqual([]);
  });

  it("refuses a stop reply with a bad or missing signature", async () => {
    const body = JSON.stringify({ id: "evt-unsigned", account: { accountId: "acc-1" }, ...reply("stop", { id: "972501110001" }) });
    await request(server()).post("/api/zernio/webhook").set("Content-Type", "application/json").set("X-Zernio-Signature", "0".repeat(64)).send(body).expect(401);
    await request(server()).post("/api/zernio/webhook").set("Content-Type", "application/json").send(body).expect(401);
    expect(await optOuts()).toEqual([]);
  });
});

describe("WhatsApp's block (131050)", () => {
  it("puts the number on the list for a lead's message and a customer's, and the customer's card gets the switch", async () => {
    const { rows } = await db.query<{ id: string }>("INSERT INTO customers (first_name, last_name, phone) VALUES ('דנה', 'כהן', '050-222-5566') RETURNING id");
    await db.query(
      `INSERT INTO messages (kind, dedup_key, customer_id, to_phone, body, send_at, status, provider_message_id, sent_at) VALUES
         ('custom', 'k-lead', NULL, '972502223344', 'x', $1, 'sent', 'wamid.lead', $1),
         ('holiday', 'k-customer', $2, '972502225566', 'x', $1, 'delivered', 'wamid.customer', $1),
         ('custom', 'k-invalid', NULL, '972502227788', 'x', $1, 'sent', 'wamid.invalid', $1)`,
      [NOW, rows[0]!.id],
    );

    await deliver({ event: "message.failed", message: { platformMessageId: "wamid.lead" }, error: { code: 131050 } });
    await deliver({ event: "message.failed", message: { platformMessageId: "wamid.customer" }, error: { code: "131050" } });
    // Not on WhatsApp: the message failed, and the number isn't put on the list.
    await deliver({ event: "message.failed", message: { platformMessageId: "wamid.invalid" }, error: { code: 131026 } });

    expect(await optOuts()).toEqual([
      { phone: "972502223344", reason: "whatsapp-block" },
      { phone: "972502225566", reason: "whatsapp-block" },
    ]);
    const card = await db.query<{ greetings_opt_out: boolean }>("SELECT greetings_opt_out FROM customers WHERE id = $1", [rows[0]!.id]);
    expect(card.rows[0]!.greetings_opt_out).toBe(true);
    const failures = await db.query<{ failure: string }>("SELECT failure FROM messages ORDER BY dedup_key");
    expect(failures.rows.map((row) => row.failure)).toEqual(["blocked", "invalid-number", "blocked"]);
  });
});
