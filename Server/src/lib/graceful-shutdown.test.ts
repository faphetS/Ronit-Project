import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { logger } from "../config/logger.js";
import { FORCE_EXIT_MS, shutDownGracefully } from "./graceful-shutdown.js";

/** A promise the test settles itself, for CRM writes still in flight. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("shutDownGracefully", () => {
  it("closes the server, lets the CRM writes in flight finish, then exits cleanly", async () => {
    // A deploy used to cut CRM writes off mid-way (review 2, minor 2).
    const writes = deferred();
    const exit = vi.fn();
    let closed: (() => void) | undefined;
    shutDownGracefully("SIGTERM", {
      closeServer: (done) => (closed = done),
      writesSettled: () => writes.promise,
      exit,
    });
    expect(closed).toBeDefined();
    closed?.();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(exit).not.toHaveBeenCalled();
    writes.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    expect(logger.info).toHaveBeenCalledWith("SIGTERM received — shutting down gracefully");
  });

  it("still exits after 10 s if the writes or the connections never finish", async () => {
    const exit = vi.fn();
    shutDownGracefully("SIGINT", { closeServer: (done) => done(), writesSettled: () => new Promise<void>(() => undefined), exit });
    await vi.advanceTimersByTimeAsync(FORCE_EXIT_MS - 1);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(logger.error).toHaveBeenCalledWith("Forced shutdown after timeout");
    expect(FORCE_EXIT_MS).toBe(10_000);
  });
});
