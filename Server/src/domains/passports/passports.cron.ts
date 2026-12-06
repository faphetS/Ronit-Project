import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { scheduleExclusive } from "../../lib/cron-job.js";
import { intakeDepsFromEnv, retryPendingIntakes } from "./passport.intake.service.js";
import { photoIntakeFromEnv } from "./whatsapp-photos.js";
import { createPhotoWorker, photoWorkerDepsFromEnv, registerPhotoWorker } from "./photo-worker.js";

export function startPassportCrons(db: Db): void {
  if (!env.PASSPORTS_ENABLED) {
    logger.info("Passport intake retries off (PASSPORTS_ENABLED=false)");
    return;
  }
  const deps = intakeDepsFromEnv(db);
  scheduleExclusive("*/5 * * * *", "passport intake retry", async () => {
    const tried = await retryPendingIntakes(deps);
    if (tried > 0) logger.info({ tried }, "Passport intakes retried");
  });
  logger.info("Passport cron scheduled (retry failed intakes every 5 min) Asia/Jerusalem");

  const workerDeps = photoWorkerDepsFromEnv(db);
  if (!workerDeps) {
    logger.info(
      { mode: env.PASSPORTS_WHATSAPP },
      "WhatsApp passport photos off (needs PASSPORTS_WHATSAPP test or live, PASSPORT_FILES_KEY, and Zernio's key and account)",
    );
    return;
  }
  const worker = createPhotoWorker(workerDeps);
  const settings = photoIntakeFromEnv();
  if (settings?.allowedNumbers && settings.allowedNumbers.size === 0) {
    logger.error(
      'PASSPORTS_WHATSAPP=test reads only the numbers listed in RONIT_WA_ALLOWED_NUMBERS, and the list has none ("all" counts as none) - no photo will be read',
    );
  }
  registerPhotoWorker(worker);
  // The webhook starts it as photos arrive; every minute catches retries, restarts, and replies after an intake's retry.
  scheduleExclusive("* * * * *", "passport photo worker", () => worker.run());
  logger.info({ mode: env.PASSPORTS_WHATSAPP }, "WhatsApp passport photos on: the worker runs every minute");
}
