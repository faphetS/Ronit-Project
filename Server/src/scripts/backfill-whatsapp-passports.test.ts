import { describe, expect, it, vi } from "vitest";

vi.mock("../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { parseCliArgs } from "./backfill-whatsapp-passports.js";

const NOW = new Date("2026-12-10T08:00:00Z");

describe("parseCliArgs", () => {
  it("starts at midnight in Israel on --since, and stops 10 minutes before the run: newer photos are the live intake's", () => {
    expect(parseCliArgs(["--since", "2026-11-10"], NOW)).toEqual({
      since: new Date("2026-11-09T22:00:00Z"),
      until: new Date("2026-12-10T07:50:00Z"),
      dryRun: false,
      maxChats: undefined,
    });
  });

  it("reads a dry run, an earlier end and a number of chats", () => {
    expect(parseCliArgs(["--since", "2026-11-10", "--until", "2026-12-01T00:00:00Z", "--dry-run", "--chats", "50"], NOW)).toEqual({
      since: new Date("2026-11-09T22:00:00Z"),
      until: new Date("2026-12-01T00:00:00Z"),
      dryRun: true,
      maxChats: 50,
    });
  });

  it("never reads into the live intake's last 10 minutes, whatever --until says", () => {
    expect(parseCliArgs(["--since", "2026-11-10", "--until", "2026-12-31T00:00:00Z"], NOW).until).toEqual(new Date("2026-12-10T07:50:00Z"));
  });

  it("refuses a missing or malformed start, a start after the end, a bad number of chats and unknown options", () => {
    expect(() => parseCliArgs([], NOW)).toThrow(/--since is a day/);
    expect(() => parseCliArgs(["--since", "10/11/2026"], NOW)).toThrow(/--since is a day/);
    expect(() => parseCliArgs(["--since", "2026-11-10", "--until", "2026-11-01T00:00:00Z"], NOW)).toThrow(/--since must be before --until/);
    expect(() => parseCliArgs(["--since", "2026-11-10", "--until", "soon"], NOW)).toThrow(/--until is an ISO time/);
    expect(() => parseCliArgs(["--since", "2026-11-10", "--chats", "0"], NOW)).toThrow(/--chats is a whole number/);
    expect(() => parseCliArgs(["--since", "2026-11-10", "--send"], NOW)).toThrow();
  });
});
