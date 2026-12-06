import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { logger } from "../../config/logger.js";
import type { Queryable } from "../../config/pg.js";
import { createTestDb, TEST_DB_TIMEOUT_MS, type TestDb } from "../../db/test-db.js";
import { GreenApiError, type GreenApiNotification } from "./greenapi-client.js";
import { FIXTURE_NOW, incomingPhoto, incomingText } from "./greenapi.fixture.js";
import { pullOnce, settingsProblems, startGreenApiPuller, type PullerDeps } from "./greenapi-puller.js";

const GOOD = { markIncomingMessagesReaded: "no", keepOnlineStatus: "no", webhookUrl: "", incomingWebhook: "yes" };
const BUSY = () => new GreenApiError(503, "HTTP_503", "GreenAPI receiveNotification answered 503");

interface FakeGreenApi {
  queue: GreenApiNotification[];
  /** What each call to receiveNotification does before the queue is read: throw this error, or read. */
  plan: Array<Error | "read">;
  deleted: number[];
  received: number;
  settings: Record<string, unknown>;
  /** getStateInstance's answers in order; the last one repeats. */
  states: string[];
  stateChecks: number;
  onEmpty: () => void;
  client: PullerDeps["client"];
}

function fakeGreenApi(): FakeGreenApi {
  const fake: FakeGreenApi = {
    queue: [],
    plan: [],
    deleted: [],
    received: 0,
    settings: { ...GOOD },
    states: ["authorized"],
    stateChecks: 0,
    onEmpty: () => undefined,
    client: {
      async receiveNotification() {
        fake.received += 1;
        const step = fake.plan.shift();
        if (step instanceof Error) throw step;
        // GreenAPI hands out the oldest notification until it's deleted.
        const first = fake.queue[0];
        if (first) return first;
        fake.onEmpty();
        return null;
      },
      async deleteNotification(receiptId) {
        fake.deleted.push(receiptId);
        fake.queue = fake.queue.filter((notification) => notification.receiptId !== receiptId);
      },
      async getSettings() {
        return fake.settings;
      },
      async getStateInstance() {
        fake.stateChecks += 1;
        return fake.states.length > 1 ? fake.states.shift()! : fake.states[0]!;
      },
    },
  };
  return fake;
}

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, TEST_DB_TIMEOUT_MS);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  vi.clearAllMocks();
});

const queued = (receiptId: number, body: Record<string, unknown>): GreenApiNotification => ({ receiptId, body });
const pullDeps = (fake: FakeGreenApi, queryable: Queryable = db) => ({ client: fake.client, db: queryable, settings: { allowedNumbers: null }, now: () => FIXTURE_NOW });

/** Runs the loop on a fake clock: every wait moves the clock on at once. It stops at the first empty pull unless onEmpty says otherwise. */
function run(fake: FakeGreenApi, hooks: { onSleep?: (ms: number) => void; onEmpty?: (stop: () => void, advance: (ms: number) => void) => void } = {}) {
  let clock = FIXTURE_NOW.getTime();
  const sleeps: number[] = [];
  const photosArrived = vi.fn();
  const control = { stop: () => undefined as unknown };
  const advance = (ms: number) => {
    clock += ms;
  };
  fake.onEmpty = () => (hooks.onEmpty ? hooks.onEmpty(() => control.stop(), advance) : control.stop());
  const puller = startGreenApiPuller({
    client: fake.client,
    db,
    settings: { allowedNumbers: null },
    now: () => new Date(clock),
    photosArrived,
    waitSeconds: 5,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
      hooks.onSleep?.(ms);
    },
  });
  control.stop = () => void puller.stop();
  return { ended: puller.ended, sleeps, photosArrived };
}

