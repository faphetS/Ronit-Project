import { rmSync } from "node:fs";
import { PGlite, types } from "@electric-sql/pglite";
import type { Request, Response } from "express";
import type { Db, Queryable } from "../src/config/pg.js";
import { migrate } from "../src/db/migrate.js";
import { setSessionCookie } from "../src/domains/auth/auth.cookies.js";
import { hashToken, newToken } from "../src/lib/tokens.js";
import { SAMPLE_CUSTOMERS, SAMPLE_LEADS, SAMPLE_TRIP, SANDBOX_STAFF_PHONE } from "./people.js";
import type { ZernioStandIn } from "./zernio.js";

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

/** The made-up customers (people.ts). */
async function seedCustomers(db: Queryable): Promise<void> {
  for (const customer of SAMPLE_CUSTOMERS) {
    await db.query(
      `INSERT INTO customers (first_name, last_name, first_name_latin, last_name_latin, phone, source, greetings_opt_out)
       VALUES ($1, $2, $3, $4, $5, 'manual', $6)`,
      [customer.firstName, customer.lastName, customer.firstNameLatin, customer.lastNameLatin, customer.phone, customer.optedOut],
    );
  }
  // No automatic sign-out while testing; the pages' links sign in again anyway.
  await db.query("UPDATE security_settings SET auto_sign_out = false");
}

/** The made-up leads and the trip, for custom messages. The trip's members are customers, found by number. */
async function seedLeadsAndTrip(db: Queryable): Promise<void> {
  for (const [index, lead] of SAMPLE_LEADS.entries()) {
    await db.query(
      `INSERT INTO leads (monday_item_id, monday_board_id, monday_group, name, phone, status, source, archived, created_at, updated_at)
       VALUES ($1, 'sandbox', 'sandbox', $2, $3, $4, 'landing-page', $5, now(), now())`,
      [`sandbox-lead-${index + 1}`, lead.name, lead.phone, lead.status, lead.archived],
    );
  }
  const { rows } = await db.query<{ id: string }>("INSERT INTO groups (name, kind, starts_on) VALUES ($1, 'flight', $2) RETURNING id", [
    SAMPLE_TRIP.name,
    SAMPLE_TRIP.startsOn,
  ]);
  await db.query("INSERT INTO group_members (group_id, customer_id) SELECT $1::uuid, id FROM customers WHERE phone = ANY($2::text[])", [
    rows[0]!.id,
    [...SAMPLE_TRIP.memberPhones],
  ]);
}

async function isEmpty(db: Queryable, table: "customers" | "leads"): Promise<boolean> {
  const { rows } = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${table}`);
  return (rows[0]?.count ?? 0) === 0;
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
  if (await isEmpty(db, "customers")) await seedCustomers(db);
  // A CRM from before custom messages gets its leads and trip on its next start.
  if (await isEmpty(db, "leads")) await seedLeadsAndTrip(db);
  return db;
}

/** Empties the passports, messages, customers, leads and what hangs off them, and puts the sample people back. */
export async function resetSandboxCrm(db: Db): Promise<void> {
  await db.exec(`
    TRUNCATE whatsapp_photos, passport_intakes, passports, audit_log, customer_notes, group_members, groups, messages, campaigns,
      whatsapp_templates, birthday_settings, message_media, message_opt_outs, lead_note_mentions, lead_notes, leads, customers,
      zernio_webhook_events CASCADE;
    INSERT INTO birthday_settings DEFAULT VALUES;
  `);
  await seedCustomers(db);
  await seedLeadsAndTrip(db);
}

/**
 * "Reset everything" for the CRM, its files and the stand-in Zernio: empties the CRM (the sample people come
 * back), removes the given folders (the passport files, the message files), and empties the stand-in's
 * templates, sends and switches. The ready templates and their samples aren't made here: the next run of the
 * WhatsApp templates job makes them again, as on a first start.
 */
export async function resetCrmAndZernio(db: Db, parts: { fileDirs: readonly string[]; zernio: Pick<ZernioStandIn, "reset"> }): Promise<void> {
  await resetSandboxCrm(db);
  for (const dir of parts.fileDirs) rmSync(dir, { recursive: true, force: true });
  parts.zernio.reset();
}

const SANDBOX_EMAIL = "sandbox@localhost";

/** The sandbox's admin (with passport access), whose WhatsApp is a number the sandbox opens, for test sends. Returns its id. */
export async function upsertSandboxUser(db: Queryable): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO staff_users (email, name, role, passport_access, google_sub, whatsapp_phone, last_sign_in_at)
     VALUES ($1, 'Sandbox', 'admin', true, 'sandbox', $2, now())
     ON CONFLICT (email) DO UPDATE SET last_sign_in_at = now(), disabled_at = NULL, whatsapp_phone = EXCLUDED.whatsapp_phone
     RETURNING id`,
    [SANDBOX_EMAIL, SANDBOX_STAFF_PHONE],
  );
  return rows[0]!.id;
}

/**
 * GET /api/sandbox/enter?to=/customers/<id>: signs the browser in as the sandbox's admin and opens that
 * page. It's reached through the dashboard's dev server, so the session cookie belongs to the
 * dashboard. Only the sandbox has this route.
 */
export function sandboxEnter(db: Db) {
  return async (req: Request, res: Response): Promise<void> => {
    const userId = await upsertSandboxUser(db);
    const token = newToken();
    await db.query(
      `INSERT INTO staff_sessions (user_id, token_hash, remember, created_at, last_seen_at, expires_at)
       VALUES ($1, $2, true, now(), now(), now() + interval '30 days')`,
      [userId, hashToken(token)],
    );
    setSessionCookie(res, token, true);
    const to = typeof req.query.to === "string" && /^\/(?![/\\])/.test(req.query.to) ? req.query.to : "/";
    res.redirect(to);
  };
}
