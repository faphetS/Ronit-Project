/**
 * The sandbox: the server's own app on a throwaway CRM, on this computer only. It runs:
 * - a stand-in for GreenAPI, read-only like the server, and a test WhatsApp chat on http://localhost:3300;
 * - a stand-in for Zernio (zernio.ts), where custom messages and greetings go out;
 * - the dashboard on http://localhost:5180.
 * settings.ts keeps every real sender off; it's checked here twice, and once more in run.ts.
 *
 *   npm run sandbox
 *
 * Never on the live server: it lives outside src/, so the build leaves it out.
 * Specs: docs/superpowers/specs/2026-11-08-passport-sandbox-design.md,
 * docs/superpowers/specs/2026-12-10-custom-messages-design.md (part 7)
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import dotenv from "dotenv";
import { DASHBOARD_PORT, DATA_DIR, PORT, SANDBOX_DIR } from "./config.js";
import { realServiceSettings, sandboxSettings, unsafeSettings } from "./settings.js";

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
  // A real service's setting can't be blanked here (the server refuses a blank one), so it mustn't be set at all.
  const real = realServiceSettings(process.env);
  if (real.length > 0) {
    fail(
      `${real.join(", ")} must not be set, in Server/sandbox/.env or this shell: the sandbox never runs with a real service's settings. Take ${real.length === 1 ? "it" : "them"} out and start again.`,
    );
  }
  for (const port of [PORT, DASHBOARD_PORT]) {
    if (!(await portFree(port))) fail(`port ${port} is busy. Stop what uses it, then run this again.`);
  }

  mkdirSync(DATA_DIR, { recursive: true });
  const keyFile = join(DATA_DIR, "passport-files.key");
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("base64"), { mode: 0o600 });

  Object.assign(process.env, sandboxSettings(readFileSync(keyFile, "utf8").trim()));
  // Checked again as handed to the server, before it loads: sending is on, but only toward this computer.
  const unsafe = unsafeSettings(process.env);
  if (unsafe.length > 0) fail(`a setting could reach a real service, so nothing starts: ${unsafe.join("; ")}.`);

  const { runSandbox } = await import("./run.js");
  try {
    await runSandbox();
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }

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
      "Sandbox",
      `  Test WhatsApp chat  http://localhost:${PORT}`,
      `  Zernio's page       http://localhost:${PORT}/zernio.html (messages "sent", receipts, replies)`,
      `  Dashboard           http://localhost:${DASHBOARD_PORT} (the pages' links open it signed in)`,
      `  AI key              ${process.env.OPENROUTER_API_KEY ? "found" : "missing: put OPENROUTER_API_KEY in Server/sandbox/.env and start again"}`,
      "  WhatsApp sends      only to the stand-ins on this computer, and only to the sample people's made-up numbers",
      "",
    ].join("\n"),
  );
}

void main();
