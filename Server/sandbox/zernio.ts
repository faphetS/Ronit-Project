/**
 * The sandbox's stand-in for Zernio, on Zernio's own paths:
 * - it sends the bot signed message.received events (docs.zernio.com/webhooks/inbox#messagereceived);
 * - it hands out photos only with the API key;
 * - it takes the bot's replies (docs.zernio.com/messages/send-inbox-message).
 * It also serves the test chat's API. Conversations and photos stay in .data/zernio.
 */
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import express, { type Request, type Response, type Router } from "express";
import type { Queryable } from "../src/config/pg.js";
import { toMsisdn } from "../src/domains/whatsapp/whatsapp.gateway.js";

export interface StandInConfig {
  dataDir: string;
  accountId: string;
  apiKey: string;
  webhookSecret: string;
  /** The bot's webhook: POST /api/zernio/webhook. */
  webhookUrl: string;
  /** Where the chat's links open the dashboard. */
  dashboardUrl: string;
  /** Whether OPENROUTER_API_KEY is set, for the chat's banner. */
  aiKey: boolean;
  db: Queryable;
  /** Empties the CRM and the saved passport photos, and puts the sample customers back. */
  resetCrm: () => Promise<void>;
}

interface Conversation {
  id: string;
  name: string;
  /** Digits with the country code, or null: some WhatsApp senders have no number. */
  phone: string | null;
}

interface Photo {
  mediaId: string;
  mimeType: string;
  asFile: boolean;
  /** A sample's key, or the file's name. */
  label: string | null;
}

interface Delivery {
  status: number;
  error?: string;
}

interface ChatMessage {
  id: string;
  conversationId: string;
  from: "customer" | "ronit";
  at: string;
  text: string | null;
  photos: Photo[];
  /** The customer's message's WhatsApp id; the bot keys each photo `${wamid}#${index}`. */
  wamid: string | null;
  backdated: boolean;
  /** Each delivery of its event to the bot, with the bot's answer. */
  deliveries: Delivery[];
}

interface State {
  conversations: Conversation[];
  messages: ChatMessage[];
  /** Each photo's type, by its media id. */
  media: Record<string, string>;
  lastEvent: { id: string; messageId: string; body: string } | null;
  counter: number;
}

interface Toggles {
  failNextDownload: boolean;
  failNextReply: boolean;
  backdateNext: boolean;
}

type ReplyView = { state: "sent" } | { state: "pending" } | { state: "skipped"; why: string } | { state: "failed"; code: string };

type PhotoView =
  | { stage: "delivering" }
  | { stage: "delivery-failed"; status: number }
  | { stage: "ignored"; old: boolean }
  | { stage: "waiting" }
  | { stage: "retry"; at: string }
  | { stage: "gave-up" }
  | { stage: "reading" }
  | { stage: "read-failed" }
  | { stage: "filed"; result: "matched" | "new-card"; customerId: string; name: string; reply: ReplyView }
  | { stage: "review"; reply: ReplyView }
  | { stage: "unreadable"; reason: string; reply: ReplyView }
  | { stage: "not-passport" };

interface OutcomeRow {
  message_key: string;
  status: "pending" | "done" | "failed";
  next_try_at: Date;
  last_error: string | null;
  attempts: number;
  intake_status: string | null;
  reason: string | null;
  customer_id: string | null;
  customer_name: string | null;
  reply_sent_at: Date | null;
  reply_failure: string | null;
}

const PHOTO_DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
const MEDIA_ID = /^[a-f0-9]{32}$/;
const DAY_MS = 86_400_000;

function freshState(): State {
  return { conversations: [{ id: "conv_1", name: "דנה (בדיקה)", phone: "972541112233" }], messages: [], media: {}, lastEvent: null, counter: 1 };
}

/** What the bot recorded for every photo, by its message key. */
async function photoOutcomes(db: Queryable): Promise<Map<string, OutcomeRow>> {
  const { rows } = await db.query<OutcomeRow>(
    `SELECT w.message_key, w.status, w.next_try_at, w.last_error, w.attempts,
            i.status AS intake_status, i.reason, i.customer_id, i.reply_sent_at, i.reply_failure,
            NULLIF(trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), '') AS customer_name
     FROM whatsapp_photos w
     LEFT JOIN passport_intakes i ON i.id = w.intake_id
     LEFT JOIN customers c ON c.id = i.customer_id`,
  );
  return new Map(rows.map((row) => [row.message_key, row]));
}

function replyView(row: OutcomeRow): ReplyView {
  if (row.reply_sent_at) return { state: "sent" };
  if (row.reply_failure === "asked-recently" || row.reply_failure === "window-closed") return { state: "skipped", why: row.reply_failure };
  if (row.reply_failure) return { state: "failed", code: row.reply_failure };
  return { state: "pending" };
}

