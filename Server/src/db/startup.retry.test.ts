import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { state } = vi.hoisted(() => ({
  state: { db: null as unknown, getCalls: 0, migrateCalls: 0, migrateFailures: 0, carryOvers: 0 },
}));

vi.mock("../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../config/pg.js", () => ({
  getCrmDb: () => {
    state.getCalls++;
    return state.db;
  },
}));
vi.mock("./migrate.js", () => ({
  migrate: async () => {
    state.migrateCalls++;
    if (state.migrateFailures > 0) {
      state.migrateFailures--;
      throw new Error("connection refused");
    }
    return [];
  },
}));
vi.mock("../domains/leads-intake/lead-intake.carry-over.js", () => ({
  carryOverInstagramMemory: async () => {
    state.carryOvers++;
  },
}));

/**
 * A CRM that can't be reached at boot (review 2, minor 9): crmDatabase() used to remember null until a restart, so the
 * retry list couldn't drain and its rows gave up after 7 days. Each test loads startup.ts afresh, since it keeps state.
 */

const START = new Date("2026-12-15T08:00:00Z").getTime();
const fakeDb = { query: vi.fn(), exec: vi.fn(), transaction: vi.fn() };

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  Object.assign(state, { db: null, getCalls: 0, migrateCalls: 0, migrateFailures: 0, carryOvers: 0 });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("crmDatabase when the CRM can't be reached", () => {
  it("tries again on the first call a minute after it failed, and keeps the database once it's up", async () => {
    const { crmDatabase, CRM_RETRY_AFTER_MS } = await import("./startup.js");
    state.db = fakeDb;
    state.migrateFailures = 1;

    expect(await crmDatabase()).toBeNull();
    vi.setSystemTime(START + CRM_RETRY_AFTER_MS - 1);
    expect(await crmDatabase()).toBeNull();
    expect(state.migrateCalls).toBe(1);

    vi.setSystemTime(START + CRM_RETRY_AFTER_MS);
    expect(await crmDatabase()).toBe(fakeDb);
    expect(state.migrateCalls).toBe(2);
    expect(state.carryOvers).toBe(1);

    vi.setSystemTime(START + 10 * CRM_RETRY_AFTER_MS);
    expect(await crmDatabase()).toBe(fakeDb);
    expect(state.migrateCalls).toBe(2);
    expect(CRM_RETRY_AFTER_MS).toBe(60_000);
  });

  it("a server without DATABASE_URL stays off and doesn't keep asking", async () => {
    const { crmDatabase, CRM_RETRY_AFTER_MS } = await import("./startup.js");
    expect(await crmDatabase()).toBeNull();
    vi.setSystemTime(START + 5 * CRM_RETRY_AFTER_MS);
    expect(await crmDatabase()).toBeNull();
    expect(state.getCalls).toBe(1);
    expect(state.migrateCalls).toBe(0);
  });
});
