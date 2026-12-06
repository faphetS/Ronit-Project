import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { fileKeyFromBase64, openFile, sealFile } from "./file-box.js";

const key = randomBytes(32);
const photo = Buffer.from("a passport photo's bytes");

describe("file-box", () => {
  it("opens what it sealed, and the sealed bytes don't hold the photo", () => {
    const sealed = sealFile(photo, key, "intake-1");
    expect(sealed.includes(photo)).toBe(false);
    expect(openFile(sealed, key, "intake-1")).toEqual(photo);
  });

  it("uses a new IV every time", () => {
    expect(sealFile(photo, key, "intake-1").equals(sealFile(photo, key, "intake-1"))).toBe(false);
  });

  it("refuses another key, another intake, a changed file, or a file it never sealed", () => {
    const sealed = sealFile(photo, key, "intake-1");
    expect(() => openFile(sealed, randomBytes(32), "intake-1")).toThrow();
    expect(() => openFile(sealed, key, "intake-2")).toThrow();
    const changed = Buffer.from(sealed);
    changed[changed.length - 1] ^= 1;
    expect(() => openFile(changed, key, "intake-1")).toThrow();
    expect(() => openFile(photo, key, "intake-1")).toThrow("Not a sealed passport file");
  });

  it("takes only a 32-byte key", () => {
    expect(fileKeyFromBase64(key.toString("base64"))).toEqual(key);
    expect(() => fileKeyFromBase64(randomBytes(16).toString("base64"))).toThrow("32 bytes");
  });
});
