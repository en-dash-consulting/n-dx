import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const plist = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "..", "build", "entitlements.mac.plist"),
  "utf8",
);

/** Keys in the plist's top-level dict, with comments removed. */
function grantedKeys(xml: string): string[] {
  const body = xml.replace(/<!--[\s\S]*?-->/g, "");
  return [...body.matchAll(/<key>([^<]+)<\/key>\s*<(true|false)\/>/g)].map((m) => `${m[1]}=${m[2]}`);
}

describe("mac entitlements", () => {
  it("grants only allow-jit", () => {
    expect(grantedKeys(plist)).toEqual(["com.apple.security.cs.allow-jit=true"]);
  });
});
