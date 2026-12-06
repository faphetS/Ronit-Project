/** The sandbox itself. start.ts loads it once every setting is in place, since src/ reads them as it loads. */
import { rmSync } from "node:fs";
import { join } from "node:path";
import express from "express";
import { app as serverApp } from "../src/app.js";
import { useCrmDatabase } from "../src/db/startup.js";
import { startPassportCrons } from "../src/domains/passports/passports.cron.js";
import { ACCOUNT_ID, DASHBOARD_PORT, DATA_DIR, PORT, SANDBOX_DIR } from "./config.js";
import { openSandboxCrm, resetSandboxCrm, sandboxEnter } from "./crm.js";
import { createStandInZernio } from "./zernio.js";

export async function runSandbox(): Promise<void> {
  const crm = await openSandboxCrm(join(DATA_DIR, "crm"));
  useCrmDatabase(crm);
  const filesDir = join(DATA_DIR, "passports");
  const zernio = createStandInZernio({
    dataDir: join(DATA_DIR, "zernio"),
    accountId: ACCOUNT_ID,
    apiKey: process.env.ZERNIO_API_KEY ?? "",
    webhookSecret: process.env.ZERNIO_WEBHOOK_SECRET ?? "",
    webhookUrl: `http://127.0.0.1:${PORT}/api/zernio/webhook`,
    dashboardUrl: `http://localhost:${DASHBOARD_PORT}`,
    aiKey: Boolean(process.env.OPENROUTER_API_KEY),
    db: crm,
    resetCrm: async () => {
      await resetSandboxCrm(crm);
      rmSync(filesDir, { recursive: true, force: true });
    },
  });

  const sandbox = express();
  // Only this computer's own name is accepted as the Host, so a page on another site can't reach the sandbox by DNS rebinding.
  sandbox.use((req, res, next) => {
    if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) next();
    else res.status(403).end();
  });
  // Before the server's app, whose 404 handler ends every other request.
  sandbox.use("/zernio/api", zernio.api);
  sandbox.use("/sandbox", zernio.chat);
  sandbox.get("/api/sandbox/enter", sandboxEnter(crm));
  sandbox.use(express.static(join(SANDBOX_DIR, "chat")));
  sandbox.use(serverApp);
  await new Promise<void>((resolve, reject) => {
    const server = sandbox.listen(PORT, "127.0.0.1", () => resolve());
    server.once("error", reject);
  });
  startPassportCrons(crm);
}
