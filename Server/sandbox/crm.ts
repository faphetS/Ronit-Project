import { PGlite, types } from "@electric-sql/pglite";
import type { Request, Response } from "express";
import type { Db, Queryable } from "../src/config/pg.js";
import { migrate } from "../src/db/migrate.js";
import { setSessionCookie } from "../src/domains/auth/auth.cookies.js";
import { hashToken, newToken } from "../src/lib/tokens.js";

/** The sandbox's throwaway CRM: PGlite, saved in a folder, with the server's migrations. */
export interface SandboxCrm extends Db {
  close(): Promise<void>;
}

type PgliteLike = Pick<PGlite, "query" | "exec">;

function queryable(pg: PgliteLike): Queryable {
  return {
    async query<R>(text: string, values?: unknown[]) {
      const result = await pg.query<R>(text, values);
      return { rows: result.rows };
    },
    async exec(sql: string) {
      await pg.exec(sql);
    },
  };
}

/** Made-up customers: ישראל ישראלי owns the Israeli sample passport; two cards share שרה לוי's name. */
const CUSTOMERS: Array<[string, string, string | null, string | null, string]> = [
  ["ישראל", "ישראלי", "ISRAEL", "ISRAELI", "972500000101"],
  ["שרה", "לוי", null, null, "972500000201"],
  ["שרה", "לוי", null, null, "972500000202"],
  ["דוד", "כהן", null, null, "972500000301"],
  ["מרים", "אברהם", null, null, "972500000302"],
  ["יוסף", "מזרחי", null, null, "972500000303"],
];

async function seed(db: Queryable): Promise<void> {
  for (const [first, last, firstLatin, lastLatin, phone] of CUSTOMERS) {
    await db.query(
      "INSERT INTO customers (first_name, last_name, first_name_latin, last_name_latin, phone, source) VALUES ($1, $2, $3, $4, $5, 'manual')",
      [first, last, firstLatin, lastLatin, phone],
    );
  }
  // No automatic sign-out while testing; the chat's links sign in again anyway.
  await db.query("UPDATE security_settings SET auto_sign_out = false");
}

export async function openSandboxCrm(dataDir: string): Promise<SandboxCrm> {
  // DATE as "YYYY-MM-DD", the same as config/pg.ts sets for node-postgres.
  const pglite = await PGlite.create({ dataDir, parsers: { [types.DATE]: (value: string) => value } });
  const db: SandboxCrm = {
    ...queryable(pglite),
    transaction: (fn) => pglite.transaction((tx) => fn(queryable(tx))),
    close: () => pglite.close(),
  };
  await migrate(db);
  const { rows } = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM customers");
  if ((rows[0]?.count ?? 0) === 0) await seed(db);
  return db;
}

/** Empties the passports, the customers and what hangs off them, and puts the sample customers back. */
export async function resetSandboxCrm(db: Db): Promise<void> {
  await db.exec(
    "TRUNCATE whatsapp_photos, passport_intakes, passports, audit_log, customer_notes, group_members, messages, customers, zernio_webhook_events CASCADE",
  );
  await seed(db);
}

const SANDBOX_EMAIL = "sandbox@localhost";

/**
 * GET /api/sandbox/enter?to=/customers/<id>: signs the browser in as the sandbox's admin (with passport
 * access) and opens that page. It's reached through the dashboard's dev server, so the session cookie
 * belongs to the dashboard. Only the sandbox has this route.
 */
export function sandboxEnter(db: Db) {
  return async (req: Request, res: Response): Promise<void> => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO staff_users (email, name, role, passport_access, google_sub, last_sign_in_at)
       VALUES ($1, 'Sandbox', 'admin', true, 'sandbox', now())
       ON CONFLICT (email) DO UPDATE SET last_sign_in_at = now(), disabled_at = NULL
       RETURNING id`,
      [SANDBOX_EMAIL],
    );
    const token = newToken();
    await db.query(
      `INSERT INTO staff_sessions (user_id, token_hash, remember, created_at, last_seen_at, expires_at)
       VALUES ($1, $2, true, now(), now(), now() + interval '30 days')`,
      [rows[0]!.id, hashToken(token)],
    );
    setSessionCookie(res, token, true);
    const to = typeof req.query.to === "string" && /^\/(?![/\\])/.test(req.query.to) ? req.query.to : "/";
    res.redirect(to);
  };
}
