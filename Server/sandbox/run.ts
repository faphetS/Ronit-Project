/** The sandbox itself. start.ts loads it once every setting is in place, since src/ reads them as it loads. */
import { join } from "node:path";
import express from "express";
import { app as serverApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { useCrmDatabase } from "../src/db/startup.js";
import { startPassportCrons } from "../src/domains/passports/passports.cron.js";
import { DASHBOARD_PORT, DATA_DIR, GREENAPI_INSTANCE_ID, MEDIA_PUBLIC_URL, MESSAGE_MEDIA_DIR, PORT, SANDBOX_DIR, ZERNIO_WEBHOOK_URL } from "./config.js";
import { openSandboxCrm, resetCrmAndZernio, sandboxEnter } from "./crm.js";
import { createSandboxChat, type SandboxChat } from "./chat-api.js";
import { createStandInGreenApi } from "./greenapi.js";
import { startSandboxSending } from "./sending.js";
import { unsafeSettings, type Settings } from "./settings.js";
import { createStandInZernio } from "./zernio.js";
import { createZernioPage } from "./zernio-page.js";

/** The settings as the server read them. env.ts loads a .env file of its own, so they're checked again here. */
function parsedSettings(): Settings {
  return {
    NODE_ENV: env.NODE_ENV,
    DATABASE_URL: env.DATABASE_URL,
    RONIT_WA_SEND_URL: env.RONIT_WA_SEND_URL,
    RONIT_WA_SEND_TOKEN: env.RONIT_WA_SEND_TOKEN,
    RONIT_WA_HISTORY_URL: env.RONIT_WA_HISTORY_URL,
    RONIT_WA_HISTORY_TOKEN: env.RONIT_WA_HISTORY_TOKEN,
    MONDAY_API_TOKEN: env.MONDAY_API_TOKEN,
    IG_ACCESS_TOKEN: env.IG_ACCESS_TOKEN,
    ZERNIO_API_URL: env.ZERNIO_API_URL,
    GREENAPI_API_URL: env.GREENAPI_API_URL,
    MEDIA_PUBLIC_URL: env.MEDIA_PUBLIC_URL,
    GREETINGS_CHANNEL: env.GREETINGS_CHANNEL,
    WA_FOLLOWUP_ENABLED: String(env.WA_FOLLOWUP_ENABLED),
    IG_OUTBOUND_DRYRUN: String(env.IG_OUTBOUND_DRYRUN),
    IG_COMMENT_HANDLER_ENABLED: String(env.IG_COMMENT_HANDLER_ENABLED),
    MONDAY_COPY_ENABLED: String(env.MONDAY_COPY_ENABLED),
    LEAD_SHEET_ENABLED: String(env.LEAD_SHEET_ENABLED),
    META_TOKEN_FILE_PATH: env.META_TOKEN_FILE_PATH,
    SMTP_HOST: env.SMTP_HOST,
    RONIT_WA_ALLOWED_NUMBERS: env.RONIT_WA_ALLOWED_NUMBERS,
  };
}

export async function runSandbox(): Promise<void> {
  // Before anything starts: nothing below may reach a real service.
  const unsafe = unsafeSettings(parsedSettings());
  if (unsafe.length > 0) throw new Error(`the server read a setting that could reach a real service: ${unsafe.join("; ")}`);

  const crm = await openSandboxCrm(join(DATA_DIR, "crm"));
  useCrmDatabase(crm);
  const filesDir = join(DATA_DIR, "passports");
  let chat: SandboxChat | null = null;
  const greenapi = createStandInGreenApi({
    instanceId: GREENAPI_INSTANCE_ID,
    apiToken: process.env.GREENAPI_API_TOKEN ?? "",
    publicUrl: `http://127.0.0.1:${PORT}/greenapi`,
    media: async (id) => (chat ? chat.mediaFile(id) : null),
  });
  const zernio = createStandInZernio({
    apiKey: env.ZERNIO_API_KEY ?? "",
    accountId: env.ZERNIO_WHATSAPP_ACCOUNT_ID ?? "",
    webhookSecret: env.ZERNIO_WEBHOOK_SECRET ?? "",
    webhookUrl: ZERNIO_WEBHOOK_URL,
    mediaUrl: MEDIA_PUBLIC_URL,
    dataDir: join(DATA_DIR, "zernio"),
  });
  // In place of the server's greetings crons: the same work every few seconds, through the stand-in Zernio only.
  // Its first run comes after the server below is listening.
  const sending = startSandboxSending(crm);
  chat = createSandboxChat({
    dataDir: join(DATA_DIR, "chat"),
    greenapi,
    dashboardUrl: `http://localhost:${DASHBOARD_PORT}`,
    aiKey: Boolean(process.env.OPENROUTER_API_KEY),
    db: crm,
    // Between two runs of the WhatsApp templates job, so none works on a half-reset CRM and stand-in. The next
    // run makes the ready templates and their samples again.
    resetCrm: () => sending.betweenTemplateChecks(() => resetCrmAndZernio(crm, { fileDirs: [filesDir, MESSAGE_MEDIA_DIR], zernio })),
  });

  const sandbox = express();
  // Only this computer's own name is accepted as the Host, so a page on another site can't reach the sandbox by DNS rebinding.
  sandbox.use((req, res, next) => {
    if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) next();
    else res.status(403).end();
  });
  // Before the server's app, whose 404 handler ends every other request.
  sandbox.use("/greenapi", greenapi.api);
  sandbox.use("/zernio", zernio.api);
  sandbox.use("/sandbox/zernio", createZernioPage({ zernio, sending, db: crm, dashboardUrl: `http://localhost:${DASHBOARD_PORT}` }));
  sandbox.use("/sandbox", chat.chat);
  sandbox.get("/api/sandbox/enter", sandboxEnter(crm));
  sandbox.use(express.static(join(SANDBOX_DIR, "chat")));
  sandbox.use(serverApp);
  await new Promise<void>((resolve, reject) => {
    const server = sandbox.listen(PORT, "127.0.0.1", () => resolve());
    server.once("error", reject);
  });
  startPassportCrons(crm);
}
