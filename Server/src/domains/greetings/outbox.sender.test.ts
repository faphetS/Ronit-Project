import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { optOut } from "./opt-outs.js";
import { failInterruptedSends } from "./outbox.repository.js";
import { RETRY_AFTER_MS, sendDueMessages, type SenderDeps, type WhatsAppChannel } from "./outbox.sender.js";
import { seedReadyTemplates } from "./ready-templates.fixture.js";

const NOW = new Date("2026-12-04T14:00:00Z");
/** A custom message's two values, as the queue stores them: the first name, and the office's text filled for her. */
const PARAMS = ["שרה", "שלום שרה, נפתחה הרשמה לאומן"];

let db: TestDb;
const sendText = vi.fn<NonNullable<WhatsAppChannel["sendText"]>>();
const sendTemplate = vi.fn<NonNullable<WhatsAppChannel["sendTemplate"]>>();
const sleep = vi.fn<SenderDeps["sleep"]>();

/** WhatsApp's own API: templates only. */
const zernioLike: WhatsAppChannel = { name: "zernio", dryRun: false, sendTemplate };

function deps(overrides: Partial<SenderDeps> = {}): SenderDeps {
  return {
    db,
    channel: { name: "test", dryRun: false, sendText },
    isAllowed: () => true,
    maxPerRun: 10,
    pacingMs: 3000,
    now: () => NOW,
    sleep,
    // NOW is a Friday afternoon, a quiet time. Quiet times and the daily limit have their own tests (outbox.repository.test.ts).
    quiet: () => false,
    dailyLimit: 250,
    mediaLink: (token) => `https://srv.test/api/media/${token}`,
    ...overrides,
  };
}

