import type { MessagesService } from "../services";
import type { AudienceCount, CustomMessage, CustomMessageSummary } from "../types";
import { dashboardApi, segment } from "./api";
import type { ApiClient } from "./client";

/**
 * Custom messages: written, taken on to approval in a ready WhatsApp template, tested and approved here; the server
 * sends them through Zernio within quiet times and WhatsApp's daily limit.
 */
export function createHttpMessagesService(api: ApiClient): MessagesService {
  const http = dashboardApi(api);
  const one = (id: string) => `/messages/${segment(id)}`;
  return {
    list: () => http.get<CustomMessageSummary[]>("/messages"),
    get: (id) => http.get<CustomMessage>(one(id), "Message", id),
    create: (input) => http.post<CustomMessage>("/messages", input),
    update: (id, patch) => http.post<CustomMessage>(one(id), patch, "Message", id),
    attach: (id, file) => http.upload<CustomMessage>(`${one(id)}/media`, file, file.name, "Message", id),
    mediaUrl: (id, version) => api.url(`/api/dashboard${one(id)}/media?v=${encodeURIComponent(version)}`),
    remove: async (id) => {
      await http.post<{ deleted: true }>(`${one(id)}/delete`, {}, "Message", id);
    },
    count: (audience, message) => http.post<AudienceCount>("/messages/audience-count", { audience, message }),
    submit: (id) => http.post<CustomMessage>(`${one(id)}/submit`, {}, "Message", id),
    sendTest: (id) => http.post<CustomMessage>(`${one(id)}/test`, {}, "Message", id),
    approve: (id) => http.post<CustomMessage>(`${one(id)}/approve`, {}, "Message", id),
    stop: (id) => http.post<CustomMessage>(`${one(id)}/stop`, {}, "Message", id),
    resendFailed: (id) => http.post<CustomMessage>(`${one(id)}/resend-failed`, {}, "Message", id),
  };
}
