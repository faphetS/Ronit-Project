import type { Queryable } from "../../config/pg.js";
import { READY_VARIANTS, readyBody, readyFooter, readyTemplateName } from "./ready-templates.js";
import type { TemplateStatus } from "./zernio.client.js";

/**
 * For tests: the 8 ready templates as the 5-minute job records them, all with one verdict from Meta, without Zernio
 * and without the sample files (header_media_id stays empty). Returns their names, in READY_VARIANTS order.
 */
export async function seedReadyTemplates(db: Queryable, status: TemplateStatus = "APPROVED", senderName = "רונית ברש"): Promise<string[]> {
  const names: string[] = [];
  for (const variant of READY_VARIANTS) {
    const name = readyTemplateName(variant);
    const body = readyBody(variant.isAd, senderName);
    await db.query(
      `INSERT INTO whatsapp_templates (name, language, purpose, ready_ad, source_text, body, tokens, status, header_kind, footer)
       VALUES ($1, 'he', 'ready', $2, $3, $3, '{}', $4, $5, $6)`,
      [name, variant.isAd, body, status, variant.kind, readyFooter(variant.isAd, senderName)],
    );
    names.push(name);
  }
  return names;
}
