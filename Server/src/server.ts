import { app } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { startWhatsAppCrons } from "./domains/whatsapp/cron.js";
import { startMetaCrons } from "./domains/meta/meta.cron.js";
import { startMondayCrons } from "./domains/monday/monday.cron.js";
import { startCallsCrons } from "./domains/calls/calls.cron.js";
import { startCrmAutomations } from "./db/startup.js";
import { startLeadSheetSync } from "./domains/lead-sheet/lead-sheet.cron.js";
import { startLeadIntakeRetryCron } from "./domains/leads-intake/lead-intake.retry.js";
import { crmWritesSettled } from "./domains/leads-intake/lead-intake.beside.js";
import { shutDownGracefully } from "./lib/graceful-shutdown.js";

// --- Graceful shutdown ---
const server = app.listen(env.PORT, () => {
  logger.info(`Server running on ${env.BACKEND_URL} [${env.NODE_ENV}]`);
  startWhatsAppCrons();
  startMetaCrons();
  startMondayCrons();
  startCallsCrons();
  startLeadSheetSync();
  // Every minute: leads and calls the CRM couldn't take go in once it's back.
  startLeadIntakeRetryCron();
  // Never throws: without a CRM database the passport and greeting crons just stay off.
  void startCrmAutomations();
});

// The CRM writes in flight finish before the exit, within the same 10 s force-exit (lib/graceful-shutdown.ts).
function shutdown(signal: string) {
  shutDownGracefully(signal, {
    closeServer: (done) => server.close(() => done()),
    writesSettled: crmWritesSettled,
    exit: (code) => process.exit(code),
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
