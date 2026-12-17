import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return {
    env: {
      ...actual.env,
      GREETINGS_ENABLED: false,
      ZERNIO_TEMPLATE_LANGUAGE: "he",
      MESSAGES_SENDER_NAME: "רונית ברש",
      MESSAGE_MEDIA_DIR: "/data/message-media",
      MEDIA_PUBLIC_URL: "https://srv.example.com/api/media",
    },
  };
});
vi.mock("../../config/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../lib/cron-job.js", () => ({ scheduleExclusive: vi.fn() }));
vi.mock("./zernio.client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./zernio.client.js")>()),
  zernioFromEnv: vi.fn(),
}));
vi.mock("./ready-templates.js", () => ({
  READY_SAMPLES_DIR: "/app/public/ready-samples",
  runTemplateChecks: vi.fn(async () => undefined),
}));

import { logger } from "../../config/logger.js";
import type { Db } from "../../config/pg.js";
import { scheduleExclusive } from "../../lib/cron-job.js";
import { startGreetingsCrons } from "./greetings.cron.js";
import { runTemplateChecks } from "./ready-templates.js";
import { zernioFromEnv, type ZernioClient } from "./zernio.client.js";

const db = {} as Db;
const notUsed = async (): Promise<never> => {
  throw new Error("not used");
};
const zernio: ZernioClient = { createTemplate: notUsed, templateStatus: notUsed, deleteTemplate: notUsed, sendTemplate: notUsed };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the WhatsApp templates job", () => {
  it("runs the template checks every 5 minutes with the server's settings while Zernio is connected", async () => {
    vi.mocked(zernioFromEnv).mockReturnValue(zernio);
    startGreetingsCrons(db);
    // Sending is off, so this is the only job.
    const calls = vi.mocked(scheduleExclusive).mock.calls;
    expect(calls.map(([schedule, label]) => [schedule, label])).toEqual([["*/5 * * * *", "WhatsApp templates"]]);

    await calls[0]![2]();
    expect(runTemplateChecks).toHaveBeenCalledWith({
      db,
      zernio,
      language: "he",
      senderName: "רונית ברש",
      mediaDir: "/data/message-media",
      mediaPublicUrl: "https://srv.example.com/api/media",
      samplesDir: "/app/public/ready-samples",
      now: expect.any(Function),
    });
  });

  it("schedules nothing without Zernio's keys", () => {
    vi.mocked(zernioFromEnv).mockReturnValue(null);
    startGreetingsCrons(db);
    expect(scheduleExclusive).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith("WhatsApp templates off (ZERNIO_API_KEY or ZERNIO_WHATSAPP_ACCOUNT_ID not set)");
  });
});
