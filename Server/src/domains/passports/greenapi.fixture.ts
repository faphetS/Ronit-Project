/** GreenAPI notifications for tests, in the shape of its webhooks. Made-up numbers and ids only. */
export const FIXTURE_NOW = new Date("2026-12-06T10:00:00Z");

const SENT = Math.floor(FIXTURE_NOW.getTime() / 1000) - 60;

/** An image a customer sent a minute before FIXTURE_NOW. */
export function incomingPhoto(overrides: Record<string, unknown> = {}, file: Record<string, unknown> = {}): Record<string, unknown> {
  const idMessage = typeof overrides.idMessage === "string" ? overrides.idMessage : "BAE5F4886F6F2D05";
  return {
    typeWebhook: "incomingMessageReceived",
    instanceData: { idInstance: 1101000001, wid: "972500000000@c.us", typeInstance: "whatsapp" },
    timestamp: SENT,
    idMessage,
    senderData: { chatId: "972501111111@c.us", sender: "972501111111@c.us", senderName: "Sara" },
    messageData: {
      typeMessage: "imageMessage",
      fileMessageData: { downloadUrl: `https://media.example/${idMessage}.jpg`, caption: "", fileName: `${idMessage}.jpg`, mimeType: "image/jpeg", ...file },
    },
    ...overrides,
  };
}

/** A text a customer sent a minute before FIXTURE_NOW. */
export function incomingText(idMessage = "BAE5TEXT00000001"): Record<string, unknown> {
  return {
    typeWebhook: "incomingMessageReceived",
    timestamp: SENT,
    idMessage,
    senderData: { chatId: "972501111111@c.us", sender: "972501111111@c.us", senderName: "Sara" },
    messageData: { typeMessage: "textMessage", textMessageData: { textMessage: "שלום" } },
  };
}
