import { describe, expect, it } from "vitest";
import {
  EMPTY_AUDIENCE,
  estimateSendDays,
  fileProblem,
  firstWordName,
  isEmptyAudience,
  isMediaType,
  MESSAGE_TEXT_LIMIT,
  normalizeAudience,
  readyText,
  sameAudience,
  singleGroupId,
} from "./rules";
import type { MessageAudienceView } from "./types";

const MB = 1024 * 1024;

describe("custom message rules", () => {
  it("keeps an audience the way the server does: ids lowercase, each once and sorted", () => {
    expect(
      normalizeAudience({ allCustomers: true, groupIds: ["G-2", "g-1", "g-2"], leadStatuses: ["talking", "new", "talking"], customerIds: ["C-9"], leadIds: [] }),
    ).toEqual({ allCustomers: true, groupIds: ["g-1", "g-2"], leadStatuses: ["new", "talking"], customerIds: ["c-9"], leadIds: [] });
    const view: MessageAudienceView = { ...EMPTY_AUDIENCE, groupIds: ["G-1"], groups: [{ id: "G-1", name: "אומן · טיסה לדוגמה" }] };
    expect(sameAudience(view, { ...EMPTY_AUDIENCE, groupIds: ["g-1"] })).toBe(true);
    expect(sameAudience({ ...EMPTY_AUDIENCE, leadIds: ["l-1"] }, EMPTY_AUDIENCE)).toBe(false);
  });

  it("knows an empty audience, and one that is a single trip or group alone", () => {
    expect(isEmptyAudience(EMPTY_AUDIENCE)).toBe(true);
    expect(isEmptyAudience({ ...EMPTY_AUDIENCE, leadStatuses: ["new"] })).toBe(false);
    expect(singleGroupId({ ...EMPTY_AUDIENCE, groupIds: ["g-1"] })).toBe("g-1");
    expect(singleGroupId({ ...EMPTY_AUDIENCE, groupIds: ["g-1", "g-2"] })).toBeNull();
    expect(singleGroupId({ ...EMPTY_AUDIENCE, groupIds: ["g-1"], leadIds: ["l-1"] })).toBeNull();
    expect(singleGroupId({ ...EMPTY_AUDIENCE, groupIds: ["g-1"], allCustomers: true })).toBeNull();
  });

  it("estimates the days at the daily limit", () => {
    expect(estimateSendDays(0, 250)).toBe(0);
    expect(estimateSendDays(250, 250)).toBe(1);
    expect(estimateSendDays(251, 250)).toBe(2);
    expect(estimateSendDays(10, 0)).toBe(10);
  });

  it("takes JPEG and PNG up to 5MB, MP4 and PDF up to 16MB, and nothing else", () => {
    expect(isMediaType("image/png")).toBe(true);
    expect(isMediaType("image/gif")).toBe(false);
    expect(isMediaType("toString")).toBe(false);
    expect(fileProblem({ type: "application/pdf", size: 16 * MB })).toBeNull();
    expect(fileProblem({ type: "image/jpeg", size: 5 * MB + 1 })).toBe("size");
    expect(fileProblem({ type: "video/mp4", size: 0 })).toBe("empty");
    expect(fileProblem({ type: "", size: 10 })).toBe("type");
  });

  it("greets a lead by the first word of the name that has a letter", () => {
    expect(firstWordName("  נועה  מזרחי ")).toBe("נועה");
    expect(firstWordName("123 דנה")).toBe("דנה");
    expect(firstWordName("050-1234567")).toBeNull();
  });

  it("puts a text into the ready template as the server does: one paragraph, at most three spaces in a row", () => {
    expect(readyText(" שורה ראשונה\r\nשורה שנייה\n\n\tשלישית ")).toBe("שורה ראשונה שורה שנייה שלישית");
    expect(readyText("רווח      ארוך")).toBe("רווח   ארוך");
    expect(readyText("\n \t ")).toBe("");
    expect(MESSAGE_TEXT_LIMIT).toBe(800);
  });
});
