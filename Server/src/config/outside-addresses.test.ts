import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The server's own code under src/: no tests, and not src/scripts, whose one-off commands are run by hand against the real services. */
function serverFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return path === join(SRC, "scripts") ? [] : serverFiles(path);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
  });
}

/** The files under src/ that write this address, as paths from src/ with forward slashes. */
const filesNaming = (address: string): string[] =>
  serverFiles(SRC)
    .filter((path) => readFileSync(path, "utf8").includes(address))
    .map((path) => relative(SRC, path).replaceAll("\\", "/"));

describe("outside services' addresses", () => {
  it.each([
    ["Instagram's Graph API", "https://graph.instagram.com"],
    ["Salestrail's Pull API", "https://standalone-api.salestrail.io"],
  ])(
    "%s is written once, as its setting's default, so the sandbox can point the setting at a stand-in",
    (_service, address) => {
      expect(filesNaming(address)).toEqual(["config/env.ts"]);
    },
  );
});
