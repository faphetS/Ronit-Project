/**
 * The settings the sandbox runs the server with, and the checks that keep every sender on this
 * computer. start.ts refuses to start while a real service's setting is set, then checks the settings
 * it hands the server; run.ts checks them once more as the server read them. Only then is sending on,
 * and only toward the stand-ins. Imports nothing from src/: start.ts reads it before the server's
 * settings are set.
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { DASHBOARD_PORT, DATA_DIR, GREENAPI_INSTANCE_ID, MEDIA_PUBLIC_URL, MESSAGE_MEDIA_DIR, ORIGIN, PORT, ZERNIO_API_URL } from "./config.js";
import { SANDBOX_NUMBERS } from "./people.js";

export type Settings = Record<string, string | undefined>;

/**
 * Settings that reach a real service and have no harmless value the server would take: the live
 * database, the old WhatsApp gateway on the office's phone (its sends and its chat history), Monday's
 * API and Instagram's. While any of them is set, in Server/sandbox/.env or the shell, the sandbox
 * doesn't start.
 */
export const REAL_SERVICE_SETTINGS = [
  "DATABASE_URL",
  "RONIT_WA_SEND_URL",
  "RONIT_WA_SEND_TOKEN",
  "RONIT_WA_HISTORY_URL",
  "RONIT_WA_HISTORY_TOKEN",
  "MONDAY_API_TOKEN",
  "IG_ACCESS_TOKEN",
] as const;

/** The real services' settings that are set. */
export function realServiceSettings(settings: Settings): string[] {
  return REAL_SERVICE_SETTINGS.filter((name) => Boolean(settings[name]?.trim()));
}

/** Every setting the server gets in the sandbox. Its secrets are made on every start, never read from a .env file. */
export function sandboxSettings(passportFilesKey: string): Record<string, string> {
  return {
    NODE_ENV: "development",
    PORT: String(PORT),
    BACKEND_URL: `http://localhost:${PORT}`,
    ALLOWED_ORIGINS: `http://localhost:${DASHBOARD_PORT},http://localhost:${PORT}`,
    // The sandbox's own CRM, never the live one.
    DATABASE_URL: "",
    DB_FILE_PATH: join(DATA_DIR, "crm.sqlite"),
    PASSPORTS_ENABLED: "true",
    PASSPORTS_WHATSAPP: "live",
    PASSPORT_FILES_DIR: join(DATA_DIR, "passports"),
    PASSPORT_FILES_KEY: passportFilesKey,
    // GreenAPI and Zernio are the stand-ins on this computer, with keys, an account and a webhook secret made for this run only.
    GREENAPI_API_URL: `${ORIGIN}/greenapi`,
    GREENAPI_INSTANCE_ID,
    GREENAPI_API_TOKEN: randomBytes(16).toString("hex"),
    ZERNIO_API_URL,
    ZERNIO_API_KEY: `sandbox_${randomBytes(16).toString("hex")}`,
    ZERNIO_WHATSAPP_ACCOUNT_ID: `sandbox_${randomBytes(6).toString("hex")}`,
    ZERNIO_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
    // Custom messages' files stay in the sandbox's folder; the stand-in fetches them from the server's own route.
    MESSAGE_MEDIA_DIR,
    MEDIA_PUBLIC_URL,
    DASHBOARD_URL: `http://localhost:${DASHBOARD_PORT}`,
    AUTH_SECRET: randomBytes(32).toString("hex"),
    // Sign-in's settings must be there for the dashboard's routes; the sandbox's own sign-in never calls them.
    GOOGLE_CLIENT_ID: "sandbox",
    GOOGLE_CLIENT_SECRET: "sandbox",
    SMTP_HOST: "localhost",
    SMTP_USER: "sandbox",
    SMTP_PASSWORD: "sandbox",
    MAIL_FROM: "sandbox@localhost",
    // Sending is on: through the stand-in Zernio only, to the sample people's made-up numbers only.
    GREETINGS_ENABLED: "true",
    GREETINGS_CHANNEL: "zernio",
    GREETINGS_PACING_MS: "1000",
    RONIT_WA_ALLOWED_NUMBERS: SANDBOX_NUMBERS.join(","),
    // Every other sender stays off.
    WA_FOLLOWUP_ENABLED: "false",
    IG_OUTBOUND_DRYRUN: "true",
    IG_COMMENT_HANDLER_ENABLED: "false",
    META_TOKEN_FILE_PATH: join(DATA_DIR, "no-meta-token.json"),
    LEAD_SHEET_ENABLED: "false",
    MONDAY_COPY_ENABLED: "false",
  };
}

const under = (value: string | undefined, prefix: string): boolean => typeof value === "string" && value.startsWith(prefix);

/**
 * What in these settings could reach a real service or a real person, one line each; empty when
 * nothing can. Switches are read as the server reads them: "true" is on, anything else off.
 */
export function unsafeSettings(settings: Settings): string[] {
  const problems = realServiceSettings(settings).map((name) => `${name} is set`);
  if (settings.NODE_ENV === "production") problems.push("NODE_ENV is production");
  // Unset, the server's Zernio is the real one.
  if (!under(settings.ZERNIO_API_URL, `${ORIGIN}/zernio/`)) problems.push(`ZERNIO_API_URL is ${settings.ZERNIO_API_URL ?? "unset"}, not the stand-in`);
  if (settings.GREENAPI_API_URL && !under(settings.GREENAPI_API_URL, `${ORIGIN}/greenapi`)) {
    problems.push(`GREENAPI_API_URL is ${settings.GREENAPI_API_URL}, not the stand-in`);
  }
  if (settings.MEDIA_PUBLIC_URL && !under(settings.MEDIA_PUBLIC_URL, `${ORIGIN}/`)) {
    problems.push(`MEDIA_PUBLIC_URL is ${settings.MEDIA_PUBLIC_URL}, not this sandbox`);
  }
  if (settings.GREETINGS_CHANNEL === "gateway") problems.push("GREETINGS_CHANNEL is gateway");
  for (const name of ["WA_FOLLOWUP_ENABLED", "IG_COMMENT_HANDLER_ENABLED", "MONDAY_COPY_ENABLED", "LEAD_SHEET_ENABLED"]) {
    if (settings[name] === "true") problems.push(`${name} is on`);
  }
  if (settings.IG_OUTBOUND_DRYRUN !== "true") problems.push("IG_OUTBOUND_DRYRUN is off");
  if (!under(settings.META_TOKEN_FILE_PATH, DATA_DIR)) problems.push("META_TOKEN_FILE_PATH is outside the sandbox's folder");
  if (settings.SMTP_HOST && settings.SMTP_HOST !== "localhost") problems.push(`SMTP_HOST is ${settings.SMTP_HOST}`);
  const strangers = (settings.RONIT_WA_ALLOWED_NUMBERS ?? "")
    .split(",")
    .map((number) => number.trim())
    .filter((number) => number && !SANDBOX_NUMBERS.includes(number));
  if (strangers.length > 0) problems.push(`RONIT_WA_ALLOWED_NUMBERS opens numbers that aren't the sandbox's: ${strangers.join(", ")}`);
  return problems;
}
