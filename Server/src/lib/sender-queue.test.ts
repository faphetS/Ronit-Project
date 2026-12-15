import { describe, it, expect } from "vitest";
import { runForSender } from "./sender-queue.js";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("runForSender", () => {
  it("runs one sender's tasks one at a time, in the order they arrived", async () => {
    const order: string[] = [];
    const gate = deferred();

    const first = runForSender("a", async () => {
      order.push("first start");
      await gate.promise;
      order.push("first end");
    });
    const second = runForSender("a", async () => {
      order.push("second start");
    });

    await Promise.resolve();
    expect(order).toEqual(["first start"]);
    gate.resolve();
    await Promise.all([first, second]);
    expect(order).toEqual(["first start", "first end", "second start"]);
  });

  it("does not make different senders wait for each other", async () => {
    const gate = deferred();
    const order: string[] = [];

    const slow = runForSender("a", async () => {
      await gate.promise;
      order.push("a");
    });
    await runForSender("b", async () => {
      order.push("b");
    });

    expect(order).toEqual(["b"]);
    gate.resolve();
    await slow;
  });

  it("a failing task rejects its own caller but does not block the next one", async () => {
    const failing = runForSender("a", async () => {
      throw new Error("boom");
    });
    const next = runForSender("a", async () => "ran");

    await expect(failing).rejects.toThrow("boom");
    await expect(next).resolves.toBe("ran");
  });

  it("returns what the task returns", async () => {
    await expect(runForSender("solo", async () => 42)).resolves.toBe(42);
  });
});
