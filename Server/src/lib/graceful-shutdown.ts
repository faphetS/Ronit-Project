import { logger } from "../config/logger.js";

/** However the shutdown goes, the process is gone this long after the signal. */
export const FORCE_EXIT_MS = 10_000;

export interface ShutdownSteps {
  /** Stops taking requests; calls done once the open connections have closed. */
  closeServer: (done: () => void) => void;
  /** Resolves once the CRM writes in flight have finished (lead-intake.beside.ts). */
  writesSettled: () => Promise<void>;
  exit: (code: number) => void;
}

/**
 * Closes the server, lets the CRM writes in flight finish, then exits 0. A write that a request starts on its way out
 * is waited for too. Whatever still runs after 10 s is cut off with exit 1, as before.
 */
export function shutDownGracefully(signal: string, steps: ShutdownSteps): void {
  logger.info(`${signal} received — shutting down gracefully`);
  steps.closeServer(() => {
    logger.info("HTTP server closed");
    void steps
      .writesSettled()
      .catch((err: unknown) => logger.error({ err }, "CRM writes failed while shutting down"))
      .then(() => steps.exit(0));
  });

  // Force exit after 10s if connections or writes won't finish
  setTimeout(() => {
    logger.error("Forced shutdown after timeout");
    steps.exit(1);
  }, FORCE_EXIT_MS);
}
