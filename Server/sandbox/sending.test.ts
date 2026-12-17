import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { oneAtATime } from "./sending.js";

describe("oneAtATime", () => {
  it("starts a piece of work only once the one before it has ended, even when that one failed", async () => {
    const inTurn = oneAtATime();
    const steps: string[] = [];
    let endFirst: () => void = () => undefined;
    const first = inTurn(async () => {
      steps.push("first starts");
      await new Promise<void>((resolve) => {
        endFirst = () => resolve();
      });
      steps.push("first ends");
      throw new Error("the first failed");
    });
    const second = inTurn(async () => {
      steps.push("second");
      return 2;
    });

    await vi.waitFor(() => expect(steps).toEqual(["first starts"]));
    // The second waits while the first is still going.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(steps).toEqual(["first starts"]);

    endFirst();
    await expect(first).rejects.toThrow("the first failed");
    await expect(second).resolves.toBe(2);
    expect(steps).toEqual(["first starts", "first ends", "second"]);
  });
});