function photoView(message: ChatMessage, index: number, outcomes: Map<string, OutcomeRow>): PhotoView {
  const last = message.deliveries.at(-1);
  if (!last) return { stage: "delivering" };
  const row = outcomes.get(`${message.wamid}#${index}`);
  if (!row) {
    // The webhook stores a photo before it answers, so a 2xx without a row means the bot passed it over.
    return last.status >= 200 && last.status < 300 ? { stage: "ignored", old: message.backdated } : { stage: "delivery-failed", status: last.status };
  }
  if (row.status === "failed") return { stage: "gave-up" };
  if (row.status === "pending") {
    if (row.last_error) return { stage: "retry", at: row.next_try_at.toISOString() };
    return row.attempts > 0 ? { stage: "reading" } : { stage: "waiting" };
  }
  switch (row.intake_status) {
    case "matched":
    case "new-card":
      return { stage: "filed", result: row.intake_status, customerId: row.customer_id ?? "", name: row.customer_name ?? "", reply: replyView(row) };
    case "needs-review":
      return { stage: "review", reply: replyView(row) };
    case "unreadable":
      return { stage: "unreadable", reason: row.reason ?? "", reply: replyView(row) };
    case "not-passport":
      return { stage: "not-passport" };
    case "failed":
      return { stage: "read-failed" };
    default:
      return { stage: "reading" };
  }
}

