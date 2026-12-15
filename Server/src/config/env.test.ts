import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Keep a developer's Server/.env out of the picture: these tests are about the
// schema defaults, not about whatever happens to be on disk.
vi.mock("dotenv", () => ({ default: { config: vi.fn() } }));

const KEYS = [
  "IG_COMMENT_TRIP_ENABLED",
  "IG_TRIP_REPLIES_ENABLED",
  "IG_UMAN_PHONE_ASK_ENABLED",
  "IG_COMMENT_BLOCKED_REPLY_ENABLED",
  "IG_MSG_COMMENT_REPLY_SENT",
  "IG_MSG_COMMENT_UMAN",
  "IG_MSG_COMMENT_REPLY_BLOCKED",
  "LEAD_SHEET_CSV_URL",
  "MONDAY_GROUP_NO_PHONE_ID",
] as const;

const saved: Partial<Record<(typeof KEYS)[number], string | undefined>> = {};

async function loadEnv(overrides: Partial<Record<(typeof KEYS)[number], string>> = {}) {
  vi.resetModules();
  for (const [key, value] of Object.entries(overrides)) process.env[key] = value;
  return (await import("./env.js")).env;
}

beforeEach(() => {
  for (const key of KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  vi.resetModules();
});

describe("env — IG comment trip flow", () => {
  it("IG_COMMENT_TRIP_ENABLED defaults to true, and 'false' switches it off", async () => {
    expect((await loadEnv()).IG_COMMENT_TRIP_ENABLED).toBe(true);
    expect((await loadEnv({ IG_COMMENT_TRIP_ENABLED: "false" })).IG_COMMENT_TRIP_ENABLED).toBe(false);
  });

  it("IG_TRIP_REPLIES_ENABLED defaults to true, and 'false' pauses every trip DM", async () => {
    expect((await loadEnv()).IG_TRIP_REPLIES_ENABLED).toBe(true);
    expect((await loadEnv({ IG_TRIP_REPLIES_ENABLED: "false" })).IG_TRIP_REPLIES_ENABLED).toBe(false);
  });

  it("IG_UMAN_PHONE_ASK_ENABLED defaults to true, and 'false' makes paused uman DMs silent again", async () => {
    expect((await loadEnv()).IG_UMAN_PHONE_ASK_ENABLED).toBe(true);
    expect((await loadEnv({ IG_UMAN_PHONE_ASK_ENABLED: "false" })).IG_UMAN_PHONE_ASK_ENABLED).toBe(false);
  });

  it("IG_COMMENT_BLOCKED_REPLY_ENABLED defaults to true, and 'false' switches it off", async () => {
    expect((await loadEnv()).IG_COMMENT_BLOCKED_REPLY_ENABLED).toBe(true);
    expect((await loadEnv({ IG_COMMENT_BLOCKED_REPLY_ENABLED: "false" })).IG_COMMENT_BLOCKED_REPLY_ENABLED).toBe(
      false,
    );
  });

  // Expected values are written as code points on purpose: a retyped Hebrew literal
  // here could drift together with the one in env.ts, an escape sequence cannot.
  it("IG_MSG_COMMENT_REPLY_SENT default is byte-exact (ends with U+2764 U+FE0F)", async () => {
    const value = (await loadEnv()).IG_MSG_COMMENT_REPLY_SENT;
    expect(value).toBe(
      "נשלחה אלייך הודעה פרטית❤️",
    );
    expect(Buffer.byteLength(value, "utf8")).toBe(49);
  });

  it("IG_MSG_COMMENT_UMAN default is the client's exact two lines (194 bytes, ends with U+1FAF6, no link)", async () => {
    const value = (await loadEnv()).IG_MSG_COMMENT_UMAN;
    expect(value).toBe(
      "\u05EA\u05D5\u05D3\u05D4 \u05E9\u05E4\u05E0\u05D9\u05EA \u05DC\u05DE\u05E9\u05E8\u05D3\u05D9 \u05D0\u05D5\u05E8 \u05D4\u05E6\u05D3\u05D9\u05E7 \u05E9\u05DC \u05D4\u05E8\u05D1\u05E0\u05D9\u05EA \u05E8\u05D5\u05E0\u05D9\u05EA \u05D1\u05E8\u05E9\n\u05D9\u05E9 \u05DC\u05D4\u05E9\u05D0\u05D9\u05E8 \u05D0\u05EA \u05DE\u05E1\u05E4\u05E8 \u05D4\u05D8\u05DC\u05E4\u05D5\u05DF \u05D5\u05E0\u05D7\u05D6\u05D5\u05E8 \u05D0\u05DC\u05D9\u05D9\u05DA \u05E2\u05DD \u05DB\u05DC \u05D4\u05E4\u05E8\u05D8\u05D9\u05DD \u05D1\u05D4\u05E7\u05D3\u05DD \u{1FAF6}",
    );
    expect(Buffer.byteLength(value, "utf8")).toBe(194);
    expect(value).not.toContain("{form_link}");
  });

  it("IG_MSG_COMMENT_REPLY_BLOCKED default is byte-exact (carries the 0502696862 contact number)", async () => {
    const value = (await loadEnv()).IG_MSG_COMMENT_REPLY_BLOCKED;
    expect(value).toBe(
      "לא ניתן לשלוח לך הודעות תוכלי ליצור איתנו קשר 0502696862",
    );
    expect(Buffer.byteLength(value, "utf8")).toBe(93);
  });

  it("both reply templates can be overridden per variable", async () => {
    const env = await loadEnv({
      IG_MSG_COMMENT_REPLY_SENT: "sent override",
      IG_MSG_COMMENT_REPLY_BLOCKED: "blocked override",
    });
    expect(env.IG_MSG_COMMENT_REPLY_SENT).toBe("sent override");
    expect(env.IG_MSG_COMMENT_REPLY_BLOCKED).toBe("blocked override");
  });
});

describe("env — lead-form sheets", () => {
  it("LEAD_SHEET_CSV_URL holds any number of links, separated by commas", async () => {
    expect((await loadEnv()).LEAD_SHEET_CSV_URL).toEqual([]);
    expect((await loadEnv({ LEAD_SHEET_CSV_URL: "https://a.example/s/export?format=csv" })).LEAD_SHEET_CSV_URL).toEqual([
      "https://a.example/s/export?format=csv",
    ]);
    expect(
      (await loadEnv({ LEAD_SHEET_CSV_URL: "https://a.example/s/export?format=csv, https://b.example/t/export?format=csv&gid=2" }))
        .LEAD_SHEET_CSV_URL,
    ).toEqual(["https://a.example/s/export?format=csv", "https://b.example/t/export?format=csv&gid=2"]);
  });
});

describe("env — the retired no-phone group", () => {
  it("a MONDAY_GROUP_NO_PHONE_ID line left in a server's .env is ignored, not an error", async () => {
    const env = await loadEnv({ MONDAY_GROUP_NO_PHONE_ID: "new_group29179" });

    expect(env).not.toHaveProperty("MONDAY_GROUP_NO_PHONE_ID");
    expect(env.MONDAY_GROUP_NEW_LEADS_ID).toBe("new_group29179");
  });
});

