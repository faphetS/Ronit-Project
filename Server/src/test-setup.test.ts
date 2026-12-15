import { describe, expect, it, vi } from "vitest";
import { besideMonday, crmWritesSettled } from "./domains/leads-intake/lead-intake.beside.js";

/**
 * Main's own test files run their sources without the CRM writes beside Monday (src/test-setup.ts), so a write that
 * finishes late can't randomly break them (review 2, minor 1). The *.crm.test.ts files opt back in with vi.unmock.
 */
describe("the test setup", () => {
  it("doesn't run a source's CRM write in a test file that doesn't ask for it", async () => {
    const write = vi.fn(async () => undefined);
    besideMonday("a test", null, write);
    await crmWritesSettled();
    expect(write).not.toHaveBeenCalled();
    expect(vi.isMockFunction(besideMonday)).toBe(true);
  });
});
