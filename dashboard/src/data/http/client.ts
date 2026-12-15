/**
 * A small JSON client for Ronit's API (api.ronitbarash.site). Every call carries the sign-in
 * cookie (credentials: "include"); the API answers errors as { status, code, message }, some with
 * more fields (LEAD_EXISTS carries the lead's id), which ApiError keeps as its details.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** The API's error code, like INVALID_CODE; NETWORK_ERROR when the server wasn't reached. */
    readonly code: string,
    message: string,
    /** The rest of the error's body, like LEAD_EXISTS's `leadId`; empty when there is none. */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** An error body's own fields, beyond the status, code and message every error has. */
function detailsOf(body: Record<string, unknown>): Record<string, unknown> {
  const details: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key !== "status" && key !== "code" && key !== "message") details[key] = value;
  }
  return details;
}

export interface ApiClient {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  /** Sends a file as the raw body: its type as Content-Type and its name, URI-encoded, in X-File-Name. */
  upload<T>(path: string, file: Blob, fileName: string): Promise<T>;
  /** The full address of an API path, for a browser navigation (like "Continue with Google"). */
  url(path: string): string;
}

export interface ApiClientOptions {
  /** The API's origin, like https://api.ronitbarash.site. Empty: the page's own origin (the dev proxy). */
  baseUrl: string;
  fetch?: typeof fetch;
}

export function createApiClient({ baseUrl, fetch: fetchImpl }: ApiClientOptions): ApiClient {
  const origin = baseUrl.replace(/\/+$/, "");
  // Called through a wrapper: window.fetch throws "Illegal invocation" when detached.
  const send: typeof fetch = fetchImpl ?? ((input, init) => fetch(input, init));

  async function call<T>(method: "GET" | "POST", path: string, headers: Record<string, string>, body?: BodyInit): Promise<T> {
    let response: Response;
    try {
      response = await send(`${origin}${path}`, { method, credentials: "include", headers, body });
    } catch {
      throw new ApiError(0, "NETWORK_ERROR", "The server can't be reached");
    }
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const body = isRecord(data) ? data : {};
      const code = typeof body.code === "string" ? body.code : "HTTP_ERROR";
      const message = typeof body.message === "string" ? body.message : response.statusText;
      throw new ApiError(response.status, code, message, detailsOf(body));
    }
    return data as T;
  }

  return {
    get: (path) => call("GET", path, { Accept: "application/json" }),
    // Always a JSON body, so the server's JSON parser and the Origin check see a normal request.
    post: (path, body = {}) => call("POST", path, { Accept: "application/json", "Content-Type": "application/json" }, JSON.stringify(body)),
    upload: (path, file, fileName) =>
      call(
        "POST",
        path,
        { Accept: "application/json", "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(fileName) },
        file,
      ),
    url: (path) => `${origin}${path}`,
  };
}