export function createStandInZernio(config: StandInConfig): { api: Router; chat: Router } {
  const stateFile = join(config.dataDir, "state.json");
  const mediaDir = join(config.dataDir, "media");
  mkdirSync(mediaDir, { recursive: true });
  let state: State = existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, "utf8")) as State) : freshState();
  const toggles: Toggles = { failNextDownload: false, failNextReply: false, backdateNext: false };
  const save = () => writeFileSync(stateFile, JSON.stringify(state));
  const nextId = () => String((state.counter += 1));
  const authorized = (req: Request) => req.get("authorization") === `Bearer ${config.apiKey}`;

  async function deliver(body: string, eventId: string): Promise<Delivery> {
    const signature = createHmac("sha256", config.webhookSecret).update(body).digest("hex");
    try {
      const res = await fetch(config.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Zernio-Signature": signature, "X-Zernio-Event-Id": eventId },
        body,
        // Zernio waits 5 seconds for an answer.
        signal: AbortSignal.timeout(5_000),
      });
      return res.ok ? { status: res.status } : { status: res.status, error: (await res.text()).slice(0, 300) };
    } catch (err) {
      return { status: 0, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** A message.received event in the shape of Zernio's docs. */
  function eventFor(conversation: Conversation, message: ChatMessage, eventId: string, now: Date): object {
    return {
      id: eventId,
      event: "message.received",
      profiles: [],
      account: { accountId: config.accountId, profileId: "prof_sandbox" },
      message: {
        id: message.id,
        conversationId: conversation.id,
        platform: "whatsapp",
        platformMessageId: message.wamid,
        direction: "incoming",
        text: message.text,
        attachments: message.photos.map((photo) => ({
          type: photo.asFile ? "file" : "image",
          mimeType: photo.mimeType,
          url: `/v1/whatsapp/media/${photo.mediaId}`,
          payload: {},
        })),
        sender: {
          id: conversation.phone ?? `bsuid_${conversation.id}`,
          name: conversation.name,
          phoneNumber: conversation.phone ? `+${conversation.phone}` : null,
        },
        sentAt: message.at,
        isRead: false,
        sentVia: null,
      },
      conversation: { id: conversation.id },
      metadata: null,
      timestamp: now.toISOString(),
    };
  }

  async function sendMedia(res: Response, id: string): Promise<void> {
    const mimeType = MEDIA_ID.test(id) ? state.media[id] : undefined;
    if (!mimeType) {
      res.status(404).json({ error: "Media not found" });
      return;
    }
    res.type(mimeType).send(await readFile(join(mediaDir, id)));
  }

  // ---- Zernio's own paths, mounted at /zernio/api ----
  const api = express.Router();

  api.get("/v1/whatsapp/media/:id", async (req: Request, res: Response) => {
    if (!authorized(req)) {
      res.status(401).json({ error: "Invalid API key" });
      return;
    }
    if (toggles.failNextDownload) {
      toggles.failNextDownload = false;
      res.status(500).json({ error: "The sandbox failed this download on purpose" });
      return;
    }
    await sendMedia(res, String(req.params.id));
  });

  api.post("/v1/inbox/conversations/:conversationId/messages", express.json(), (req: Request, res: Response) => {
    if (!authorized(req)) {
      res.status(401).json({ error: "Invalid API key" });
      return;
    }
    const conversation = state.conversations.find((candidate) => candidate.id === req.params.conversationId);
    const body = (req.body ?? {}) as { accountId?: unknown; message?: unknown };
    if (!conversation || body.accountId !== config.accountId || typeof body.message !== "string" || !body.message.trim()) {
      res.status(400).json({ error: "Unknown conversation, another account, or no message", code: "BAD_REQUEST" });
      return;
    }
    if (toggles.failNextReply) {
      toggles.failNextReply = false;
      res.status(500).json({ error: "The sandbox failed this reply on purpose", code: "SANDBOX_FAILURE" });
      return;
    }
    const message: ChatMessage = {
      id: nextId(),
      conversationId: conversation.id,
      from: "ronit",
      at: new Date().toISOString(),
      text: body.message,
      photos: [],
      wamid: null,
      backdated: false,
      deliveries: [],
    };
    state.messages.push(message);
    save();
    res.json({ success: true, data: { messageId: `wamid.sandbox.reply.${message.id}`, conversationId: conversation.id } });
  });

  // ---- The test chat's API, mounted at /sandbox ----
  const chat = express.Router();
  chat.use(express.json({ limit: "40mb" }));

  chat.get("/state", async (_req: Request, res: Response) => {
    const outcomes = await photoOutcomes(config.db);
    res.json({
      conversations: state.conversations,
      messages: state.messages.map((message) => ({
        ...message,
        photos: message.photos.map((photo, index) => ({ ...photo, view: photoView(message, index, outcomes) })),
      })),
      toggles,
      aiKey: config.aiKey,
      dashboardUrl: config.dashboardUrl,
    });
  });

  chat.get("/media/:id", async (req: Request, res: Response) => {
    await sendMedia(res, String(req.params.id));
  });

  chat.post("/conversations", (req: Request, res: Response) => {
    const { name, phone } = (req.body ?? {}) as { name?: unknown; phone?: unknown };
    const digits = typeof phone === "string" ? phone.replace(/\D/g, "") : "";
    const conversation: Conversation = {
      id: `conv_${nextId()}`,
      name: typeof name === "string" && name.trim() ? name.trim().slice(0, 40) : `לקוח ${state.conversations.length + 1}`,
      phone: digits ? toMsisdn(digits) : null,
    };
    state.conversations.push(conversation);
    save();
    res.json({ conversation });
  });

  chat.post("/messages", async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { conversationId?: unknown; text?: unknown; photos?: unknown };
    const conversation = state.conversations.find((candidate) => candidate.id === body.conversationId);
    if (!conversation) {
      res.status(400).json({ error: "Unknown conversation" });
      return;
    }
    const text = typeof body.text === "string" && body.text.trim() ? body.text.trim() : null;
    const photos: Photo[] = [];
    for (const item of Array.isArray(body.photos) ? body.photos : []) {
      const { dataUrl, asFile, label } = (item ?? {}) as { dataUrl?: unknown; asFile?: unknown; label?: unknown };
      const match = typeof dataUrl === "string" ? PHOTO_DATA_URL.exec(dataUrl) : null;
      if (!match) {
        res.status(400).json({ error: "Only JPEG, PNG or WebP photos" });
        return;
      }
      const mediaId = randomUUID().replace(/-/g, "");
      writeFileSync(join(mediaDir, mediaId), Buffer.from(match[2], "base64"));
      state.media[mediaId] = match[1];
      photos.push({ mediaId, mimeType: match[1], asFile: asFile === true, label: typeof label === "string" ? label.slice(0, 80) : null });
    }
    if (!text && photos.length === 0) {
      res.status(400).json({ error: "Nothing to send" });
      return;
    }

    const now = new Date();
    const backdated = toggles.backdateNext;
    toggles.backdateNext = false;
    const id = nextId();
    const message: ChatMessage = {
      id,
      conversationId: conversation.id,
      from: "customer",
      at: new Date(backdated ? now.getTime() - 2 * DAY_MS : now.getTime()).toISOString(),
      text,
      photos,
      wamid: `wamid.sandbox.${id}`,
      backdated,
      deliveries: [],
    };
    state.messages.push(message);
    const eventId = randomUUID();
    const eventBody = JSON.stringify(eventFor(conversation, message, eventId, now));
    state.lastEvent = { id: eventId, messageId: message.id, body: eventBody };
    save();
    message.deliveries.push(await deliver(eventBody, eventId));
    save();
    res.json({ ok: true });
  });

  chat.post("/redeliver", async (_req: Request, res: Response) => {
    const last = state.lastEvent;
    if (!last) {
      res.status(400).json({ error: "No event yet" });
      return;
    }
    const answer = await deliver(last.body, last.id);
    state.messages.find((message) => message.id === last.messageId)?.deliveries.push(answer);
    save();
    res.json({ ok: true });
  });

  chat.post("/toggles", (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    for (const key of Object.keys(toggles) as Array<keyof Toggles>) {
      const value = body[key];
      if (typeof value === "boolean") toggles[key] = value;
    }
    res.json({ toggles });
  });

  chat.post("/reset", async (_req: Request, res: Response) => {
    await config.resetCrm();
    toggles.failNextDownload = false;
    toggles.failNextReply = false;
    toggles.backdateNext = false;
    rmSync(mediaDir, { recursive: true, force: true });
    mkdirSync(mediaDir, { recursive: true });
    state = freshState();
    save();
    res.json({ ok: true });
  });

  return { api, chat };
}
