/**
 * The Zernio page's API, at /sandbox/zernio: what the stand-in was sent, beside what the CRM made of it
 * (each message's status, the outbox, the opt-out list), and the page's switches and replies.
 */
import express, { type Request, type Response, type Router } from "express";
import type { Queryable } from "../src/config/pg.js";
import type { SandboxSending } from "./sending.js";
import type { ZernioStandIn, ZernioToggles } from "./zernio.js";

export interface ZernioPageConfig {
  zernio: ZernioStandIn;
  sending: SandboxSending;
  db: Queryable;
  /** Where the page's link opens the dashboard. */
  dashboardUrl: string;
}

const STAND_IN_TOGGLES: ReadonlyArray<keyof ZernioToggles> = ["rejectNextTemplate", "verdictsByPollOnly", "busyNextSend", "blockNextSend"];

export function createZernioPage(config: ZernioPageConfig): Router {
  const page = express.Router();
  page.use(express.json({ limit: "10kb" }));
  const toggles = () => ({ ...config.zernio.toggles, ...config.sending.toggles });

  page.get("/state", async (_req: Request, res: Response) => {
    const sends = config.zernio.sends();
    const ids = sends.flatMap((send) => (send.id ? [send.id] : []));
    const { rows: crm } = await config.db.query<{ provider_message_id: string; status: string; failure: string | null }>(
      "SELECT provider_message_id, status, failure FROM messages WHERE provider_message_id = ANY($1::text[])",
      [ids],
    );
    const { rows: outbox } = await config.db.query<{ status: string; failure: string | null; n: number }>(
      "SELECT status, failure, count(*)::int AS n FROM messages GROUP BY status, failure ORDER BY status, failure",
    );
    const { rows: optOuts } = await config.db.query<{ phone: string; reason: string }>("SELECT phone, reason FROM message_opt_outs ORDER BY at DESC");
    const byId = new Map(crm.map((row) => [row.provider_message_id, row]));
    res.json({
      sends: sends.map((send) => ({ ...send, crm: send.id ? (byId.get(send.id) ?? null) : null })),
      templates: config.zernio.templates(),
      alarms: config.zernio.alarms(),
      toggles: toggles(),
      quietNow: config.sending.quietNow(),
      outbox,
      optOuts,
      dashboardUrl: config.dashboardUrl,
    });
  });

  page.post("/toggles", (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    for (const key of STAND_IN_TOGGLES) {
      const value = body[key];
      if (typeof value === "boolean") config.zernio.toggles[key] = value;
    }
    if (typeof body.keepQuietTimes === "boolean") config.sending.toggles.keepQuietTimes = body.keepQuietTimes;
    res.json({ toggles: toggles() });
  });

  page.post("/reply", async (req: Request, res: Response) => {
    const { messageId, text } = (req.body ?? {}) as { messageId?: unknown; text?: unknown };
    if (typeof messageId !== "string" || typeof text !== "string" || !text.trim() || text.length > 200) {
      res.status(400).json({ error: "A sent message's id and a reply's text" });
      return;
    }
    if (!(await config.zernio.reply(messageId, text.trim()))) {
      res.status(404).json({ error: "No such message" });
      return;
    }
    res.json({ ok: true });
  });

  return page;
}
