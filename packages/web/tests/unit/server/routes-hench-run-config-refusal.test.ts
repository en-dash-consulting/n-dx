/**
 * A dashboard run that hench stops because n-dx's config changed since the
 * last run, after the run has started (a later task of a loop, or a write
 * that raced the start check), is recorded with a structured reason: the
 * broadcast execution state carries `configChanged: { paths }` beside the
 * error text, so the viewer can offer Accept changes (c5a4d4c3, decision D2).
 *
 * The spawned `ndx work` reports back only through its output, so the server
 * recognises the refusal by its stable code. The output below is hench's
 * handleCLIError rendering of it; hench's config-after-run test pins that
 * rendering from its side.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const mocks = vi.hoisted(() => ({ spawnManaged: vi.fn() }));
vi.mock("@n-dx/llm-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@n-dx/llm-client")>();
  return { ...actual, spawnManaged: mocks.spawnManaged };
});

import type { ServerContext } from "../../../src/server/types.js";
import {
  configChangedFromRunOutput,
  handleHenchRoute,
  resetHenchRouteStateForTests,
} from "../../../src/server/routes-hench.js";
import { startRouteTestServer, removeTestDir, type RouteTestServer } from "../../helpers/server-route-test-support.js";

const MESSAGE =
  "n-dx's own config changed after the last run ended, and no n-dx command made the change: .mcp.json, .claude/settings.local.json. " +
  "A process a run starts can outlive it and write there, so this run will not start on the change unreviewed.";
const REFUSAL_STDERR =
  `Error: [NDX_CLI_CONFIG_CHANGED_SINCE_RUN] ${MESSAGE}\n` +
  "Hint: Review .mcp.json, .claude/settings.local.json. If the change is yours, run again with --accept-config-changes, " +
  "or accept it without starting a run: ndx config accept . (or hench config accept .).\n";

describe("configChangedFromRunOutput", () => {
  it("reads the message and the paths after the stable code", () => {
    expect(configChangedFromRunOutput(`Task 1 completed.\n${REFUSAL_STDERR}`)).toEqual({
      message: MESSAGE,
      paths: [".mcp.json", ".claude/settings.local.json"],
    });
  });

  it("is null for any other failure, even one that mentions config", () => {
    expect(configChangedFromRunOutput("Error: [NDX_CLI_INVALID_CONFIGURATION] .n-dx.json changed: bad value\n")).toBeNull();
    expect(configChangedFromRunOutput("")).toBeNull();
  });
});

describe("a dashboard run stopped on changed config after it started", () => {
  let dir: string;
  let server: RouteTestServer;
  const frames: Array<Record<string, unknown>> = [];

  beforeEach(async () => {
    resetHenchRouteStateForTests();
    frames.length = 0;
    dir = realpathSync.native(await mkdtemp(join(tmpdir(), "web-run-config-refusal-")));
    await mkdir(join(dir, ".rex"), { recursive: true });
    await mkdir(join(dir, ".hench", "runs"), { recursive: true });
    await writeFile(
      join(dir, ".rex", "prd.json"),
      JSON.stringify({ schema: "rex/v1", title: "Test", items: [{ id: "task-1", title: "Task One", status: "pending", level: "task" }] }),
    );
    const ctx: ServerContext = { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir: join(dir, ".rex"), dev: false };
    const broadcast = (data: unknown) => { frames.push(data as Record<string, unknown>); };
    server = await startRouteTestServer((req, res) => Promise.resolve(handleHenchRoute(req, res, ctx, broadcast)));
  });

  afterEach(async () => {
    await server.close();
    await removeTestDir(dir);
  });

  const lastState = () => (frames.at(-1)?.state ?? {}) as Record<string, unknown>;

  it("is broadcast as failed with the paths and the full refusal as its error", async () => {
    mocks.spawnManaged.mockImplementation(() => ({
      done: Promise.resolve({ exitCode: 1, stdout: "Task one of the loop completed.\n", stderr: REFUSAL_STDERR }),
      kill: vi.fn(() => true),
      pid: 4242,
    }));
    const res = await fetch(`${server.baseUrl}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-1", mode: "loop" }),
    });
    expect(res.status).toBe(202);

    await vi.waitFor(() => expect(lastState().status).toBe("failed"), { timeout: 5_000 });
    expect(lastState().configChanged).toEqual({ paths: [".mcp.json", ".claude/settings.local.json"] });
    expect(lastState().error).toBe(MESSAGE);
  });

  it("carries no configChanged for another failure", async () => {
    mocks.spawnManaged.mockImplementation(() => ({
      done: Promise.resolve({ exitCode: 1, stdout: "", stderr: "Error: [NDX_CLI_AUTH_FAILED] bad key\n" }),
      kill: vi.fn(() => true),
      pid: 4242,
    }));
    await fetch(`${server.baseUrl}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-1" }),
    });
    await vi.waitFor(() => expect(lastState().status).toBe("failed"), { timeout: 5_000 });
    expect(lastState().configChanged).toBeUndefined();
  });
});
