import { logger } from "../../config/logger.js";
import type * as Intake from "./lead-intake.service.js";
import type * as RetryList from "./lead-intake.retry-list.js";

/**
 * The CRM's own copy of a lead event, written beside the server's unchanged Monday write (2026-12-15: every source
 * writes Monday as before AND the CRM, two separate copies). The source starts it before its Monday code and never
 * waits for it: the CRM can't delay, block or break the Monday write, and a Monday failure can't stop the CRM write.
 * A CRM that can't be reached is the intake's business (its retry list); anything else that goes wrong is logged.
 * Writes with the same key (one Instagram sender, one call) run one after another, in the order they were started.
 */

const lastOfKey = new Map<string, Promise<void>>();
const running = new Set<Promise<void>>();

export function besideMonday(what: string, key: string | null, write: () => Promise<unknown>): void {
  const before = key === null ? undefined : lastOfKey.get(key);
  const done = (async () => {
    // Also lets the source's own code run on to its first wait before the CRM write starts.
    await before;
    try {
      await write();
    } catch (err) {
      logger.error({ err, what }, "CRM write beside Monday failed");
    }
  })();
  running.add(done);
  if (key !== null) lastOfKey.set(key, done);
  void done.finally(() => {
    running.delete(done);
    if (key !== null && lastOfKey.get(key) === done) lastOfKey.delete(key);
  });
}

let intakeModule: Promise<typeof Intake> | undefined;
let retryListModule: Promise<typeof RetryList> | undefined;

/**
 * The intake and its retry list, loaded at the first CRM write rather than with the source, so a source's own module
 * graph stays as it was; loaded once, then shared. A failed load is tried again at the next write.
 */
export function crmIntake(): Promise<typeof Intake> {
  intakeModule ??= import("./lead-intake.service.js").catch((err: unknown) => {
    intakeModule = undefined;
    throw err;
  });
  return intakeModule;
}

export function crmRetryList(): Promise<typeof RetryList> {
  retryListModule ??= import("./lead-intake.retry-list.js").catch((err: unknown) => {
    retryListModule = undefined;
    throw err;
  });
  return retryListModule;
}

/** Resolves once every CRM write started so far, and any they started, has finished. */
export async function crmWritesSettled(): Promise<void> {
  while (running.size > 0) await Promise.all([...running]);
}
