import { describe, it, expect } from "vitest";
import {
  appendLeadMessages,
  parseIgLeadPayload,
  stringifyIgLeadPayload,
  MAX_LEAD_MESSAGES,
} from "./ig-lead-payload.js";

describe("appendLeadMessages", () => {
  it("keeps the order, oldest first", () => {
    expect(appendLeadMessages(["a"], ["b"])).toEqual(["a", "b"]);
  });

  it("keeps only the newest three, the number Monday's column shows", () => {
    expect(MAX_LEAD_MESSAGES).toBe(3);
    expect(appendLeadMessages(["a", "b", "c"], ["d"])).toEqual(["b", "c", "d"]);
  });
});

describe("the queue payload", () => {
  it("round-trips", () => {
    const payload = { messages: ["אומן", "0501234567"], inquiryDate: "2026-12-15" };
    expect(parseIgLeadPayload(stringifyIgLeadPayload(payload))).toEqual(payload);
  });

  it("is null for nothing, for broken JSON and for another platform's payload", () => {
    expect(parseIgLeadPayload(null)).toBeNull();
    expect(parseIgLeadPayload("{not json")).toBeNull();
    expect(parseIgLeadPayload(JSON.stringify({ name: "Website lead", phone: "050" }))).toBeNull();
    expect(parseIgLeadPayload(JSON.stringify({ messages: [1, 2] }))).toBeNull();
  });

  it("reads a missing date as null", () => {
    expect(parseIgLeadPayload(JSON.stringify({ messages: ["a"] }))).toEqual({ messages: ["a"], inquiryDate: null });
  });
});
