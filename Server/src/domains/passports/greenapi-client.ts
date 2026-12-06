import { env } from "../../config/env.js";

/**
 * GreenAPI, read-only. GreenAPI joins Ronit's WhatsApp as a linked device, the way WhatsApp Web does.
 * The passport intake only reads through it. This client knows five methods, builds every URL from
 * that list, and has no way to call any other.
 * Spec: docs/superpowers/specs/2026-12-06-passport-greenapi-readonly-design.md ("Nothing goes out").
 */

/** Every GreenAPI method the server calls. A test checks each URL against this list. */
export const GREENAPI_READ_METHODS = ["receiveNotification", "deleteNotification", "downloadFile", "getSettings", "getStateInstance"] as const;
type ReadMethod = (typeof GREENAPI_READ_METHODS)[number];

export class GreenApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GreenApiError";
  }
}

export interface GreenApiConfig {
  /** The instance's host, from GreenAPI's console: https://7103.api.greenapi.com */
  apiUrl: string;
  instanceId: string;
  apiToken: string;
  fetch?: typeof fetch;
}

export interface GreenApiNotification {
  /** GreenAPI's receipt, to delete the notification once it's stored. */
  receiptId: number;
  /** The notification, in the shape of GreenAPI's webhooks. */
  body: unknown;
}

/** The settings the intake checks before it reads anything; GreenAPI writes "yes" or "no". */
export interface GreenApiSettings {
  markIncomingMessagesReaded?: unknown;
  keepOnlineStatus?: unknown;
  webhookUrl?: unknown;
  incomingWebhook?: unknown;
}

export interface GreenApiClient {
  /** The oldest notification in GreenAPI's queue, or null after waiting up to waitSeconds (5 to 60) for one. */
  receiveNotification(waitSeconds: number): Promise<GreenApiNotification | null>;
  /** Removes GreenAPI's copy of a notification. Nothing changes in WhatsApp. */
  deleteNotification(receiptId: number): Promise<void>;
  /** A fresh link to the file of a message. */
  downloadFile(chatId: string, idMessage: string): Promise<string>;
  getSettings(): Promise<GreenApiSettings>;
  /** "authorized" while the phone is linked; otherwise notAuthorized, blocked, sleepMode, starting or yellowCard. */
  getStateInstance(): Promise<string>;
}

const TIMEOUT_MS = 20_000;

export function createGreenApiClient(config: GreenApiConfig): GreenApiClient {
  const base = config.apiUrl.replace(/\/+$/, "");
  const send: typeof fetch = config.fetch ?? ((input, init) => fetch(input, init));

  async function call(
    method: ReadMethod,
    request: { verb: "GET" | "POST" | "DELETE"; tail?: string; body?: unknown; timeoutMs?: number },
  ): Promise<unknown> {
    const url = `${base}/waInstance${encodeURIComponent(config.instanceId)}/${method}/${encodeURIComponent(config.apiToken)}${request.tail ?? ""}`;
    let response: Response;
    try {
      response = await send(url, {
        method: request.verb,
        headers: request.body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        signal: AbortSignal.timeout(request.timeoutMs ?? TIMEOUT_MS),
      });
    } catch {
      // The URL holds the token, so the error names only the method.
      throw new GreenApiError(0, "NETWORK_ERROR", `GreenAPI ${method} didn't answer`);
    }
    if (!response.ok) throw new GreenApiError(response.status, `HTTP_${response.status}`, `GreenAPI ${method} answered ${response.status}`);
    const text = await response.text();
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new GreenApiError(502, "BAD_JSON", `GreenAPI ${method} answered something other than JSON`);
    }
  }

  return {
    async receiveNotification(waitSeconds) {
      const wait = Math.min(Math.max(Math.round(waitSeconds), 5), 60);
      // GreenAPI holds the request for up to the wait, so the timeout outlasts it.
      const data = await call("receiveNotification", { verb: "GET", tail: `?receiveTimeout=${wait}`, timeoutMs: (wait + 15) * 1000 });
      if (data === null) return null;
      const { receiptId, body } = data as { receiptId?: unknown; body?: unknown };
      if (typeof receiptId !== "number" || !Number.isSafeInteger(receiptId)) {
        throw new GreenApiError(502, "BAD_NOTIFICATION", "GreenAPI sent a notification without a receipt id");
      }
      return { receiptId, body };
    },

    async deleteNotification(receiptId) {
      if (!Number.isSafeInteger(receiptId)) throw new GreenApiError(400, "BAD_RECEIPT", "Not a receipt id");
      await call("deleteNotification", { verb: "DELETE", tail: `/${receiptId}` });
    },

    async downloadFile(chatId, idMessage) {
      const data = await call("downloadFile", { verb: "POST", body: { chatId, idMessage } });
      const downloadUrl = (data as { downloadUrl?: unknown } | null)?.downloadUrl;
      if (typeof downloadUrl !== "string" || !downloadUrl) throw new GreenApiError(404, "NO_FILE", "GreenAPI has no file for this message");
      return downloadUrl;
    },

    async getSettings() {
      return ((await call("getSettings", { verb: "GET" })) ?? {}) as GreenApiSettings;
    },

    async getStateInstance() {
      const state = ((await call("getStateInstance", { verb: "GET" })) as { stateInstance?: unknown } | null)?.stateInstance;
      return typeof state === "string" ? state : "unknown";
    },
  };
}

/** The client when GREENAPI_API_URL, GREENAPI_INSTANCE_ID and GREENAPI_API_TOKEN are all set; null otherwise. */
export function greenApiFromEnv(): GreenApiClient | null {
  if (!env.GREENAPI_API_URL || !env.GREENAPI_INSTANCE_ID || !env.GREENAPI_API_TOKEN) return null;
  return createGreenApiClient({ apiUrl: env.GREENAPI_API_URL, instanceId: env.GREENAPI_INSTANCE_ID, apiToken: env.GREENAPI_API_TOKEN });
}
