/**
 * A dashboard settings save made while a run holds n-dx's config is applied
 * after the run instead of being reverted by its backstop, and the deferral
 * gives an agent no way to get a write accepted (b3d2d62d).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { holdConfigForRun, protectedConfigChangedSinceRun, recordProtectedConfig } from "@n-dx/llm-client";
import { applyDeferredConfigWrites, pendingConfigWrites } from "../../../src/server/config-write-gate.js";
import { writeNdxConfig } from "../../../src/server/ndx-config-file.js";
import { updateLocalConfigBlock } from "../../../src/server/local-config-write.js";

const PATHS = [".n-dx.json", ".n-dx.local.json", ".mcp.json"];

let dir: string;

function shared(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, ".n-dx.json"), "utf-8"));
}

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "web-config-gate-")));
  mkdirSync(join(dir, ".hench"));
  writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ web: { port: 3117 } }));
  recordProtectedConfig(dir, PATHS);
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  applyDeferredConfigWrites();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("a settings save while a run holds the config", () => {
  it("is not written during the run, and is applied, unflagged, once the run lets go", () => {
    const release = holdConfigForRun(dir);
    writeNdxConfig(dir, { web: { port: 3117 }, cli: { timeoutMs: 5000 } });

    expect(shared()).toEqual({ web: { port: 3117 } });
    expect(pendingConfigWrites(dir)).toBe(1);
    expect(applyDeferredConfigWrites()).toBe(0);

    // The run ends: its record is written, then its hold goes.
    recordProtectedConfig(dir, PATHS);
    release();
    expect(applyDeferredConfigWrites()).toBe(1);
    expect(shared()).toEqual({ web: { port: 3117 }, cli: { timeoutMs: 5000 } });
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("is redone against the file the run left, so two saves do not overwrite each other", () => {
    const release = holdConfigForRun(dir);
    writeNdxConfig(dir, { web: { port: 3117 }, cli: { timeoutMs: 5000 } });
    writeNdxConfig(dir, { web: { port: 4000 } });
    updateLocalConfigBlock(dir, "connections", () => ({ github: { kind: "github" } }));
    release();
    expect(applyDeferredConfigWrites()).toBe(3);
    expect(shared()).toEqual({ web: { port: 4000 }, cli: { timeoutMs: 5000 } });
    expect(JSON.parse(readFileSync(join(dir, ".n-dx.local.json"), "utf-8"))).toEqual({
      connections: { github: { kind: "github" } },
    });
  });
});

describe("the deferral path gives an agent nothing", () => {
  it("a hold whose process has exited defers nothing", () => {
    mkdirSync(join(dir, ".hench", "locks"), { recursive: true });
    // A pid no live process has: the hold of a killed run, or a forgery naming nobody.
    writeFileSync(join(dir, ".hench", "locks", "config-run-999999.json"), JSON.stringify({ pid: 999999, startedAt: "x" }));
    writeNdxConfig(dir, { web: { port: 5000 } });
    expect(pendingConfigWrites(dir)).toBe(0);
    expect(shared()).toEqual({ web: { port: 5000 } });
  });

  it("a write that lands while a save waits stays flagged after the save is applied", () => {
    const release = holdConfigForRun(dir);
    writeNdxConfig(dir, { web: { port: 3117 }, cli: { timeoutMs: 5000 } });
    release();
    // Written by something other than n-dx after the run's record.
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ web: { port: 3117 }, llm: { vendor: "codex" } }));
    applyDeferredConfigWrites();
    expect(shared()).toEqual({ web: { port: 3117 }, llm: { vendor: "codex" }, cli: { timeoutMs: 5000 } });
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".n-dx.json"]);
  });
});
