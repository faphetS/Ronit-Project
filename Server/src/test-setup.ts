import { vi } from "vitest";

/**
 * Runs before every test file (vitest.config.ts, setupFiles). The lead sources start a CRM write beside each Monday
 * write (domains/leads-intake/lead-intake.beside.ts). In main's own test files those writes would run the real intake
 * after the test is done and could randomly break it, so here they don't run at all. A test file about the CRM writes
 * opts back in at its top with vi.unmock("<its path to>/leads-intake/lead-intake.beside.js").
 */
vi.mock("./domains/leads-intake/lead-intake.beside.js", () => ({
  besideMonday: vi.fn(),
  crmWritesSettled: vi.fn(async () => undefined),
  crmIntake: vi.fn(async () => {
    throw new Error("CRM writes are off in this test file");
  }),
  crmRetryList: vi.fn(async () => {
    throw new Error("CRM writes are off in this test file");
  }),
}));
