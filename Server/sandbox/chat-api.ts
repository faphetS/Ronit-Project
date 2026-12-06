/**
 * The test chat's API and store. A customer's message goes to the stand-in GreenAPI as notifications,
 * one per photo as on WhatsApp, and the chat shows what the server did with each photo.
 * Conversations and photos stay in .data/chat.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import express, { type Request, type Response, type Router } from "express";
import type { Queryable } from "../src/config/pg.js";
import { toMsisdn } from "../src/domains/whatsapp/whatsapp.gateway.js";
import type { GreenApiStandIn } from "./greenapi.js";

export interface ChatConfig {
  dataDir: string;
  greenapi: GreenApiStandIn;
  /** Where the chat's links open the dashboard. */
  dashboardUrl: string;
  /** Whether OPENROUTER_API_KEY is set, for the chat's banner. */
  aiKey: boolean;
  db: Queryable;
  /** Empties the CRM and the saved passport photos, and puts the sample customers back. */
  resetCrm: () => Promise<void>;
}

export interface SandboxChat {
  chat: Router;
  /** A photo's bytes and type by its media id, for the stand-in's file links. */
  mediaFile(id: string): Promise<{ bytes: Buffer; mimeType: string } | null>;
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
  /** The id of the WhatsApp message that carries this photo; the server keys it greenapi:<idMessage>. */
  idMessage: string;
}

interface ChatMessage {
  id: string;
  conversationId: string;
  from: "customer" | "ronit";
  at: string;
  text: string | null;
  photos: Photo[];
  backdated: boolean;
}

interface State {
  /** 2 since the chat runs on GreenAPI; an older file starts fresh. */
  version: 2;
  conversations: Conversation[];
  messages: ChatMessage[];
  /** Each photo's type, by its media id. */
  media: Record<string, string>;
  lastMessageId: string | null;
  counter: number;
}

interface Toggles {
  backdateNext: boolean;
}

type ReplyView = { state: "none" } | { state: "sent" } | { state: "pending" } | { state: "skipped"; why: string } | { state: "failed"; code: string };

type PhotoView =
  | { stage: "queued" }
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
  reply: string | null;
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
  return { version: 2, conversations: [{ id: "conv_1", name: "דנה (בדיקה)", phone: "972541112233" }], messages: [], media: {}, lastMessageId: null, counter: 1 };
}

/** What the bot recorded for every photo, by its message key. */
async function photoOutcomes(db: Queryable): Promise<Map<string, OutcomeRow>> {
  const { rows } = await db.query<OutcomeRow>(
    `SELECT w.message_key, w.status, w.next_try_at, w.last_error, w.attempts,
            i.status AS intake_status, i.reply, i.reason, i.customer_id, i.reply_sent_at, i.reply_failure,
            NULLIF(trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), '') AS customer_name
     FROM whatsapp_photos w
     LEFT JOIN passport_intakes i ON i.id = w.intake_id
     LEFT JOIN customers c ON c.id = i.customer_id`,
  );
  return new Map(rows.map((row) => [row.message_key, row]));
}

function replyView(row: OutcomeRow): ReplyView {
  // Read-only: no reply was recorded, so none will go out.
  if (row.reply === null && !row.reply_sent_at) return { state: "none" };
  if (row.reply_sent_at) return { state: "sent" };
  if (row.reply_failure === "asked-recently" || row.reply_failure === "window-closed") return { state: "skipped", why: row.reply_failure };
  if (row.reply_failure) return { state: "failed", code: row.reply_failure };
  return { state: "pending" };
}

