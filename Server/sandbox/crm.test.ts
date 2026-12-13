import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { TEST_DB_TIMEOUT_MS } from "../src/db/test-db.js";
import { openSandboxCrm, resetSandboxCrm, upsertSandboxUser, type SandboxCrm } from "./crm.js";
import { SANDBOX_NUMBERS, SANDBOX_STAFF_PHONE } from "./people.js";

let dir: string;
let crm: SandboxCrm;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "sandbox-crm-"));
  crm = await openSandboxCrm(path.join(dir, "crm"));
}, TEST_DB_TIMEOUT_MS);

afterAll(async () => {
  await crm.close();
  await rm(dir, { recursive: true, force: true });
});

async function count(table: string): Promise<number> {
  const { rows } = await crm.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0]!.n;
}

describe("the sandbox's CRM", () => {
  it("has made-up customers, a lead in every case, and a trip with three customers", async () => {
    expect(await count("customers")).toBe(8);
    expect(await count("leads")).toBe(8);
    expect(await count("group_members")).toBe(3);
    const { rows } = await crm.query<{ phone: string }>(
      "SELECT phone FROM customers WHERE phone IS NOT NULL UNION SELECT phone FROM leads WHERE phone ~ '^9725'",
    );
    for (const { phone } of rows) expect(SANDBOX_NUMBERS).toContain(phone);
  });

  it("puts the same people back after a reset, with messages, templates and opt-outs emptied", async () => {
    await crm.query("INSERT INTO message_opt_outs (phone, reason) VALUES ('972500000401', 'office')");
    await resetSandboxCrm(crm);
    await resetSandboxCrm(crm);
    expect(await count("message_opt_outs")).toBe(0);
    expect(await count("customers")).toBe(8);
    expect(await count("leads")).toBe(8);
    expect(await count("group_members")).toBe(3);
    expect(await count("birthday_settings")).toBe(1);
  });

  it("gives the sandbox's user a WhatsApp number the sandbox opens, for test sends", async () => {
    const id = await upsertSandboxUser(crm);
    expect(await upsertSandboxUser(crm)).toBe(id);
    const { rows } = await crm.query<{ whatsapp_phone: string }>("SELECT whatsapp_phone FROM staff_users WHERE id = $1", [id]);
    expect(rows[0]!.whatsapp_phone).toBe(SANDBOX_STAFF_PHONE);
    expect(SANDBOX_NUMBERS).toContain(SANDBOX_STAFF_PHONE);
  });
});
