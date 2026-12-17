import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The sandbox's places, ports and addresses. Imports nothing from src/, so start.ts can read it before the settings are set. */
export const SANDBOX_DIR = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(SANDBOX_DIR, ".data");
export const PORT = 3300;
export const DASHBOARD_PORT = 5180;
/** The stand-in GreenAPI's instance id; the same on every start. */
export const GREENAPI_INSTANCE_ID = "1101000001";
/** The sandbox on this computer: the stand-ins, and the server's own routes they call back. */
export const ORIGIN = `http://127.0.0.1:${PORT}`;
/** The stand-in Zernio's API (ZERNIO_API_URL). */
export const ZERNIO_API_URL = `${ORIGIN}/zernio/api/v1`;
/** The server's Zernio webhook, where the stand-in posts verdicts, receipts and replies. */
export const ZERNIO_WEBHOOK_URL = `${ORIGIN}/api/zernio/webhook`;
/** Custom messages' files: where the server keeps them (MESSAGE_MEDIA_DIR)… */
export const MESSAGE_MEDIA_DIR = join(DATA_DIR, "message-media");
/** …and the server's public route the stand-in fetches them from (MEDIA_PUBLIC_URL). */
export const MEDIA_PUBLIC_URL = `${ORIGIN}/api/media`;
/**
 * The ready templates' sample files, committed in Server/public/ready-samples. Found from this folder, not from
 * the working directory: start.ts moves that to Server/sandbox before the server's code loads.
 */
export const SAMPLE_FILES_DIR = join(SANDBOX_DIR, "..", "public", "ready-samples");