function photoView(message: ChatMessage, photo: Photo, outcomes: Map<string, OutcomeRow>, queued: boolean): PhotoView {
  const row = outcomes.get(`greenapi:${photo.idMessage}`);
  // The server stores a photo before it deletes the notification, so a deleted one without a row was passed over.
  if (!row) return queued ? { stage: "queued" } : { stage: "ignored", old: message.backdated };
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

export function createSandboxChat(config: ChatConfig): SandboxChat {
  const stateFile = join(config.dataDir, "state.json");
  const mediaDir = join(config.dataDir, "media");
  mkdirSync(mediaDir, { recursive: true });
  const loaded = existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, "utf8")) as Partial<State>) : null;
  let state: State = loaded?.version === 2 ? (loaded as State) : freshState();
  const toggles: Toggles = { backdateNext: false };
  const save = () => writeFileSync(stateFile, JSON.stringify(state));
  const nextId = () => String((state.counter += 1));
  // After a restart, GreenAPI's stand-in can still hand out fresh links to earlier photos.
  for (const message of state.messages) for (const photo of message.photos) config.greenapi.linkFile(photo.idMessage, photo.mediaId);

  async function mediaFile(id: string): Promise<{ bytes: Buffer; mimeType: string } | null> {
    const mimeType = MEDIA_ID.test(id) ? state.media[id] : undefined;
    return mimeType ? { bytes: await readFile(join(mediaDir, id)), mimeType } : null;
  }

  /** A notification in the shape of GreenAPI's incomingMessageReceived. A chat with no number is a WhatsApp username (@lid), which the server leaves alone. */
  function notification(conversation: Conversation, message: ChatMessage, idMessage: string, messageData: Record<string, unknown>): Record<string, unknown> {
    const chatId = conversation.phone ? `${conversation.phone}@c.us` : `${conversation.id}@lid`;
    return {
      typeWebhook: "incomingMessageReceived",
      instanceData: { idInstance: 1101000001, wid: "972500000000@c.us", typeInstance: "whatsapp" },
      timestamp: Math.floor(Date.parse(message.at) / 1000),
      idMessage,
      senderData: { chatId, chatName: conversation.name, sender: chatId, senderName: conversation.name, senderContactName: "" },
      messageData,
    };
  }

  /** Queues a message for the server: its text, then each photo as a message of its own, as on WhatsApp. */
  function enqueueMessage(conversation: Conversation, message: ChatMessage): void {
    if (message.text) {
      config.greenapi.enqueue(
        notification(conversation, message, `SANDBOX-${message.id}-T`, { typeMessage: "textMessage", textMessageData: { textMessage: message.text } }),
        message.id,
      );
    }
    for (const photo of message.photos) {
      config.greenapi.enqueue(
        notification(conversation, message, photo.idMessage, {
          typeMessage: photo.asFile ? "documentMessage" : "imageMessage",
          fileMessageData: {
            downloadUrl: config.greenapi.linkFile(photo.idMessage, photo.mediaId),
            caption: "",
            fileName: `${photo.idMessage}.${photo.mimeType.split("/")[1]}`,
            mimeType: photo.mimeType,
          },
        }),
        message.id,
      );
    }
  }

  async function sendMedia(res: Response, id: string): Promise<void> {
    const file = await mediaFile(id);
    if (!file) {
      res.status(404).json({ error: "Media not found" });
      return;
    }
    res.type(file.mimeType).send(file.bytes);
  }

  // ---- The test chat's API, mounted at /sandbox ----
  const chat = express.Router();
  chat.use(express.json({ limit: "40mb" }));

  chat.get("/state", async (_req: Request, res: Response) => {
    const outcomes = await photoOutcomes(config.db);
    res.json({
      conversations: state.conversations,
      messages: state.messages.map((message) => {
        const queued = config.greenapi.queued(message.id);
        return { ...message, photos: message.photos.map((photo) => ({ ...photo, view: photoView(message, photo, outcomes, queued) })) };
      }),
      toggles: { ...toggles, ...config.greenapi.toggles },
      alarms: config.greenapi.alarms(),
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

  chat.post("/messages", (req: Request, res: Response) => {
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
      // The id is set below, once the message has one.
      photos.push({ mediaId, mimeType: match[1], asFile: asFile === true, label: typeof label === "string" ? label.slice(0, 80) : null, idMessage: "" });
    }
    if (!text && photos.length === 0) {
      res.status(400).json({ error: "Nothing to send" });
      return;
    }

    const now = new Date();
    const backdated = toggles.backdateNext;
    toggles.backdateNext = false;
    const id = nextId();
    photos.forEach((photo, index) => {
      photo.idMessage = `SANDBOX-${id}-${index}`;
    });
    const message: ChatMessage = {
      id,
      conversationId: conversation.id,
      from: "customer",
      at: new Date(backdated ? now.getTime() - 2 * DAY_MS : now.getTime()).toISOString(),
      text,
      photos,
      backdated,
    };
    state.messages.push(message);
    state.lastMessageId = message.id;
    save();
    enqueueMessage(conversation, message);
    res.json({ ok: true });
  });

  chat.post("/redeliver", (_req: Request, res: Response) => {
    const message = state.messages.find((candidate) => candidate.id === state.lastMessageId);
    const conversation = message && state.conversations.find((candidate) => candidate.id === message.conversationId);
    if (!message || !conversation) {
      res.status(400).json({ error: "No message yet" });
      return;
    }
    // GreenAPI can deliver a message twice; the server stores each photo once.
    enqueueMessage(conversation, message);
    res.json({ ok: true });
  });

  chat.post("/toggles", (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.backdateNext === "boolean") toggles.backdateNext = body.backdateNext;
    if (typeof body.failNextDownload === "boolean") config.greenapi.toggles.failNextDownload = body.failNextDownload;
    if (typeof body.expireNextLink === "boolean") config.greenapi.toggles.expireNextLink = body.expireNextLink;
    res.json({ toggles: { ...toggles, ...config.greenapi.toggles } });
  });

  chat.post("/reset", async (_req: Request, res: Response) => {
    await config.resetCrm();
    config.greenapi.reset();
    toggles.backdateNext = false;
    rmSync(mediaDir, { recursive: true, force: true });
    mkdirSync(mediaDir, { recursive: true });
    state = freshState();
    save();
    res.json({ ok: true });
  });

  return { chat, mediaFile };
}
