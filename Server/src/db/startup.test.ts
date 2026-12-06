import { describe, expect, it, vi } from "vitest";

vi.mock("../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { crmDatabase, useCrmDatabase } from "./startup.js";
import { createTestDb, TEST_DB_TIMEOUT_MS } from "./test-db.js";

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
});
