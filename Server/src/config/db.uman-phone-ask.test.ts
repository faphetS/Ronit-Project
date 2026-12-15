import { describe, it, expect, vi, beforeEach } from "vitest";

// The better-sqlite3 native binding is not built for the local runner (same reason the other
// tests mock db.js wholesale), so this drives the real db.ts against a recording stand-in. It
// cannot prove the SQL behaves, but it does pin what matters here: the DM phone ask and the
// אומן comment DM share ONE processed_webhooks source, with a 7-day window.
const { calls, nextChanges } = vi.hoisted(() => ({
  calls: [] as Array<{ sql: string; method: "run" | "get" | "all"; args: unknown[] }>,
  nextChanges: { value: 1 },
}));

vi.mock("better-sqlite3", () => ({
  default: class FakeDatabase {
    exec(): void {}
    prepare(sql: string) {
      return {
        run: (...args: unknown[]) => {
          calls.push({ sql, method: "run", args });
          return { changes: nextChanges.value };
        },
        get: (...args: unknown[]) => {
          calls.push({ sql, method: "get", args });
          return undefined;
        },
        all: (...args: unknown[]) => {
          calls.push({ sql, method: "all", args });
          return [];
        },
      };
    }
  },
}));

vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  mkdirSync: vi.fn(),
}));

vi.mock("./env.js", () => ({ env: { DB_FILE_PATH: "/fake/crm.sqlite" } }));
vi.mock("./logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  claimUmanPhoneAsk,
  releaseUmanPhoneAsk,
  markUmanCommentDm,
  wasUmanCommentDmSentRecently,
} from "./db.js";

const COMMENT_DM_SOURCE = "ig_uman_comment_dm";

function statements(method: "run" | "get") {
  return calls.filter((c) => c.method === method && c.sql.includes("processed_webhooks"));
}

beforeEach(() => {
  calls.length = 0;
  nextChanges.value = 1;
});

describe("claimUmanPhoneAsk / releaseUmanPhoneAsk", () => {
  it("claims on the SAME source the אומן comment DM marks, so a comment blocks a DM ask and the reverse", () => {
    claimUmanPhoneAsk("sender-1");
    markUmanCommentDm("sender-1");
    wasUmanCommentDmSentRecently("sender-1");

    const [claim, mark] = statements("run");
    const [check] = statements("get");
    expect(claim?.args).toEqual([COMMENT_DM_SOURCE, "sender-1"]);
    expect(mark?.args).toEqual([COMMENT_DM_SOURCE, "sender-1"]);
    expect(check?.args).toEqual([COMMENT_DM_SOURCE, "sender-1"]);
  });

  it("is an atomic insert-or-take-over that only takes a mark older than 7 days", () => {
    claimUmanPhoneAsk("sender-1");

    const sql = statements("run")[0]?.sql ?? "";
    expect(sql).toContain("INSERT INTO processed_webhooks");
    expect(sql).toContain("ON CONFLICT(source, external_id) DO UPDATE");
    expect(sql).toContain("WHERE processed_at < datetime('now','-7 days')");
  });

  it("true when the statement changed a row (slot won), false when it did not (a fresh mark exists)", () => {
    nextChanges.value = 1;
    expect(claimUmanPhoneAsk("sender-1")).toBe(true);
    nextChanges.value = 0;
    expect(claimUmanPhoneAsk("sender-1")).toBe(false);
  });

  it("release deletes that sender's mark on the same source and nothing else", () => {
    releaseUmanPhoneAsk("sender-1");

    const [release] = statements("run");
    expect(release?.sql).toContain("DELETE FROM processed_webhooks WHERE source = ? AND external_id = ?");
    expect(release?.args).toEqual([COMMENT_DM_SOURCE, "sender-1"]);
  });
});
