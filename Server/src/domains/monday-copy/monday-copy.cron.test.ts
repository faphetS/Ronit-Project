import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ENV = vi.hoisted(() => ({ MONDAY_COPY_ENABLED: true, MONDAY_BOARD_CRM_ID: "1", MONDAY_BOARD_CRM_ARCHIVE_ID: "2" }));
vi.mock("../../config/env.js", () => ({ env: ENV }));
vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../monday/monday.client.js", () => ({ gql: vi.fn() }));
vi.mock("../../lib/cron-job.js", () => ({ scheduleExclusive: vi.fn() }));
vi.mock("./monday-copy.service.js", () => ({
  COPY_SCHEDULE: "0 7-23/2 * * *",
  copyFromMonday: vi.fn().mockResolvedValue(undefined),
  copyIfStale: vi.fn().mockResolvedValue(undefined),
  copyRecentLeads: vi.fn().mockResolvedValue(1),
}));

import type { Db } from "../../config/pg.js";

const db = {} as Db;

/** A fresh copy of the module each time: it remembers the database it was started with. */
async function load() {
  vi.resetModules();
  const cron = await import("./monday-copy.cron.js");
  const { scheduleExclusive } = await import("../../lib/cron-job.js");
  const { copyFromMonday, copyRecentLeads } = await import("./monday-copy.service.js");
  return { ...cron, scheduleExclusive: vi.mocked(scheduleExclusive), copyFromMonday: vi.mocked(copyFromMonday), copyRecentLeads: vi.mocked(copyRecentLeads) };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  ENV.MONDAY_COPY_ENABLED = true;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("startMondayCopy", () => {
  it("copies everything every 2 hours, and the recent leads every 10 minutes in between", async () => {
    const { startMondayCopy, scheduleExclusive, copyFromMonday, copyRecentLeads } = await load();
    startMondayCopy(db);
    const jobs = new Map(scheduleExclusive.mock.calls.map(([schedule, , job]) => [schedule, job]));
    expect([...jobs.keys()]).toEqual(["0 7-23/2 * * *", "5-55/10 * * * *"]);

    await jobs.get("5-55/10 * * * *")!();
    expect(copyRecentLeads).toHaveBeenCalledWith(expect.objectContaining({ db }));
    expect(copyFromMonday).not.toHaveBeenCalled();
  });
});

describe("leadChangedInMonday", () => {
  it("copies the recent leads 5 seconds later, once for notices that come together", async () => {
    const { startMondayCopy, leadChangedInMonday, copyRecentLeads } = await load();
    startMondayCopy(db);
    leadChangedInMonday();
    await vi.advanceTimersByTimeAsync(2_000);
    leadChangedInMonday();
    expect(copyRecentLeads).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(copyRecentLeads).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(copyRecentLeads).toHaveBeenCalledTimes(1);
  });

  it("copies again for a notice that comes after", async () => {
    const { startMondayCopy, leadChangedInMonday, copyRecentLeads } = await load();
    startMondayCopy(db);
    leadChangedInMonday();
    await vi.advanceTimersByTimeAsync(5_000);
    leadChangedInMonday();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(copyRecentLeads).toHaveBeenCalledTimes(2);
  });

  it("does nothing while the copy is off, or before it started", async () => {
    ENV.MONDAY_COPY_ENABLED = false;
    const { startMondayCopy, leadChangedInMonday, copyRecentLeads } = await load();
    leadChangedInMonday();
    startMondayCopy(db);
    leadChangedInMonday();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(copyRecentLeads).not.toHaveBeenCalled();
  });
});