describe("pullOnce", () => {
  it("stores a photo, then deletes its notification", async () => {
    const fake = fakeGreenApi();
    fake.queue = [queued(1, incomingPhoto())];

    expect(await pullOnce(pullDeps(fake))).toBe("stored");
    expect(fake.deleted).toEqual([1]);
    expect((await db.query("SELECT message_key FROM whatsapp_photos")).rows).toEqual([{ message_key: "greenapi:BAE5F4886F6F2D05" }]);
  });

  it("keeps the notification when storing fails, so it comes back", async () => {
    const fake = fakeGreenApi();
    fake.queue = [queued(1, incomingPhoto())];
    const down: Queryable = {
      query: async () => {
        throw new Error("database down");
      },
    } as unknown as Queryable;

    await expect(pullOnce(pullDeps(fake, down))).rejects.toThrow("database down");
    expect(fake.deleted).toEqual([]);
  });

  it("deletes what it passes over, storing nothing, and an empty queue is just empty", async () => {
    const fake = fakeGreenApi();
    fake.queue = [queued(1, incomingText())];

    expect(await pullOnce(pullDeps(fake))).toBe("not-a-photo");
    expect(await pullOnce(pullDeps(fake))).toBe("empty");
    expect(fake.deleted).toEqual([1]);
    expect((await db.query("SELECT 1 FROM whatsapp_photos")).rows).toEqual([]);
  });
});

describe("settingsProblems", () => {
  it("passes the settings that show nothing on WhatsApp, and names each one that would", () => {
    expect(settingsProblems(GOOD)).toEqual([]);
    expect(settingsProblems({ ...GOOD, markIncomingMessagesReaded: "yes" })).toEqual([expect.stringContaining("markIncomingMessagesReaded")]);
    expect(settingsProblems({ ...GOOD, keepOnlineStatus: "yes" })).toEqual([expect.stringContaining("keepOnlineStatus")]);
    expect(settingsProblems({ ...GOOD, webhookUrl: "https://hooks.example/x" })).toEqual([expect.stringContaining("webhookUrl")]);
    expect(settingsProblems({ ...GOOD, incomingWebhook: "no" })).toEqual([expect.stringContaining("incomingWebhook")]);
    // A missing webhookUrl is empty; the other three must be there.
    expect(settingsProblems({})).toHaveLength(3);
  });
});

describe("the pull loop", () => {
  it("starts the worker after each photo it stores, and deletes everything it pulls", async () => {
    const fake = fakeGreenApi();
    fake.queue = [queued(1, incomingPhoto({ idMessage: "BAE5A" })), queued(2, incomingPhoto({ idMessage: "BAE5B" })), queued(3, incomingText())];
    const { ended, photosArrived } = run(fake);
    await ended;

    expect(photosArrived).toHaveBeenCalledTimes(2);
    expect(fake.deleted).toEqual([1, 2, 3]);
  });

  it("waits 30 s, then 1, 2 and 5 minutes after failures, and starts over after a good pull", async () => {
    const fake = fakeGreenApi();
    fake.plan = [BUSY(), BUSY(), BUSY(), BUSY(), BUSY()];
    const first = run(fake);
    await first.ended;
    expect(first.sleeps).toEqual([30_000, 60_000, 120_000, 300_000, 300_000]);

    const again = fakeGreenApi();
    again.plan = [BUSY(), BUSY(), "read", BUSY()];
    again.queue = [queued(1, incomingPhoto())];
    const second = run(again);
    await second.ended;
    expect(second.sleeps).toEqual([30_000, 60_000, 30_000]);
  });

  it("doesn't pull while a setting is wrong, says which, and starts once it's fixed", async () => {
    const fake = fakeGreenApi();
    fake.settings = { ...GOOD, markIncomingMessagesReaded: "yes" };
    let pulledWhileWrong = -1;
    const { ended, sleeps } = run(fake, {
      onSleep: () => {
        pulledWhileWrong = fake.received;
        fake.settings = { ...GOOD };
      },
    });
    await ended;

    expect(pulledWhileWrong).toBe(0);
    expect(sleeps).toEqual([600_000]);
    expect(fake.received).toBe(1);
    expect(logger.error).toHaveBeenCalledWith({ problems: [expect.stringContaining("markIncomingMessagesReaded")] }, expect.any(String));
  });

  it("logs once when the link to the phone drops, and once when it's back", async () => {
    const fake = fakeGreenApi();
    fake.states = ["notAuthorized", "notAuthorized", "authorized"];
    const { ended } = run(fake, {
      onEmpty: (stop, advance) => {
        if (fake.stateChecks >= 3) stop();
        else advance(600_000);
      },
    });
    await ended;

    const errors = vi.mocked(logger.error).mock.calls.filter(([, message]) => String(message).includes("not linked"));
    expect(errors).toEqual([[{ state: "notAuthorized" }, expect.any(String)]]);
    expect(vi.mocked(logger.info).mock.calls.filter(([message]) => String(message).includes("linked to Ronit's WhatsApp again"))).toHaveLength(1);
  });
});
