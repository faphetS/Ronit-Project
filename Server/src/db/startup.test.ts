import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
// The carry-over has its own tests; here it only has to run at the right moment.
vi.mock("../domains/leads-intake/lead-intake.carry-over.js", () => ({ carryOverInstagramMemory: vi.fn() }));

import { logger } from "../config/logger.js";
import { carryOverInstagramMemory, type CarryOverCounts } from "../domains/leads-intake/lead-intake.carry-over.js";
import { crmDatabase, useCrmDatabase } from "./startup.js";
import { createTestDb, TEST_DB_TIMEOUT_MS } from "./test-db.js";

const NOTHING_CARRIED: CarryOverCounts = {
  alreadyDone: false,
  knownSenders: { linked: 0, unmatched: 0, conflicts: 0 },
  clarifications: { linked: 0, deleted: 0 },
  recordings: { linked: 0, dropped: 0 },
};

beforeEach(() => {
  vi.mocked(carryOverInstagramMemory).mockReset();
  vi.mocked(logger.error).mockClear();
});

describe("useCrmDatabase", () => {
  it(
    "hands out the database it was given",
    async () => {
      const db = await createTestDb();
      useCrmDatabase(db);
      expect(await crmDatabase()).toBe(db);
      await db.close();
    },
    TEST_DB_TIMEOUT_MS,
  );

  it(
    "runs the carry-over once the migrations are in, and hands the database out only after it",
    async () => {
      const db = await createTestDb();
      const gate: { open?: (counts: CarryOverCounts) => void } = {};
      vi.mocked(carryOverInstagramMemory).mockImplementationOnce(
        () =>
          new Promise<CarryOverCounts>((resolve) => {
            gate.open = resolve;
          }),
      );
      useCrmDatabase(db);
      let handedOut = false;
      const ready = crmDatabase().then((given) => {
        handedOut = true;
        return given;
      });
      await vi.waitFor(() => expect(carryOverInstagramMemory).toHaveBeenCalledWith(db));
      expect(handedOut).toBe(false);
      gate.open?.(NOTHING_CARRIED);
      expect(await ready).toBe(db);
      expect(carryOverInstagramMemory).toHaveBeenCalledTimes(1);
      await db.close();
    },
    TEST_DB_TIMEOUT_MS,
  );

  it(
    "still hands out the database when the carry-over fails, and logs it",
    async () => {
      const db = await createTestDb();
      vi.mocked(carryOverInstagramMemory).mockRejectedValueOnce(new Error("disk full"));
      useCrmDatabase(db);
      expect(await crmDatabase()).toBe(db);
      expect(logger.error).toHaveBeenCalledWith({ err: expect.any(Error) }, "CRM leads carry-over failed; it runs again at the next start");
      await db.close();
    },
    TEST_DB_TIMEOUT_MS,
  );
});
