import { describe, expect, it } from "vitest";
import { addLastMessage, formatLastMessages, MAX_LAST_MESSAGES, parseLastMessages } from "./last-messages.js";

describe("last messages", () => {
  it("keeps the newest first and at most 3", () => {
    let text = addLastMessage(null, "שלום");
    text = addLastMessage(text, "כמה עולה?");
    text = addLastMessage(text, "תודה");
    text = addLastMessage(text, "עוד שאלה");
    expect(text).toBe("הודעה 1: עוד שאלה\nהודעה 2: תודה\nהודעה 3: כמה עולה?");
    expect(MAX_LAST_MESSAGES).toBe(3);
  });

  it("reads and writes the leads' existing format", () => {
    expect(parseLastMessages("הודעה 1: second message\nהודעה 2: hello")).toEqual(["second message", "hello"]);
    expect(parseLastMessages("")).toEqual([]);
    expect(parseLastMessages("free text")).toEqual([]);
    expect(formatLastMessages(["a", "b", "c", "d"])).toBe("הודעה 1: a\nהודעה 2: b\nהודעה 3: c");
  });

  it("keeps a message with line breaks on one line", () => {
    expect(addLastMessage("הודעה 1: hello", "line one\nline two")).toBe("הודעה 1: line one line two\nהודעה 2: hello");
  });
});
