import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { scheduleExclusive } from "../../lib/cron-job.js";
import { greenApiFromEnv } from "./greenapi-client.js";
import { greenApiPhotoSettingsFromEnv } from "./greenapi-photos.js";
import { startGreenApiPuller } from "./greenapi-puller.js";
import { intakeDepsFromEnv, retryPendingIntakes } from "./passport.intake.service.js";
import { createPhotoWorker, kickPhotoWorker, photoWorkerDepsFromEnv, registerPhotoWorker } from "./photo-worker.js";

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
  // How many of Ronit's own numbers are set (never which): passports she forwards from them give no card her number.
  logger.info({ ownNumbers: deps.ownNumbers?.size ?? 0 }, "Passport intake: the business's own WhatsApp numbers never go on a card");

  const workerDeps = photoWorkerDepsFromEnv(db);
  const settings = greenApiPhotoSettingsFromEnv();
  const client = greenApiFromEnv();
  if (!workerDeps || !settings || !client) {
    logger.info(
      { mode: env.PASSPORTS_WHATSAPP },
      "WhatsApp passport photos off (needs PASSPORTS_WHATSAPP test or live, PASSPORT_FILES_KEY, and GREENAPI_API_URL, GREENAPI_INSTANCE_ID and GREENAPI_API_TOKEN)",
    );
    return;
  }
  if (settings.allowedNumbers && settings.allowedNumbers.size === 0) {
    logger.error(
      'PASSPORTS_WHATSAPP=test reads only the numbers listed in RONIT_WA_ALLOWED_NUMBERS, and the list has none ("all" counts as none) - no photo will be read',
    );
  }
  const worker = createPhotoWorker(workerDeps);
  registerPhotoWorker(worker);
  // The puller starts the worker as photos arrive; every minute catches retries and restarts.
  scheduleExclusive("* * * * *", "passport photo worker", () => worker.run());
  startGreenApiPuller({ client, db, settings, now: () => new Date(), photosArrived: kickPhotoWorker });
  logger.info({ mode: env.PASSPORTS_WHATSAPP }, "WhatsApp passport photos on, read-only through GreenAPI: nothing is ever sent");
}
