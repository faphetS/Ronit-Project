/**
 * The sandbox's stand-in for Zernio, on Zernio's own paths (/zernio/api/v1/…), the way the server's
 * client calls them (src/domains/greetings/zernio.client.ts):
 * - a template: its sample file is fetched from its link, as Zernio does for WhatsApp's review, and
 *   the verdict comes a few seconds later, both when the server asks and on the server's webhook;
 * - a send: kept for the Zernio page, its file fetched from its link as WhatsApp does for each send,
 *   then "delivered" and "read" posted to the server's webhook, signed as Zernio signs. A value WhatsApp
 *   refuses (empty, or with a line break, a tab or more than 4 spaces in a row) is refused here too;
 * - an alarm: any other call, a wrong key or account, a request in another shape, or a file link off
 *   this computer is refused and recorded, and the Zernio page shows it in red.
 * It reaches nothing outside this computer: every file link must be the server's own /api/media, and
 * the webhook is the server's own. Templates and sends stay in .data/zernio between starts.
 * Spec: docs/superpowers/specs/2026-12-10-custom-messages-design.md, part 7.
 */
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import express, { type ErrorRequestHandler, type NextFunction, type Request, type Response, type Router } from "express";

type HeaderFormat = "image" | "video" | "document";
type Verdict = "APPROVED" | "REJECTED";

/** The file types each header format takes: the ones the CRM accepts. */
const HEADER_TYPES: Record<HeaderFormat, readonly string[]> = {
  image: ["image/jpeg", "image/png"],
  video: ["video/mp4"],
  document: ["application/pdf"],
};

/** WhatsApp's codes: the person stopped the business's marketing messages; the file couldn't be fetched. */
const BLOCKED = 131050;
const MEDIA_FAILED = 131053;

/** How long WhatsApp's review takes here, and when the receipts come after a send. */
export const DEFAULT_TIMING = { reviewMs: 5_000, deliveredMs: 2_000, readMs: 6_000 };

export interface StandInTemplate {
  name: string;
  language: string;
  category: string;
  body: string;
  footer: string | null;
  /** The sample file, as fetched from its link when the template was made. */
  header: { format: HeaderFormat; link: string; mimeType: string; size: number } | null;
  createdAt: string;
  /** When WhatsApp's verdict lands. Until then the template is PENDING. */
  decidesAt: string;
  verdict: Verdict;
  deletedAt: string | null;
}

export interface StandInSend {
  /** WhatsApp's message id (wamid…), or null when the send was refused. */
  id: string | null;
  at: string;
  to: string;
  template: string;
  language: string;
  params: string[];
  /** Why it was refused, or null when it went. */
  refused: string | null;
  /** What the person reads: the template's text with the values in, and its footer. */
  text: string | null;
  footer: string | null;
  /** The file, as fetched from its link for this send. */
  header: { link: string; mimeType: string | null; size: number | null; problem: string | null } | null;
  /** What was posted to the server's webhook, oldest first: "delivered", "read", or "failed <code>". */
  receipts: string[];
  /** Replies posted for this message, oldest first. */
  replies: string[];
}

export interface ZernioToggles {
  /** WhatsApp turns down the next template. */
  rejectNextTemplate: boolean;
  /** Verdicts aren't posted to the webhook: the server's own check finds them. */
  verdictsByPollOnly: boolean;
  /** The next send is answered "too many requests" (HTTP 429). */
  busyNextSend: boolean;
  /** The next send fails with WhatsApp's 131050: the person blocked the business's marketing messages. */
  blockNextSend: boolean;
}

export interface ZernioStandInConfig {
  apiKey: string;
  accountId: string;
  webhookSecret: string;
  /** The server's webhook: http://127.0.0.1:3300/api/zernio/webhook */
  webhookUrl: string;
  /** The server's public file route (MEDIA_PUBLIC_URL). Every file link must be under it. */
  mediaUrl: string;
  /** Where templates and sends are kept between starts. */
  dataDir: string;
  timing?: { reviewMs: number; deliveredMs: number; readMs: number };
  fetch?: typeof fetch;
}

