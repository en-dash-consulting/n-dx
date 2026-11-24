/**
 * The dashboard's settings saves are n-dx's own writes to n-dx's config: a
 * save after a run ended moves the run-end record forward, so the next
 * `ndx work` does not refuse to start on it (c5a4d4c3).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { protectedConfigChangedSinceRun, recordProtectedConfig } from "@n-dx/llm-client";
import { writeNdxConfig } from "../../../src/server/ndx-config-file.js";
import { updateLocalConfigBlock } from "../../../src/server/local-config-write.js";
import { writeWebValues } from "../../../src/server/sidecar/web-config.js";

const PATHS = [".n-dx.json", ".n-dx.local.json", ".mcp.json"];

let dir: string;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "web-config-own-write-")));
  mkdirSync(join(dir, ".hench"));
  writeFileSync(join(dir, ".n-dx.json"), "{}\n");
  recordProtectedConfig(dir, PATHS);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("a dashboard settings save after a run ended", () => {
  it("to the shared config is not flagged at the next run start", () => {
    writeNdxConfig(dir, { cli: { timeoutMs: 1000 } });
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("to the local config is not flagged at the next run start", () => {
    updateLocalConfigBlock(dir, "connections", () => ({ github: { kind: "github" } }));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("from the Sidecar settings is not flagged at the next run start", () => {
    writeWebValues(dir, [{ path: ["sidecar", "enabled"], value: true, local: false }]);
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("does not launder a write that landed before it", () => {
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "codex" } }));
    writeNdxConfig(dir, { llm: { vendor: "codex" }, cli: {} });
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".n-dx.json"]);
  });
});
