import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The sandbox's places and ports. Imports nothing from src/, so start.ts can read it before the settings are set. */
export const SANDBOX_DIR = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(SANDBOX_DIR, ".data");
export const PORT = 3300;
export const DASHBOARD_PORT = 5180;
/** The stand-in's WhatsApp account in Zernio; the same on every start. */
export const ACCOUNT_ID = "acc_sandbox";
