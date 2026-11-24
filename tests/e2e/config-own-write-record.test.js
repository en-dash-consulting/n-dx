/**
 * `ndx config` is n-dx's own writer of n-dx's config: a save through it after
 * a run ended moves the run-end record forward, so the next `ndx work` does
 * not refuse to start on it (c5a4d4c3). A change someone else made first is
 * not laundered by a later save.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { DEFAULT_TIMEOUT } from "./e2e-helpers.js";

const CLI_PATH = join(import.meta.dirname, "../../packages/core/cli.js");
const LLM_CLIENT = pathToFileURL(join(import.meta.dirname, "../../packages/llm-client/dist/public.js")).href;
const PATHS = [".n-dx.json", ".n-dx.local.json", ".mcp.json"];

let dir;
let record;

function ndxConfig(...args) {
  return spawnSync(process.execPath, [CLI_PATH, "config", ...args, dir], {
    encoding: "utf-8",
    timeout: DEFAULT_TIMEOUT,
    env: { ...process.env, NO_COLOR: "1" },
  });
}

beforeEach(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-config-own-write-")));
  mkdirSync(join(dir, ".hench"));
  writeFileSync(join(dir, ".hench", "config.json"), JSON.stringify({ schema: "hench/v1" }));
  writeFileSync(join(dir, ".n-dx.json"), "{}\n");
  record = await import(LLM_CLIENT);
  // What the last run left.
  record.recordProtectedConfig(dir, PATHS);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("ndx config after a run ended", () => {
  it("is not flagged at the next run start", () => {
    const res = ndxConfig("web.port", "4123");
    expect(res.status, res.stderr).toBe(0);
    expect(record.protectedConfigChangedSinceRun(dir)).toEqual([]);
  }, DEFAULT_TIMEOUT);

  it("does not launder a change someone else made to the file first", () => {
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "codex" } }));
    const res = ndxConfig("web.port", "4123");
    expect(res.status, res.stderr).toBe(0);
    expect(record.protectedConfigChangedSinceRun(dir)).toEqual([".n-dx.json"]);
  }, DEFAULT_TIMEOUT);
});
