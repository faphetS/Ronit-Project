import { beforeEach, describe, expect, it, vi } from "vitest";

// This file is about the CRM writes beside Monday: the real ones, not test-setup.ts's stand-ins.
vi.unmock("./lead-intake.beside.js");

vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { logger } from "../../config/logger.js";
import { besideMonday, crmWritesSettled } from "./lead-intake.beside.js";

beforeEach(() => {
  vi.mocked(logger.error).mockClear();
});

describe("a CRM write beside the Monday write", () => {
  it("starts only after the caller's own code has run on to its first wait", async () => {
    const order: string[] = [];
    besideMonday("test", null, async () => {
      order.push("crm");
    });
    order.push("monday");
    await crmWritesSettled();
    expect(order).toEqual(["monday", "crm"]);
  });

  it("never throws into the caller: a failure is logged", async () => {
    expect(() =>
      besideMonday("test", null, () => {
        throw new Error("CRM bug");
      }),
    ).not.toThrow();
    besideMonday("test", null, async () => {
      throw new Error("CRM down");
    });
    await crmWritesSettled();
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ what: "test" }), "CRM write beside Monday failed");
  });

  it("runs the writes of one key one after another, in order, and others alongside", async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    besideMonday("test", "ig:1", async () => {
      await gate;
      order.push("first");
    });
    besideMonday("test", "ig:1", async () => {
      order.push("second");
    });
    besideMonday("test", "ig:2", async () => {
      order.push("other");
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(order).toEqual(["other"]);
    release();
    await crmWritesSettled();
    expect(order).toEqual(["other", "first", "second"]);
  });

  it("waits for writes that start more writes", async () => {
    const done: string[] = [];
    besideMonday("test", null, async () => {
      besideMonday("test", null, async () => {
        done.push("inner");
      });
      done.push("outer");
    });
    await crmWritesSettled();
    expect(done).toEqual(["outer", "inner"]);
  });
});
