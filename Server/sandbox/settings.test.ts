import { describe, expect, it } from "vitest";
import { SANDBOX_NUMBERS, SANDBOX_STAFF_PHONE } from "./people.js";
import { realServiceSettings, sandboxSettings, unsafeSettings, type Settings } from "./settings.js";

const safe = () => sandboxSettings("a".repeat(44));

describe("the sandbox's settings", () => {
  it("keep every sender on this computer", () => {
    expect(unsafeSettings(safe())).toEqual([]);
  });

  it("turn sending on, toward the stand-in Zernio only", () => {
    expect(safe()).toMatchObject({
      GREETINGS_ENABLED: "true",
      GREETINGS_CHANNEL: "zernio",
      ZERNIO_API_URL: "http://127.0.0.1:3300/zernio/api/v1",
      MEDIA_PUBLIC_URL: "http://127.0.0.1:3300/api/media",
      WA_FOLLOWUP_ENABLED: "false",
      IG_OUTBOUND_DRYRUN: "true",
      DATABASE_URL: "",
    });
  });

  it("make a fresh Zernio key, account and webhook secret on every start", () => {
    const [first, second] = [safe(), safe()];
    for (const name of ["ZERNIO_API_KEY", "ZERNIO_WHATSAPP_ACCOUNT_ID", "ZERNIO_WEBHOOK_SECRET"]) {
      expect(first[name]).toMatch(/\S{8,}/);
      expect(first[name]).not.toBe(second[name]);
    }
  });

  it("open only the made-up numbers, the sandbox user's among them", () => {
    const opened = safe().RONIT_WA_ALLOWED_NUMBERS.split(",");
    expect(opened).toEqual([...SANDBOX_NUMBERS]);
    expect(opened).toContain(SANDBOX_STAFF_PHONE);
    for (const number of opened) expect(number).toMatch(/^9725000\d{5}$/);
  });
});

describe("realServiceSettings", () => {
  it("names the real services' settings that are set, and only those", () => {
    expect(
      realServiceSettings({ RONIT_WA_SEND_URL: "https://gateway.example/send", MONDAY_API_TOKEN: "x".repeat(30), DATABASE_URL: "", IG_ACCESS_TOKEN: "  " }),
    ).toEqual(["RONIT_WA_SEND_URL", "MONDAY_API_TOKEN"]);
  });
});

describe("unsafeSettings", () => {
  it.each<[string, Settings, string]>([
    ["the live database", { DATABASE_URL: "postgres://crm.example/db" }, "DATABASE_URL is set"],
    ["the old WhatsApp gateway", { RONIT_WA_SEND_URL: "https://gateway.example/send" }, "RONIT_WA_SEND_URL is set"],
    ["the gateway's chat history", { RONIT_WA_HISTORY_TOKEN: "token" }, "RONIT_WA_HISTORY_TOKEN is set"],
    ["Monday", { MONDAY_API_TOKEN: "x".repeat(30) }, "MONDAY_API_TOKEN is set"],
    ["Instagram", { IG_ACCESS_TOKEN: "token" }, "IG_ACCESS_TOKEN is set"],
    ["the live server", { NODE_ENV: "production" }, "NODE_ENV is production"],
    ["the real Zernio", { ZERNIO_API_URL: "https://zernio.com/api/v1" }, "ZERNIO_API_URL is https://zernio.com/api/v1, not the stand-in"],
    [
      "an address that only looks local",
      { ZERNIO_API_URL: "http://127.0.0.1:3300.example.com/zernio/api/v1" },
      "ZERNIO_API_URL is http://127.0.0.1:3300.example.com/zernio/api/v1, not the stand-in",
    ],
    ["the real GreenAPI", { GREENAPI_API_URL: "https://api.green-api.com" }, "GREENAPI_API_URL is https://api.green-api.com, not the stand-in"],
    ["files served from elsewhere", { MEDIA_PUBLIC_URL: "https://srv.example.com/api/media" }, "MEDIA_PUBLIC_URL is https://srv.example.com/api/media, not this sandbox"],
    ["the gateway for greetings", { GREETINGS_CHANNEL: "gateway" }, "GREETINGS_CHANNEL is gateway"],
    ["the Uman follow-up", { WA_FOLLOWUP_ENABLED: "true" }, "WA_FOLLOWUP_ENABLED is on"],
    ["Instagram comment replies", { IG_COMMENT_HANDLER_ENABLED: "true" }, "IG_COMMENT_HANDLER_ENABLED is on"],
    ["the Monday copy", { MONDAY_COPY_ENABLED: "true" }, "MONDAY_COPY_ENABLED is on"],
    ["the lead sheet", { LEAD_SHEET_ENABLED: "true" }, "LEAD_SHEET_ENABLED is on"],
    ["Instagram messages", { IG_OUTBOUND_DRYRUN: "false" }, "IG_OUTBOUND_DRYRUN is off"],
    ["the server's Instagram token file", { META_TOKEN_FILE_PATH: "/data/meta-token.json" }, "META_TOKEN_FILE_PATH is outside the sandbox's folder"],
    ["a real mail server", { SMTP_HOST: "smtp.example.com" }, "SMTP_HOST is smtp.example.com"],
    ["every number", { RONIT_WA_ALLOWED_NUMBERS: "all" }, "RONIT_WA_ALLOWED_NUMBERS opens numbers that aren't the sandbox's: all"],
    [
      "a number that isn't a sample person's",
      { RONIT_WA_ALLOWED_NUMBERS: "972500000101,972500000999" },
      "RONIT_WA_ALLOWED_NUMBERS opens numbers that aren't the sandbox's: 972500000999",
    ],
  ])("refuses %s", (_case, change, problem) => {
    expect(unsafeSettings({ ...safe(), ...change })).toEqual([problem]);
  });
});
