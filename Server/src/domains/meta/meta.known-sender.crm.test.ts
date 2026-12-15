import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// This file is about the CRM writes beside Monday: the real ones, not test-setup.ts's stand-ins.
vi.unmock("../leads-intake/lead-intake.beside.js");

// Someone main already knows by her number writes on Instagram again. Main's memory (the server's SQLite, in memory
// here) and the CRM's intake (PGlite) are real; only the profile lookup and the welcome are stand-ins.

const state = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, DB_FILE_PATH: ":memory:" } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("../../db/startup.js", () => ({ crmDatabase: vi.fn(async () => state.db) }));
vi.mock("../whatsapp/uman-welcome.service.js", () => ({ maybeSendUmanWelcome: vi.fn(async () => undefined) }));
vi.mock("./meta.profile.service.js", () => ({ fetchIgProfile: vi.fn(async () => ({ id: "p", username: "test_profile" })) }));

import { getDb } from "../../config/db.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import type { Classification } from "../../lib/classify.js";
import { upsertKnownSender } from "../../lib/dedup.js";
import { crmWritesSettled } from "../leads-intake/lead-intake.beside.js";
import { copyUmanCommentToCrm } from "./meta.comment.crm.js";
import { copyDmToCrm } from "./meta.crm.js";

const SENDER = "ig-test-1";
const uman: Classification = { interested: true, service: "uman", extractedName: null, extractedPhone: null, confidence: 0.9, rawResponse: "" };

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  state.db = db;
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  getDb().exec("DELETE FROM known_senders; DELETE FROM pending_clarifications; DELETE FROM held_leads; DELETE FROM lead_intake_retry;");
  // Main knows her: her Monday row and the number she gave.
  upsertKnownSender({ platform: "instagram", senderId: SENDER, mondayItemId: "m-1", phone: "0500000101" });
});

/** Her lead copied from her Monday row: her number, no Instagram id (the copy never carries one). */
async function copiedLead(): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, status, source, created_at, updated_at)
     VALUES ('m-1', 'live', 'g', 'דנה טסט', '972500000101', 'talking', 'instagram', '2026-12-01T08:00:00Z', '2026-12-01T08:00:00Z')
     RETURNING id`,
  );
  return rows[0].id;
}

async function liveLeads(): Promise<Array<{ id: string; instagram_id: string | null }>> {
  return (await db.query<{ id: string; instagram_id: string | null }>("SELECT id, instagram_id FROM leads WHERE removed_at IS NULL")).rows;
}

describe("someone main knows by her number writes on Instagram again", () => {
  it("a DM without a number goes onto her copied lead, which takes her Instagram id", async () => {
    const copied = await copiedLead();

    copyDmToCrm({ messageText: "מתי הטיסה?", senderId: SENDER, messageId: "msg-1" }, uman);
    await crmWritesSettled();

    expect(await liveLeads()).toEqual([{ id: copied, instagram_id: SENDER }]);
    expect((await db.query("SELECT last_message FROM leads WHERE id = $1", [copied])).rows).toEqual([{ last_message: "הודעה 1: מתי הטיסה?" }]);
  });

  it("her Instagram-only lead from before joins her copied lead", async () => {
    const copied = await copiedLead();
    await db.query(
      `INSERT INTO leads (name, instagram_id, status, source, created_at, updated_at)
       VALUES ('test_profile', $1, 'new', 'instagram', '2026-12-10T08:00:00Z', '2026-12-10T08:00:00Z')`,
      [SENDER],
    );

    copyDmToCrm({ messageText: "שלום", senderId: SENDER, messageId: "msg-2" }, uman);
    await crmWritesSettled();

    expect(await liveLeads()).toEqual([{ id: copied, instagram_id: SENDER }]);
  });

  it("an אומן comment goes onto her copied lead too", async () => {
    const copied = await copiedLead();

    copyUmanCommentToCrm({ commentText: "אומן", commenterId: SENDER, commenterUsername: "test_profile" });
    await crmWritesSettled();

    expect(await liveLeads()).toEqual([{ id: copied, instagram_id: SENDER }]);
  });
});