export interface ZernioStandIn {
  /** Mounted at /zernio: Zernio's API as the server's client calls it. */
  api: Router;
  /** Every template, oldest first, with WhatsApp's verdict so far. */
  templates(): Array<StandInTemplate & { status: string }>;
  /** Every send, newest first, refused ones too. */
  sends(): StandInSend[];
  /** Calls refused, and webhook deliveries the server refused, oldest first. */
  alarms(): string[];
  toggles: ZernioToggles;
  /** Posts a reply from the person a send went to, as Zernio's message.received. False when there's no such send. */
  reply(messageId: string, text: string): Promise<boolean>;
  reset(): void;
}

/** A webhook delivery as Zernio makes it: the JSON body, and its hex HMAC-SHA256 with the webhook's secret (X-Zernio-Signature). */
export function signedDelivery(secret: string, event: Record<string, unknown>): { body: string; signature: string } {
  const body = JSON.stringify(event);
  return { body, signature: createHmac("sha256", secret).update(body).digest("hex") };
}

/** The highest {{n}} in a text: how many values a send must carry. */
export function placeholderCount(text: string): number {
  return Math.max(0, ...[...text.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1])));
}

/** The text as the person reads it, with each {{n}} filled in. */
export function filledText(text: string, params: readonly string[]): string {
  return text.replace(/\{\{(\d+)\}\}/g, (_, n: string) => params[Number(n) - 1] ?? "");
}

/**
 * Why WhatsApp would refuse a send's value, or null. A value can't be empty, and can't carry a line break,
 * a tab or more than 4 spaces in a row (WhatsApp's 132018). The server flattens every value (templateValue).
 */