async function addMessage(
  options: { kind?: "holiday" | "birthday" | "custom"; sendAt?: Date; to?: string; status?: string; claimedAt?: Date; template?: string; mediaId?: string } = {},
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO messages (kind, dedup_key, to_phone, body, send_at, status, claimed_at, template_name, template_language, template_params, media_id)
     VALUES ($1, $2, $3, 'חג שמח', $4, $5, $6, $7, $8, $9::text::jsonb, $10) RETURNING id`,
    [
      options.kind ?? "holiday",
      randomUUID(),
      options.to ?? "972501111111",
      options.sendAt ?? new Date(NOW.getTime() - 60_000),
      options.status ?? "queued",
      options.claimedAt ?? null,
      options.template ?? null,
      options.template ? "he" : null,
      options.template ? JSON.stringify(PARAMS) : null,
      options.mediaId ?? null,
    ],
  );
  return rows[0]!.id;
}

/** A custom message, as the queue writes it: on its ready template with both values, and its file when it has one. */
async function addCustomMessage(options: { media?: boolean } = {}): Promise<{ id: string; token: string | null }> {
  let mediaId: string | undefined;
  let token: string | null = null;
  if (options.media) {
    token = randomUUID();
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO message_media (token, kind, mime_type, file_name, size_bytes) VALUES ($1, 'image', 'image/png', 'x.png', 10) RETURNING id",
      [token],
    );
    mediaId = rows[0]!.id;
  }
  const id = await addMessage({ kind: "custom", template: options.media ? "ready_v1_ad_image" : "ready_v1_ad_text", ...(mediaId ? { mediaId } : {}) });
  return { id, token };
}

async function statusOf(id: string) {
  const { rows } = await db.query<{ status: string; failure: string | null; provider_message_id: string | null; send_at: Date }>(
    "SELECT status, failure, provider_message_id, send_at FROM messages WHERE id = $1",
    [id],
  );
  return rows[0]!;
}

beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  // The ready templates the custom messages go on, approved.
  await seedReadyTemplates(db);
  sendText.mockReset();
  sendText.mockResolvedValue({ ok: true, providerMessageId: null });
  sendTemplate.mockReset();
  sendTemplate.mockResolvedValue({ ok: true, providerMessageId: "wamid.t" });
  sleep.mockReset();
  sleep.mockResolvedValue(undefined);
});

describe("sendDueMessages", () => {
  it("sends what is due and records it", async () => {
    sendText.mockResolvedValue({ ok: true, providerMessageId: "wamid.1" });
    const id = await addMessage();

    expect(await sendDueMessages(deps())).toEqual({ sent: 1, failed: 0, skipped: 0, retried: 0 });
    expect(sendText).toHaveBeenCalledWith("972501111111", "חג שמח");
    expect(await statusOf(id)).toMatchObject({ status: "sent", failure: null, provider_message_id: "wamid.1" });
  });

  it("leaves messages that aren't due yet, and sends nothing in a quiet time", async () => {
    await addMessage({ sendAt: new Date(NOW.getTime() + 60_000) });
    expect(await sendDueMessages(deps())).toEqual({ sent: 0, failed: 0, skipped: 0, retried: 0 });
    await addMessage();
    expect(await sendDueMessages(deps({ quiet: () => true }))).toEqual({ sent: 0, failed: 0, skipped: 0, retried: 0 });
    expect(sendText).not.toHaveBeenCalled();
  });

  it("marks a failed send failed and never sends it again", async () => {
    sendText.mockResolvedValue({ ok: false, error: "gateway-send-failed" });
    const id = await addMessage();

    expect(await sendDueMessages(deps())).toEqual({ sent: 0, failed: 1, skipped: 0, retried: 0 });
    expect(await statusOf(id)).toMatchObject({ status: "failed", failure: "gateway-send-failed" });
    await sendDueMessages(deps());
    expect(sendText).toHaveBeenCalledTimes(1);
  });

  it("treats a channel that throws as a failed send", async () => {
    sendText.mockRejectedValue(new Error("socket hang up"));
    const id = await addMessage();
    await sendDueMessages(deps());
    expect(await statusOf(id)).toMatchObject({ status: "failed", failure: "socket hang up" });
  });

  it("skips numbers the allowlist doesn't open", async () => {
    const id = await addMessage();
    expect(await sendDueMessages(deps({ isAllowed: () => false }))).toEqual({ sent: 0, failed: 0, skipped: 1, retried: 0 });
    expect(sendText).not.toHaveBeenCalled();
    expect(await statusOf(id)).toMatchObject({ status: "skipped", failure: "not-allowed" });
  });

  it("sends nothing in a dry run, custom messages included, marking them skipped", async () => {
    const holiday = await addMessage();
    const { id: custom } = await addCustomMessage();
    const dryRun = { name: "dry-run", dryRun: true, sendText };
    expect(await sendDueMessages(deps({ channel: dryRun }))).toEqual({ sent: 0, failed: 0, skipped: 2, retried: 0 });
    expect(sendText).not.toHaveBeenCalled();
    expect(await statusOf(holiday)).toMatchObject({ status: "skipped", failure: "dry-run" });
    expect(await statusOf(custom)).toMatchObject({ status: "skipped", failure: "dry-run" });
  });

  it("skips a message whose number opted out after it was queued, whatever its kind", async () => {
    const holiday = await addMessage({ kind: "holiday", to: "972501111111" });
    const { id: custom } = await addCustomMessage();
    await optOut(db, "972501111111", "replied-stop", null, NOW);

    expect(await sendDueMessages(deps())).toEqual({ sent: 0, failed: 0, skipped: 2, retried: 0 });
    expect(sendText).not.toHaveBeenCalled();
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(await statusOf(holiday)).toMatchObject({ status: "skipped", failure: "opted-out" });
    expect(await statusOf(custom)).toMatchObject({ status: "skipped", failure: "opted-out" });
  });

  it("skips birthday greetings once birthdays are switched off", async () => {
    const birthday = await addMessage({ kind: "birthday" });
    const holiday = await addMessage({ kind: "holiday" });
    await db.query("UPDATE birthday_settings SET enabled = false");

    expect(await sendDueMessages(deps())).toEqual({ sent: 1, failed: 0, skipped: 1, retried: 0 });
    expect(await statusOf(birthday)).toMatchObject({ status: "skipped", failure: "birthdays-off" });
    expect(await statusOf(holiday)).toMatchObject({ status: "sent" });
  });

  it("paces real sends and stops at maxPerRun", async () => {
    for (let i = 0; i < 4; i += 1) await addMessage({ to: `97250000000${i}` });

    expect(await sendDueMessages(deps({ maxPerRun: 3 }))).toEqual({ sent: 3, failed: 0, skipped: 0, retried: 0 });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(3000);
  });
});

describe("sending custom messages", () => {
  it("never sends a custom message on a channel without templates, like the old gateway", async () => {
    const { id } = await addCustomMessage();
    expect(await sendDueMessages(deps())).toEqual({ sent: 0, failed: 0, skipped: 1, retried: 0 });
    expect(sendText).not.toHaveBeenCalled();
    expect(await statusOf(id)).toMatchObject({ status: "skipped", failure: "needs-zernio" });
  });

  it("sends a custom message as its template, with its file's public link as the header", async () => {
    const { id, token } = await addCustomMessage({ media: true });
    expect(await sendDueMessages(deps({ channel: zernioLike }))).toEqual({ sent: 1, failed: 0, skipped: 0, retried: 0 });
    expect(sendTemplate).toHaveBeenCalledWith("972501111111", {
      name: "ready_v1_ad_image",
      language: "he",
      params: PARAMS,
      headerLink: `https://srv.test/api/media/${token}`,
    });
    expect(await statusOf(id)).toMatchObject({ status: "sent", provider_message_id: "wamid.t" });
  });

  it("fails a message with a file when this server can't serve files", async () => {
    const { id } = await addCustomMessage({ media: true });
    expect(await sendDueMessages(deps({ channel: zernioLike, mediaLink: () => null }))).toEqual({ sent: 0, failed: 1, skipped: 0, retried: 0 });
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(await statusOf(id)).toMatchObject({ status: "failed", failure: "no-media-link" });
  });

  it("puts a message back for 10 minutes when Zernio is busy, and sends it then", async () => {
    const { id } = await addCustomMessage();
    sendTemplate.mockResolvedValueOnce({ ok: false, error: "zernio:rate-limited", retry: true });
    expect(await sendDueMessages(deps({ channel: zernioLike }))).toEqual({ sent: 0, failed: 0, skipped: 0, retried: 1 });
    expect(await statusOf(id)).toMatchObject({ status: "queued", failure: "zernio:rate-limited", send_at: new Date(NOW.getTime() + RETRY_AFTER_MS) });

    const later = new Date(NOW.getTime() + RETRY_AFTER_MS);
    expect(await sendDueMessages(deps({ channel: zernioLike, now: () => later }))).toEqual({ sent: 1, failed: 0, skipped: 0, retried: 0 });
    expect(await statusOf(id)).toMatchObject({ status: "sent", failure: null });
  });
});

