/**
 * The passport bot's sandbox. It runs:
 * - the server's own app and photo worker, on a throwaway CRM;
 * - a stand-in for GreenAPI, read-only like the server;
 * - a test WhatsApp chat on http://localhost:3300, and the dashboard on http://localhost:5180.
 *
 *   npm run sandbox
 *
 * Never on the live server: it lives outside src/, so the build leaves it out.
 * Spec: docs/superpowers/specs/2026-11-08-passport-sandbox-design.md
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import dotenv from "dotenv";
import { DASHBOARD_PORT, DATA_DIR, GREENAPI_INSTANCE_ID, PORT, SANDBOX_DIR } from "./config.js";

function fail(message: string): never {
  console.error(`Sandbox: ${message}`);
  process.exit(1);
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, "127.0.0.1");
  });
}

async function main(): Promise<void> {
  // The only .env the server will read is the sandbox's own.
  process.chdir(SANDBOX_DIR);
  dotenv.config({ path: join(SANDBOX_DIR, ".env"), quiet: true });
  if (process.env.NODE_ENV === "production") fail("NODE_ENV is production. The sandbox never runs on the live server.");
  if (process.env.DATABASE_URL) fail("DATABASE_URL is set. The sandbox only ever uses its own throwaway CRM.");
  for (const port of [PORT, DASHBOARD_PORT]) {
    if (!(await portFree(port))) fail(`port ${port} is busy. Stop what uses it, then run this again.`);
  }

  mkdirSync(DATA_DIR, { recursive: true });
  const keyFile = join(DATA_DIR, "passport-files.key");
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("base64"), { mode: 0o600 });

  Object.assign(process.env, {
    NODE_ENV: "development",
    PORT: String(PORT),
    BACKEND_URL: `http://localhost:${PORT}`,
    ALLOWED_ORIGINS: `http://localhost:${DASHBOARD_PORT},http://localhost:${PORT}`,
    DATABASE_URL: "",
    DB_FILE_PATH: join(DATA_DIR, "crm.sqlite"),
    PASSPORTS_ENABLED: "true",
    PASSPORTS_WHATSAPP: "live",
    PASSPORT_FILES_DIR: join(DATA_DIR, "passports"),
    PASSPORT_FILES_KEY: readFileSync(keyFile, "utf8").trim(),
    GREENAPI_API_URL: `http://127.0.0.1:${PORT}/greenapi`,
    GREENAPI_INSTANCE_ID,
    GREENAPI_API_TOKEN: randomBytes(16).toString("hex"),
    // No Zernio here: whatever the sandbox's .env holds, the server gets no key to send with.
    ZERNIO_API_KEY: "",
    ZERNIO_WEBHOOK_SECRET: "",
    ZERNIO_WHATSAPP_ACCOUNT_ID: "",
    DASHBOARD_URL: `http://localhost:${DASHBOARD_PORT}`,
    AUTH_SECRET: randomBytes(32).toString("hex"),
    // Sign-in's settings must be there for the dashboard's routes; the sandbox's own sign-in never calls them.
    GOOGLE_CLIENT_ID: "sandbox",
    GOOGLE_CLIENT_SECRET: "sandbox",
    SMTP_HOST: "localhost",
    SMTP_USER: "sandbox",
    SMTP_PASSWORD: "sandbox",
    MAIL_FROM: "sandbox@localhost",
    GREETINGS_ENABLED: "false",
    GREETINGS_CHANNEL: "dry-run",
    LEAD_SHEET_ENABLED: "false",
    MONDAY_COPY_ENABLED: "false",
    RONIT_WA_ALLOWED_NUMBERS: "",
  });

  const { runSandbox } = await import("./run.js");
  await runSandbox();

  const dashboard = spawn("npx", ["vite", "--port", String(DASHBOARD_PORT), "--strictPort"], {
    cwd: join(SANDBOX_DIR, "..", "..", "dashboard"),
    env: { ...process.env, VITE_API_URL: "", VITE_API_PROXY: `http://127.0.0.1:${PORT}` },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  dashboard.on("exit", (code) => {
    if (code) console.error(`Sandbox: the dashboard stopped (exit ${code}).`);
  });
  const stop = () => {
    dashboard.kill();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  console.log(
    [
      "",
      "Passport bot sandbox",
      `  Test WhatsApp chat  http://localhost:${PORT}`,
      `  Dashboard           http://localhost:${DASHBOARD_PORT} (the chat's links open it signed in)`,
      `  AI key              ${process.env.OPENROUTER_API_KEY ? "found" : "missing: put OPENROUTER_API_KEY in Server/sandbox/.env and start again"}`,
      "",
    ].join("\n"),
  );
}

void main();
