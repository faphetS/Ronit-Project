/** The sandbox itself. start.ts loads it once every setting is in place, since src/ reads them as it loads. */
import { rmSync } from "node:fs";
import { join } from "node:path";
import express from "express";
import { app as serverApp } from "../src/app.js";
import { useCrmDatabase } from "../src/db/startup.js";
import { startPassportCrons } from "../src/domains/passports/passports.cron.js";
import { DASHBOARD_PORT, DATA_DIR, GREENAPI_INSTANCE_ID, PORT, SANDBOX_DIR } from "./config.js";
import { openSandboxCrm, resetSandboxCrm, sandboxEnter } from "./crm.js";
import { createSandboxChat, type SandboxChat } from "./chat-api.js";
import { createStandInGreenApi } from "./greenapi.js";

export async function runSandbox(): Promise<void> {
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
  chat = createSandboxChat({
    dataDir: join(DATA_DIR, "chat"),
    greenapi,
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
  sandbox.use("/greenapi", greenapi.api);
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
