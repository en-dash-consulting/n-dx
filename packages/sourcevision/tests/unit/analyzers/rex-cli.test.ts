import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveRexCli } from "../../../src/analyzers/rex-cli.js";

// Every input is injected: no file is read and nothing is resolved for real.
const ROOT = join("/", "install", "node_modules", "@n-dx");
const MODULE_URL = pathToFileURL(join(ROOT, "sourcevision", "dist", "analyzers", "rex-cli.js")).href;
const SIBLING = join(ROOT, "rex", "dist", "cli", "index.js");

function lookup(existing: string[], extra: Parameters<typeof resolveRexCli>[0] = {}) {
  return resolveRexCli({
    moduleUrl: MODULE_URL,
    env: {},
    exists: (path) => existing.includes(path),
    resolveFrom: () => null,
    ...extra,
  });
}

describe("resolveRexCli", () => {
  it("prefers the rex beside this package", () => {
    const resolved = join("/", "elsewhere", "rex.js");
    expect(lookup([SIBLING, resolved], { resolveFrom: () => resolved })).toBe(SIBLING);
  });

  it("falls back to module resolution from this package", () => {
    const resolved = join("/", "hoisted", "rex", "dist", "cli", "index.js");
    const asked: [string, string][] = [];
    const result = lookup([resolved], {
      resolveFrom: (from, specifier) => {
        asked.push([from, specifier]);
        return resolved;
      },
    });
    expect(result).toBe(resolved);
    expect(asked[0][1]).toBe("@n-dx/rex/dist/cli/index.js");
  });

  it("falls back to the rex of the ndx that launched the run", () => {
    const ndxCli = join("/", "store", "@n-dx", "core", "cli.js");
    const coreRex = join("/", "store", "@n-dx", "rex", "dist", "cli", "index.js");
    expect(lookup([coreRex], { env: { NDX_CLI_PATH: ndxCli } })).toBe(coreRex);
  });

  it("returns null rather than anything on PATH when this install has no rex", () => {
    expect(lookup([], { env: { PATH: join("/", "decoy", "bin") } })).toBeNull();
  });
});
