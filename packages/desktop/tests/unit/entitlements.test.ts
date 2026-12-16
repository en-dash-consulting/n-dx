import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const build = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "build");
const plist = readFileSync(join(build, "entitlements.mac.plist"), "utf8");
const ndxPlist = readFileSync(join(build, "entitlements.ndx.plist"), "utf8");

/** The XML with every comment removed. Throws on an unclosed comment. */
function stripComments(xml: string): string {
  let out = "";
  let pos = 0;
  for (;;) {
    const open = xml.indexOf("<!--", pos);
    if (open === -1) return out + xml.slice(pos);
    const close = xml.indexOf("-->", open + 4);
    if (close === -1) throw new Error(`unclosed comment at offset ${open}`);
    out += xml.slice(pos, open);
    pos = close + 3;
  }
}

/** The name of the first tag at or after `from`, e.g. "true" for `<true/>`. */
function nextTagName(xml: string, from: number): string {
  const lt = xml.indexOf("<", from);
  if (lt === -1) throw new Error(`no tag after offset ${from}`);
  let end = lt + 1;
  while (end < xml.length && /[a-z]/i.test(xml[end])) end++;
  return xml.slice(lt + 1, end);
}

/**
 * Every `<key>` in the plist (comments removed), paired with the tag that
 * holds its value: `key=true`, `key=false`, `key=array`, `key=string`, ...
 * Any value type is listed, so an added entitlement always shows up.
 */
function grantedKeys(xml: string): string[] {
  const body = stripComments(xml);
  const keys: string[] = [];
  let pos = 0;
  for (;;) {
    const start = body.indexOf("<key>", pos);
    if (start === -1) return keys;
    const nameStart = start + "<key>".length;
    const nameEnd = body.indexOf("</key>", nameStart);
    if (nameEnd === -1) throw new Error(`unclosed <key> at offset ${start}`);
    const name = body.slice(nameStart, nameEnd);
    const tag = nextTagName(body, nameEnd + "</key>".length);
    keys.push(`${name}=${tag}`);
    pos = nameEnd;
  }
}

describe("mac entitlements", () => {
  it("grants only allow-jit", () => {
    expect(grantedKeys(plist)).toEqual(["com.apple.security.cs.allow-jit=true"]);
  });

  it("grants the built-in ndx allow-jit and allow-unsigned-executable-memory, which x64 Node needs, and nothing else", () => {
    expect(grantedKeys(ndxPlist)).toEqual([
      "com.apple.security.cs.allow-jit=true",
      "com.apple.security.cs.allow-unsigned-executable-memory=true",
    ]);
  });

  it("ignores a key inside a comment", () => {
    const xml = "<dict><!-- <key>a.b</key><true/> --></dict>";
    expect(grantedKeys(xml)).toEqual([]);
  });

  it("throws on an unclosed comment", () => {
    expect(() => grantedKeys("<dict><!-- <key>a.b</key><true/>")).toThrow(/unclosed comment/);
  });

  it("reports an array-valued key", () => {
    const xml =
      "<dict><key>com.apple.security.files.user-selected.read-only</key><array><string>x</string></array></dict>";
    expect(grantedKeys(xml)).toEqual(["com.apple.security.files.user-selected.read-only=array"]);
  });
});
