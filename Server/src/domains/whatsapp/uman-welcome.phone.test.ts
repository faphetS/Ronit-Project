import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Never two Uman welcomes (review 1, important 3): main keys its welcome by the Monday row, the CRM by its lead id, so
 * one person reached by both could get two. On top of both keys, one welcome per phone in 30 days. Real SQLite marks.
 */

const ENV = vi.hoisted(() => ({
  DB_FILE_PATH: ":memory:",
  RONIT_WA_ALLOWED_NUMBERS: "all",
  WA_MSG_UMAN_WELCOME_1: "בועה ראשונה",
  WA_MSG_UMAN_WELCOME_2: "בועה שנייה",
  WA_WELCOME_BUBBLE_DELAY_MS: 0,
}));
vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { env: { ...actual.env, ...ENV } };
});
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./whatsapp.gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./whatsapp.gateway.js")>()),
  sendGatewayMessage: vi.fn(async () => true),
}));

import { getDb } from "../../config/db.js";
import { welcomeLater } from "../leads-intake/lead-intake.welcome.js";
import { maybeSendUmanWelcome } from "./uman-welcome.service.js";
import { sendGatewayMessage } from "./whatsapp.gateway.js";

const PHONE = "0500000101";

const bubbles = () => vi.mocked(sendGatewayMessage).mock.calls.map(([to, text]) => `${to} ${text}`);

beforeEach(() => {
  getDb().exec("DELETE FROM processed_webhooks");
  vi.mocked(sendGatewayMessage).mockReset();
  vi.mocked(sendGatewayMessage).mockResolvedValue(true);
});

describe("one Uman welcome per phone", () => {
  it("an Add-lead welcome, then a form lead for the same phone on her new Monday row: one welcome", async () => {
    // Add lead in the CRM: keyed by the CRM lead id.
    welcomeLater({ leadId: "lead-1", phone: "972500000101", mondayItemId: null });
    await vi.waitFor(() => expect(sendGatewayMessage).toHaveBeenCalledTimes(2));
    // Main's Monday flow for her form row: keyed by the row, the number written another way.
    await maybeSendUmanWelcome({ senderId: "pulse-1", mondayItemId: "item-1", service: "uman", phone: "+972 50-000-0101" });
    await maybeSendUmanWelcome({ senderId: "ig-1", service: "uman", phone: PHONE });
    expect(bubbles()).toEqual(["972500000101 בועה ראשונה", "972500000101 בועה שנייה"]);
  });

  it("two paths at the same moment for the same phone: one welcome", async () => {
    await Promise.all([
      maybeSendUmanWelcome({ senderId: "lead-1", service: "uman", phone: PHONE }),
      maybeSendUmanWelcome({ senderId: "pulse-1", mondayItemId: "item-1", service: "uman", phone: PHONE }),
    ]);
    expect(sendGatewayMessage).toHaveBeenCalledTimes(2);
  });

  it("a second bubble that failed is still sent later under its own key, and no other key starts a welcome", async () => {
    vi.mocked(sendGatewayMessage).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await maybeSendUmanWelcome({ senderId: "lead-1", service: "uman", phone: PHONE });
    await maybeSendUmanWelcome({ senderId: "pulse-1", mondayItemId: "item-1", service: "uman", phone: PHONE });
    await maybeSendUmanWelcome({ senderId: "lead-1", service: "uman", phone: PHONE });
    expect(bubbles()).toEqual(["972500000101 בועה ראשונה", "972500000101 בועה שנייה", "972500000101 בועה שנייה"]);
  });

  it("a failed first bubble marks nothing, so another path can still welcome her", async () => {
    vi.mocked(sendGatewayMessage).mockResolvedValueOnce(false);
    await maybeSendUmanWelcome({ senderId: "lead-1", service: "uman", phone: PHONE });
    await maybeSendUmanWelcome({ senderId: "pulse-1", mondayItemId: "item-1", service: "uman", phone: PHONE });
    expect(sendGatewayMessage).toHaveBeenCalledTimes(3);
  });

  it("after 30 days the same phone can be welcomed again", async () => {
    await maybeSendUmanWelcome({ senderId: "lead-1", service: "uman", phone: PHONE });
    getDb().prepare("UPDATE processed_webhooks SET processed_at = datetime('now', '-31 days')").run();
    await maybeSendUmanWelcome({ senderId: "pulse-1", mondayItemId: "item-1", service: "uman", phone: PHONE });
    expect(sendGatewayMessage).toHaveBeenCalledTimes(4);
    getDb().prepare("UPDATE processed_webhooks SET processed_at = datetime('now', '-29 days')").run();
    await maybeSendUmanWelcome({ senderId: "pulse-2", mondayItemId: "item-2", service: "uman", phone: PHONE });
    expect(sendGatewayMessage).toHaveBeenCalledTimes(4);
  });
});