export function valueProblem(value: string): string | null {
  if (!value.trim()) return "is empty";
  if (/[\r\n]/.test(value)) return "has a line break";
  if (value.includes("\t")) return "has a tab";
  if (/ {5,}/.test(value)) return "has more than 4 spaces in a row";
  return null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

function extraFields(input: Record<string, unknown>, known: readonly string[]): string | null {
  const extra = Object.keys(input).filter((key) => !known.includes(key));
  return extra.length > 0 ? `fields Zernio doesn't take here: ${extra.join(", ")}` : null;
}

export interface TemplateRequest {
  accountId: string;
  name: string;
  category: string;
  language: string;
  body: string;
  examples: string[];
  footer: string | null;
  header: { format: HeaderFormat; link: string } | null;
}

/** A create-template request in the shape Zernio takes (lowercase components), or why it isn't. */
export function templateRequest(input: unknown): TemplateRequest | string {
  if (!isRecord(input)) return "the body isn't an object";
  const extra = extraFields(input, ["accountId", "name", "category", "language", "components"]);
  if (extra) return extra;
  const { accountId, name, category, language, components } = input;
  if (typeof accountId !== "string" || typeof name !== "string" || typeof category !== "string" || typeof language !== "string") {
    return "accountId, name, category and language must be text";
  }
  if (!/^[a-z][a-z0-9_]{0,511}$/.test(name)) return `the name ${name} isn't lowercase letters, digits and underscores`;
  if (!Array.isArray(components)) return "components must be a list";
  let body: string | null = null;
  let examples: string[] = [];
  let footer: string | null = null;
  let header: TemplateRequest["header"] = null;
  for (const component of components) {
    if (!isRecord(component)) return "a component isn't an object";
    const { type, text, format } = component;
    const example = isRecord(component.example) ? component.example : null;
    if (type === "body" && typeof text === "string") {
      body = text;
      if (example) {
        const values = Array.isArray(example.body_text) ? example.body_text[0] : undefined;
        if (!isTexts(values)) return "the body's example must be body_text: [[…]]";
        examples = values;
      }
    } else if (type === "footer" && typeof text === "string") {
      footer = text;
    } else if (type === "header" && (format === "image" || format === "video" || format === "document")) {
      const handle = example?.header_handle;
      if (!isTexts(handle) || handle.length !== 1) return "the header's example must be header_handle: [<link>]";
      header = { format, link: handle[0] };
    } else {
      return `a component Zernio doesn't take: ${JSON.stringify(component).slice(0, 80)}`;
    }
  }
  if (body === null) return "there's no body component";
  if (body.length > 1024) return "the body is longer than WhatsApp's 1024 characters";
  if (footer !== null && footer.length > 60) return "the footer is longer than WhatsApp's 60 characters";
  if (examples.length !== placeholderCount(body)) {
    return `the body's placeholders (${placeholderCount(body)}) and examples (${examples.length}) don't match`;
  }
  return { accountId, name, category, language, body, examples, footer, header };
}

export interface SendRequest {
  accountId: string;
  to: string;
  template: string;
  language: string;
  params: string[];
  headerLink: string | null;
}

/** A send (a template that opens a conversation) in the shape Zernio takes, or why it isn't. */
export function sendRequest(input: unknown): SendRequest | string {
  if (!isRecord(input)) return "the body isn't an object";
  const extra = extraFields(input, ["accountId", "participantId", "templateName", "templateLanguage", "templateParams", "headerMedia"]);
  if (extra) return extra;
  const { accountId, participantId, templateName, templateLanguage, templateParams, headerMedia } = input;
  if (typeof accountId !== "string" || typeof templateName !== "string" || typeof templateLanguage !== "string") {
    return "accountId, templateName and templateLanguage must be text";
  }
  if (typeof participantId !== "string" || !/^\d{8,15}$/.test(participantId)) return "participantId must be the number's digits, no +";
  if (!isTexts(templateParams)) return "templateParams must be a list of text";
  let headerLink: string | null = null;
  if (headerMedia !== undefined) {
    if (!isRecord(headerMedia) || typeof headerMedia.link !== "string") return "headerMedia must be { link }";
    headerLink = headerMedia.link;
  }
  return { accountId, to: participantId, template: templateName, language: templateLanguage, params: templateParams, headerLink };
}

interface State {
  version: 1;
  templates: StandInTemplate[];
  sends: StandInSend[];
}

const freshState = (): State => ({ version: 1, templates: [], sends: [] });
const allOff = (): ZernioToggles => ({ rejectNextTemplate: false, verdictsByPollOnly: false, busyNextSend: false, blockNextSend: false });

/** The last start's templates and sends. A missing or unreadable file starts empty, so it can never stop the sandbox starting. */
function loadState(file: string): State {
  try {
    const loaded = JSON.parse(readFileSync(file, "utf8")) as Partial<State>;
    if (loaded.version === 1 && Array.isArray(loaded.templates) && Array.isArray(loaded.sends)) return loaded as State;
  } catch {
    // None yet, or cut short: start empty.
  }
  return freshState();
}

export function createStandInZernio(config: ZernioStandInConfig): ZernioStandIn {
  const timing = config.timing ?? DEFAULT_TIMING;
  const request: typeof fetch = config.fetch ?? ((input, init) => fetch(input, init));
  const mediaPrefix = `${config.mediaUrl.replace(/\/+$/, "")}/`;
  mkdirSync(config.dataDir, { recursive: true });
  const stateFile = join(config.dataDir, "state.json");
  let state = loadState(stateFile);
  const save = () => writeFileSync(stateFile, JSON.stringify(state));
  const alarms: string[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const toggles = allOff();

  function raise(line: string): void {
    alarms.push(line);
    console.error(`Sandbox: stand-in Zernio alarm: ${line}`);
  }
  const alarm = (req: Request, why: string) => raise(`${req.method} ${req.baseUrl}${req.path}: ${why}`);

  /** Runs a step later, unless the sandbox is reset first. */
  function later(ms: number, step: () => Promise<void>): void {
    const timer = setTimeout(() => {
      timers.delete(timer);
      step().catch((err: unknown) => raise(`a delayed step failed: ${err instanceof Error ? err.message : String(err)}`));
    }, ms);
    timers.add(timer);
  }

  /** Fetches a file from the server's own media route, as Zernio and WhatsApp do. Never anything off this computer. */
  async function fetchFile(link: string): Promise<{ mimeType: string; size: number } | { problem: string }> {
    if (!link.startsWith(mediaPrefix)) return { problem: "not on this computer" };
    try {
      const res = await request(link, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return { problem: `HTTP ${res.status}` };
      const size = (await res.arrayBuffer()).byteLength;
      return { mimeType: (res.headers.get("content-type") ?? "").split(";")[0].trim(), size };
    } catch (err) {
      return { problem: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Posts an event to the server's webhook, signed as Zernio signs. A refusal is an alarm: on the server, that event would be lost. */
  async function post(event: Record<string, unknown>): Promise<void> {
    const { body, signature } = signedDelivery(config.webhookSecret, { id: `evt_${randomUUID()}`, account: { accountId: config.accountId }, ...event });
    try {
      const res = await request(config.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Zernio-Signature": signature },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) raise(`the server's webhook answered ${res.status} to ${String(event.event)}`);
    } catch (err) {
      raise(`the server's webhook couldn't be reached for ${String(event.event)}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const statusOf = (template: StandInTemplate): string => (Date.parse(template.decidesAt) <= Date.now() ? template.verdict : "PENDING");
  const findTemplate = (name: string, language: unknown) =>
    state.templates.find((template) => template.name === name && template.language === language && !template.deletedAt);
  const templateView = (template: StandInTemplate) => ({
    id: `tpl_${template.name}`,
    name: template.name,
    language: template.language,
    category: template.category,
    status: statusOf(template),
  });

  /** Posts a send's receipts: delivered then read, or one failure with WhatsApp's code. */
  function receipts(entry: StandInSend, failure: number | null): void {
    const message = { platform: "whatsapp", platformMessageId: entry.id, direction: "outgoing" };
    const receipt = async (event: string, label: string, extra: Record<string, unknown> = {}) => {
      entry.receipts.push(label);
      save();
      await post({ event, message, ...extra });
    };
    if (failure !== null) {
      const why = failure === BLOCKED ? "The person stopped marketing messages from this business" : "The media couldn't be downloaded";
      later(timing.deliveredMs, () => receipt("message.failed", `failed ${failure}`, { error: { code: failure, message: why } }));
      return;
    }
    later(timing.deliveredMs, () => receipt("message.delivered", "delivered"));
    later(timing.readMs, () => receipt("message.read", "read"));
  }

  // A body it can't read is refused like any call Zernio wouldn't take. Four arguments: Express's sign of an error handler.
  const unreadable: ErrorRequestHandler = (_err, req, res, _next) => {
    alarm(req, "a body it couldn't read");
    res.status(400).json({ error: "Invalid JSON" });
  };

  const api = express.Router();
  api.use(express.json({ limit: "100kb" }));
  api.use(unreadable);
  api.use((req: Request, res: Response, next: NextFunction) => {
    if (req.get("authorization") === `Bearer ${config.apiKey}`) {
      next();
      return;
    }
    alarm(req, "a missing or wrong API key");
    res.status(401).json({ error: "Invalid API key" });
  });

  /** Only this run's account: anything else is the server talking to the wrong WhatsApp number. */
  function ours(req: Request, res: Response, accountId: unknown): boolean {
    if (accountId === config.accountId) return true;
    alarm(req, `another account (${String(accountId)})`);
    res.status(403).json({ error: "This key can't use that account" });
    return false;
  }

  api.post("/api/v1/whatsapp/templates", async (req: Request, res: Response) => {
    const draft = templateRequest(req.body);
    if (typeof draft === "string") {
      alarm(req, `not in Zernio's shape: ${draft}`);
      res.status(400).json({ error: draft, code: "VALIDATION_ERROR" });
      return;
    }
    if (!ours(req, res, draft.accountId)) return;
    if (state.templates.some((template) => template.name === draft.name)) {
      // WhatsApp never reuses a name, even a deleted template's.
      res.status(409).json({ error: "A template with this name already exists", code: "TEMPLATE_EXISTS" });
      return;
    }
    let header: StandInTemplate["header"] = null;
    if (draft.header) {
      if (!draft.header.link.startsWith(mediaPrefix)) {
        alarm(req, `a sample link off this computer: ${draft.header.link}`);
        res.status(400).json({ error: "The sample must be on this computer", code: "INVALID_HEADER_SAMPLE" });
        return;
      }
      // Zernio downloads the sample and uploads it to WhatsApp for the review.
      const file = await fetchFile(draft.header.link);
      if ("problem" in file) {
        res.status(400).json({ error: `Couldn't download the header sample (${file.problem})`, code: "INVALID_HEADER_SAMPLE" });
        return;
      }
      if (!HEADER_TYPES[draft.header.format].includes(file.mimeType)) {
        res.status(400).json({ error: `A ${draft.header.format} header can't be ${file.mimeType || "a file of no type"}`, code: "INVALID_HEADER_SAMPLE" });
        return;
      }
      header = { format: draft.header.format, link: draft.header.link, mimeType: file.mimeType, size: file.size };
    }
    const now = Date.now();
    const template: StandInTemplate = {
      name: draft.name,
      language: draft.language,
      category: draft.category,
      body: draft.body,
      footer: draft.footer,
      header,
      createdAt: new Date(now).toISOString(),
      decidesAt: new Date(now + timing.reviewMs).toISOString(),
      verdict: toggles.rejectNextTemplate ? "REJECTED" : "APPROVED",
      deletedAt: null,
    };
    toggles.rejectNextTemplate = false;
    state.templates.push(template);
    save();
    later(timing.reviewMs, async () => {
      // Held, or deleted meanwhile: the server's own check finds the verdict instead.
      if (toggles.verdictsByPollOnly || template.deletedAt) return;
      await post({
        event: "whatsapp.template.status_updated",
        template: {
          name: template.name,
          language: template.language,
          status: template.verdict,
          reason: template.verdict === "REJECTED" ? "INVALID_FORMAT" : "NONE",
        },
      });
    });
    res.json({ template: { ...templateView(template), status: "PENDING" } });
  });

  api.get("/api/v1/whatsapp/templates/:name", (req: Request, res: Response) => {
    if (!ours(req, res, req.query.accountId)) return;
    const template = findTemplate(String(req.params.name), req.query.language);
    if (!template) {
      res.status(404).json({ error: "Template not found" });
      return;
    }
    res.json({ template: templateView(template) });
  });

  api.delete("/api/v1/whatsapp/templates/:name", (req: Request, res: Response) => {
    if (!ours(req, res, req.query.accountId)) return;
    const template = findTemplate(String(req.params.name), req.query.language);
    if (!template) {
      res.status(404).json({ error: "Template not found" });
      return;
    }
    template.deletedAt = new Date().toISOString();
    save();
    res.json({ success: true });
  });

  api.post("/api/v1/inbox/conversations", async (req: Request, res: Response) => {
    const draft = sendRequest(req.body);
    if (typeof draft === "string") {
      alarm(req, `not in Zernio's shape: ${draft}`);
      res.status(400).json({ error: draft, code: "VALIDATION_ERROR" });
      return;
    }
    if (!ours(req, res, draft.accountId)) return;
    const entry: StandInSend = {
      id: null,
      at: new Date().toISOString(),
      to: draft.to,
      template: draft.template,
      language: draft.language,
      params: draft.params,
      refused: null,
      text: null,
      footer: null,
      header: draft.headerLink ? { link: draft.headerLink, mimeType: null, size: null, problem: null } : null,
      receipts: [],
      replies: [],
    };
    const refuse = (status: number, why: string, code?: string) => {
      entry.refused = why;
      state.sends.push(entry);
      save();
      res.status(status).json(code ? { error: why, code } : { error: why });
    };
    if (draft.headerLink && !draft.headerLink.startsWith(mediaPrefix)) {
      alarm(req, `a file link off this computer: ${draft.headerLink}`);
      refuse(400, "The file must be on this computer", "INVALID_HEADER_MEDIA");
      return;
    }
    if (toggles.busyNextSend) {
      toggles.busyNextSend = false;
      // Zernio's rate limit: a plain 429, with no code.
      refuse(429, "Rate limit exceeded. Please retry after 60 seconds.");
      return;
    }
    const template = findTemplate(draft.template, draft.language);
    if (!template) {
      refuse(404, "Template not found", "TEMPLATE_NOT_FOUND");
      return;
    }
    const status = statusOf(template);
    if (status !== "APPROVED") {
      refuse(400, `The template is ${status}, not approved`, "TEMPLATE_NOT_APPROVED");
      return;
    }
    const needed = placeholderCount(template.body);
    if (draft.params.length !== needed) {
      refuse(400, `Values: the template has ${needed}, the send ${draft.params.length}`, "INVALID_TEMPLATE_PARAMS");
      return;
    }
    for (const [index, value] of draft.params.entries()) {
      const why = valueProblem(value);
      if (why) {
        refuse(400, `Value ${index + 1} ${why}, which WhatsApp refuses`, "INVALID_TEMPLATE_PARAMS");
        return;
      }
    }
    if (Boolean(template.header) !== Boolean(draft.headerLink)) {
      refuse(400, template.header ? "This template's file is missing (headerMedia)" : "This template has no file", "INVALID_TEMPLATE_PARAMS");
      return;
    }

    entry.id = `wamid.SANDBOX.${randomUUID()}`;
    entry.text = filledText(template.body, draft.params);
    entry.footer = template.footer;
    const blocked = toggles.blockNextSend;
    toggles.blockNextSend = false;
    state.sends.push(entry);
    save();
    res.status(201).json({ data: { messageId: entry.id, conversationId: `conv_SANDBOX_${entry.to}` } });

    // WhatsApp fetches the file for every send; one it can't fetch, or of the wrong type, fails the message.
    let mediaFailed = false;
    if (entry.header && template.header) {
      const file = await fetchFile(entry.header.link);
      if ("problem" in file) {
        entry.header.problem = file.problem;
        mediaFailed = true;
      } else {
        entry.header.mimeType = file.mimeType;
        entry.header.size = file.size;
        if (!HEADER_TYPES[template.header.format].includes(file.mimeType)) {
          entry.header.problem = `a ${template.header.format} header can't be ${file.mimeType || "a file of no type"}`;
          mediaFailed = true;
        }
      }
      save();
    }
    receipts(entry, blocked ? BLOCKED : mediaFailed ? MEDIA_FAILED : null);
  });

  api.use((req: Request, res: Response) => {
    alarm(req, "a call the stand-in doesn't know");
    res.status(404).json({ error: "Not found" });
  });

  async function reply(messageId: string, text: string): Promise<boolean> {
    const entry = state.sends.find((candidate) => candidate.id !== null && candidate.id === messageId);
    if (!entry) return false;
    entry.replies.push(text);
    save();
    await post({
      event: "message.received",
      message: {
        conversationId: `conv_SANDBOX_${entry.to}`,
        platform: "whatsapp",
        platformMessageId: `wamid.SANDBOX.in.${randomUUID()}`,
        direction: "incoming",
        text,
        sentAt: new Date().toISOString(),
        sender: { id: entry.to, name: null, phoneNumber: `+${entry.to}` },
        attachments: [],
      },
    });
    return true;
  }

  return {
    api,
    templates: () => state.templates.map((template) => ({ ...template, status: statusOf(template) })),
    sends: () => [...state.sends].reverse(),
    alarms: () => [...alarms],
    toggles,
    reply,
    reset() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      state = freshState();
      save();
      alarms.length = 0;
      Object.assign(toggles, allOff());
    },
  };
}
