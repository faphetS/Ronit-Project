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

function shutdown(signal: string) {
  logger.info(`${signal} received — shutting down gracefully`);
  server.close(() => {
    logger.info("HTTP server closed");
    process.exit(0);
  });

  // Force exit after 10s if connections won't close
  setTimeout(() => {
    logger.error("Forced shutdown after timeout");
    process.exit(1);
  }, 10_000);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
