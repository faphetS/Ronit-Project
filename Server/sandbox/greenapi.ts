/**
 * The sandbox's stand-in for GreenAPI, on GreenAPI's own paths (/waInstance<id>/<method>/<token>):
 * - a queue of notifications that the test chat fills, which the server pulls and deletes;
 * - links to the photos' files, the next of which can be made to expire or fail;
 * - an alarm: any call outside the five read methods is refused and recorded, and the chat shows it in red.
 */
import express, { type Request, type Response, type Router } from "express";

export interface GreenApiStandInConfig {
  instanceId: string;
  apiToken: string;
  /** Where the stand-in is mounted, for the file links it hands out: http://127.0.0.1:3300/greenapi */
  publicUrl: string;
  /** A photo's bytes and type by its media id, from the chat's store. */
  media: (mediaId: string) => Promise<{ bytes: Buffer; mimeType: string } | null>;
}

export interface StandInToggles {
  failNextDownload: boolean;
  expireNextLink: boolean;
}

export interface GreenApiStandIn {
  api: Router;
  /** Queues a notification for the server; the tag groups the ones of one chat message. */
  enqueue(body: Record<string, unknown>, tag: string): void;
  /** Whether a notification with this tag is still queued: the server hasn't pulled and deleted it yet. */
  queued(tag: string): boolean;
  /** Links a message to its file, so downloadFile can hand out a fresh link. Returns a link. */
  linkFile(idMessage: string, mediaId: string): string;
  /** Calls outside the five read methods, oldest first, with the token hidden. */
  alarms(): string[];
  toggles: StandInToggles;
  reset(): void;
}

/** The settings the server checks before it reads: these show nothing on WhatsApp. */
const SETTINGS = {
  wid: "972500000000@c.us",
  webhookUrl: "",
  webhookUrlToken: "",
  markIncomingMessagesReaded: "no",
  markIncomingMessagesReadedOnReply: "no",
  keepOnlineStatus: "no",
  incomingWebhook: "yes",
  outgoingWebhook: "no",
  outgoingMessageWebhook: "no",
  outgoingAPIMessageWebhook: "no",
  stateWebhook: "no",
  deviceWebhook: "no",
};

const ROUTE = /^\/waInstance([^/]+)\/([A-Za-z]+)\/([^/]+)(?:\/([^/]+))?$/;
const MEDIA_ID = /^[a-f0-9]{32}$/;

export function createStandInGreenApi(config: GreenApiStandInConfig): GreenApiStandIn {
  let queue: Array<{ receiptId: number; body: Record<string, unknown>; tag: string }> = [];
  let receipts = 0;
  let version = 0;
  const files = new Map<string, string>();
  const alarms: string[] = [];
  const waiting = new Set<() => void>();
  const toggles: StandInToggles = { failNextDownload: false, expireNextLink: false };

  const link = (mediaId: string) => `${config.publicUrl}/files/${mediaId}?v=${(version += 1)}`;
  const alarm = (req: Request) => {
    alarms.push(`${req.method} ${req.path.split(config.apiToken).join("…")}`);
    console.error(`Sandbox: the server called GreenAPI outside the five read methods: ${alarms.at(-1)}`);
  };

  /** Waits until a notification is queued, or the wait is over. */
  function nextNotification(seconds: number): Promise<void> {
    if (queue.length > 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        waiting.delete(done);
        resolve();
      };
      const timer = setTimeout(done, seconds * 1000);
      waiting.add(done);
    });
  }

  const api = express.Router();

  api.get("/files/:id", async (req: Request, res: Response) => {
    if (toggles.expireNextLink) {
      toggles.expireNextLink = false;
      res.status(410).send("The sandbox expired this link on purpose");
      return;
    }
    if (toggles.failNextDownload) {
      toggles.failNextDownload = false;
      res.status(500).send("The sandbox failed this download on purpose");
      return;
    }
    const id = String(req.params.id);
    const file = MEDIA_ID.test(id) ? await config.media(id) : null;
    if (!file) {
      res.status(404).send("No such file");
      return;
    }
    res.type(file.mimeType).send(file.bytes);
  });

  api.use(express.json({ limit: "100kb" }));
  api.use(async (req: Request, res: Response) => {
    const match = ROUTE.exec(req.path);
    if (!match || match[1] !== config.instanceId || match[3] !== config.apiToken) {
      alarm(req);
      res.status(401).json({ error: "Unknown instance or token" });
      return;
    }
    const method = match[2];
    const extra = match[4];
    switch (`${req.method} ${method}`) {
      case "GET receiveNotification": {
        const seconds = Math.min(Math.max(Number(req.query.receiveTimeout) || 5, 5), 60);
        await nextNotification(seconds);
        const first = queue[0];
        res.json(first ? { receiptId: first.receiptId, body: first.body } : null);
        return;
      }
      case "DELETE deleteNotification": {
        const before = queue.length;
        queue = queue.filter((item) => item.receiptId !== Number(extra));
        res.json({ result: queue.length < before });
        return;
      }
      case "POST downloadFile": {
        const { idMessage } = (req.body ?? {}) as { idMessage?: unknown };
        const mediaId = typeof idMessage === "string" ? files.get(idMessage) : undefined;
        if (!mediaId) {
          res.status(400).json({ error: "Message not found" });
          return;
        }
        res.json({ downloadUrl: link(mediaId) });
        return;
      }
      case "GET getSettings":
        res.json(SETTINGS);
        return;
      case "GET getStateInstance":
        res.json({ stateInstance: "authorized" });
        return;
      default:
        alarm(req);
        res.status(403).json({ error: "The sandbox refuses every GreenAPI method but the five read ones" });
    }
  });

  return {
    api,
    enqueue(body, tag) {
      queue.push({ receiptId: (receipts += 1), body, tag });
      for (const wake of [...waiting]) wake();
    },
    queued: (tag) => queue.some((item) => item.tag === tag),
    linkFile(idMessage, mediaId) {
      files.set(idMessage, mediaId);
      return link(mediaId);
    },
    alarms: () => [...alarms],
    toggles,
    reset() {
      queue = [];
      files.clear();
      alarms.length = 0;
      toggles.failNextDownload = false;
      toggles.expireNextLink = false;
    },
  };
}