describe("re-checking right before a send", () => {
  it("skips the rest of a batch when the office presses Stop mid-run", async () => {
    const { id: first } = await addCustomMessage();
    const second = await addMessage({ kind: "custom", template: "ready_v1_ad_text", to: "972502222222", sendAt: new Date(NOW.getTime() - 30_000) });
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO campaigns (kind, title, message, audience_kind, status, send_at) VALUES ('custom', 'x', 'x', 'mixed', 'sending', $1) RETURNING id",
      [NOW],
    );
    const campaign = rows[0]!.id;
    await db.query("UPDATE messages SET campaign_id = $1 WHERE id = ANY($2::uuid[])", [campaign, [first, second]]);
    sleep.mockImplementation(async () => {
      await db.query("UPDATE campaigns SET status = 'stopped' WHERE id = $1", [campaign]);
    });

    expect(await sendDueMessages(deps({ channel: zernioLike }))).toEqual({ sent: 1, failed: 0, skipped: 1, retried: 0 });
    expect(sendTemplate).toHaveBeenCalledTimes(1);
    expect(await statusOf(first)).toMatchObject({ status: "sent" });
    expect(await statusOf(second)).toMatchObject({ status: "skipped", failure: "stopped" });
  });

  it("puts the rest of a batch back when a quiet time starts mid-run", async () => {
    const first = await addMessage({ to: "972501111111" });
    const second = await addMessage({ to: "972502222222", sendAt: new Date(NOW.getTime() - 30_000) });
    sendText.mockResolvedValue({ ok: true, providerMessageId: "wamid.q" });

    expect(await sendDueMessages(deps({ quiet: () => sendText.mock.calls.length > 0 }))).toEqual({ sent: 1, failed: 0, skipped: 0, retried: 1 });
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(await statusOf(first)).toMatchObject({ status: "sent" });
    expect(await statusOf(second)).toMatchObject({ status: "queued", failure: "quiet-time", send_at: NOW });
  });
});

describe("failInterruptedSends", () => {
  it("fails a send a dead run left behind instead of sending it again", async () => {
    const stale = await addMessage({ status: "sending", claimedAt: new Date(NOW.getTime() - 20 * 60_000) });
    const recent = await addMessage({ status: "sending", claimedAt: new Date(NOW.getTime() - 60_000) });

    expect(await failInterruptedSends(db, NOW)).toBe(1);
    expect(await statusOf(stale)).toMatchObject({ status: "failed", failure: "interrupted" });
    expect(await statusOf(recent)).toMatchObject({ status: "sending" });
  });
});
