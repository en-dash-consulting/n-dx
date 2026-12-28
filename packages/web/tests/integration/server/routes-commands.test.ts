/**
 * Unit tests for the /api/commands/* triggers.
 *
 * Recommend regression: `rex recommend --format=json` emits a JSON *array*.
 * The handler used to do `{ ok: true, ...parsed }`, which spread the array
 * into numeric object keys and dropped the count — so the dashboard's
 * "Refresh Recommendations" button could not read the result. It is now an
 * async job and `status.report` must carry the array intact.
 */

import { describe, it, expect, beforeEach, afterEach, vi, onTestFinished } from "vitest";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Server } from "node:http";

// Mock the CLI exec so the route returns controlled stdout without spawning rex.
// `vi.hoisted` makes the mocks available inside the hoisted vi.mock factory.
const { execMock, spawnManagedMock } = vi.hoisted(() => ({
  execMock: vi.fn(),
  spawnManagedMock: vi.fn(),
}));
vi.mock("@n-dx/llm-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@n-dx/llm-client")>();
  return { ...actual, exec: execMock, spawnManaged: spawnManagedMock };
});

import type { ServerContext } from "../../../src/server/types.js";
import {
  handleCommandsRoute,
  invalidateAuthCheckCache,
  invalidateCommandEffectsCache,
  startSidecarCommand,
} from "../../../src/server/routes-commands.js";
import { handleLlmRoute } from "../../../src/server/routes-llm.js";
import { startRouteTestServer, closeRouteTestServer } from "../../helpers/server-route-test-support.js";

// ── spawnManaged mock helpers ─────────────────────────────────────────

interface ManagedResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

interface ManagedSpawnOpts {
  onStdout?: (chunk: string) => void;
}

/**
 * Configure spawnManagedMock to return a child whose completion the test
 * controls. Returns:
 *  - `finish(result)` — resolve the child's `done` promise
 *  - `emit(chunk)`    — stream a stdout chunk through the caller's onStdout
 *  - `kill`           — the handle's kill mock (spied for stop tests)
 */
function stubManagedChild(opts?: { killFinishes?: ManagedResult }) {
  let finish!: (r: ManagedResult) => void;
  const done = new Promise<ManagedResult>((resolve) => { finish = resolve; });
  let onStdout: ((chunk: string) => void) | undefined;
  const kill = vi.fn(() => {
    if (opts?.killFinishes) finish(opts.killFinishes);
    return true;
  });
  spawnManagedMock.mockImplementation(
    (_bin: string, _args: string[], spawnOpts: ManagedSpawnOpts) => {
      onStdout = spawnOpts.onStdout;
      return { done, kill, pid: 4242 };
    },
  );
  return {
    finish,
    emit: (chunk: string) => onStdout?.(chunk),
    kill,
  };
}

/** Configure spawnManagedMock to finish immediately with `result`. */
function stubManagedRun(result: Partial<ManagedResult>) {
  const full: ManagedResult = { exitCode: 0, stdout: "", stderr: "", ...result };
  spawnManagedMock.mockImplementation(
    (_bin: string, _args: string[], spawnOpts: ManagedSpawnOpts) => {
      if (full.stdout) spawnOpts.onStdout?.(full.stdout);
      return { done: Promise.resolve(full), kill: vi.fn(() => true), pid: 4242 };
    },
  );
}

describe("commands route — init (setup wizard)", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    execMock.mockReset();
    spawnManagedMock.mockReset();
    // `git --version` — the preflight's availability probe.
    execMock.mockResolvedValue({ stdout: "git version 2.45.0", stderr: "", exitCode: 0, error: null, launched: true });
    tmpDir = await mkdtemp(join(tmpdir(), "commands-init-"));
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer((req, res) =>
      handleCommandsRoute(req, res, ctx),
    );
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  function postInit(body: Record<string, unknown>) {
    return fetch(`http://127.0.0.1:${port}/api/commands/init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function waitForInit(): Promise<Record<string, unknown>> {
    for (let i = 0; i < 50; i++) {
      const res = await fetch(`http://127.0.0.1:${port}/api/commands/init/status`);
      const body = (await res.json()) as Record<string, unknown>;
      if (!body.running && body.finishedAt) return body;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("init did not finish");
  }

  function initArgs(): string[] {
    return spawnManagedMock.mock.calls[0][1] as string[];
  }

  it("forwards --git when the wizard asked for a repository", async () => {
    stubManagedRun({ stdout: "n-dx initialized" });
    expect((await postInit({ provider: "claude", git: true })).status).toBe(202);
    await waitForInit();

    expect(initArgs()).toContain("--git");
    expect(initArgs()).not.toContain("--no-git");
  });

  it("forwards --no-git when the wizard declined", async () => {
    stubManagedRun({ stdout: "n-dx initialized" });
    await postInit({ provider: "claude", git: false });
    await waitForInit();

    expect(initArgs()).toContain("--no-git");
    expect(initArgs()).not.toContain("--git");
  });

  it("sends no git flag when the wizard never asked the question", async () => {
    stubManagedRun({ stdout: "n-dx initialized" });
    await postInit({ provider: "claude" });
    await waitForInit();

    expect(initArgs()).not.toContain("--git");
    expect(initArgs()).not.toContain("--no-git");
  });

  it("confirms the repository on disk rather than from the exit code", async () => {
    // `ndx init` exits 0 with a warning when `git init` fails, so a status of
    // "created" taken from the exit code would be a lie.
    stubManagedRun({ stdout: "n-dx initialized" });
    await postInit({ provider: "claude", git: true });
    const failed = await waitForInit();
    expect(failed.gitRequested).toBe(true);
    expect(failed.gitInitialized).toBe(false);

    await mkdir(join(tmpDir, ".git"), { recursive: true });
    spawnManagedMock.mockClear();
    stubManagedRun({ stdout: "n-dx initialized" });
    await postInit({ provider: "claude", git: true });
    const created = await waitForInit();
    expect(created.gitInitialized).toBe(true);
  });

  const KEY = "AIza-placeholder-key";
  const storeCall = () =>
    execMock.mock.calls.find((c) => (c[1] as string[]).includes("credentials.google"));

  it("stores a Google key on stdin, never on argv", async () => {
    stubManagedRun({ stdout: "n-dx initialized" });
    await postInit({ provider: "google", googleApiKey: KEY });
    await waitForInit();

    const call = storeCall();
    expect(call).toBeDefined();
    expect(call![1]).toEqual(expect.arrayContaining(["config", "credentials.google", "--stdin"]));
    expect((call![2] as { input?: string }).input).toBe(KEY);
    for (const [, args] of [...execMock.mock.calls, ...spawnManagedMock.mock.calls]) {
      expect((args as string[]).join(" ")).not.toContain(KEY);
    }
  });

  /** Answer the store command with `store`; everything else as the git probe. */
  function stubStore(store: () => Promise<Record<string, unknown>>) {
    execMock.mockImplementation(async (_bin: string, args: string[]) => {
      if (args.includes("credentials.google")) return store();
      return { stdout: "git version 2.45.0", stderr: "", exitCode: 0, error: null, launched: true };
    });
  }

  it("reports a store that exits non-zero, without the key", async () => {
    // `exec` resolves on a failing exit — only the exit code says the key was lost.
    stubManagedRun({ stdout: "n-dx initialized" });
    stubStore(async () => ({
      stdout: "",
      stderr: `Error: credential store is locked (refusing to write ${KEY})\n`,
      exitCode: 1,
      error: null,
      launched: true,
    }));
    await postInit({ provider: "google", googleApiKey: KEY });
    const status = await waitForInit();

    expect(status.error).toBeNull();
    const warning = status.credentialWarning as string;
    expect(warning).toContain("not stored");
    expect(warning).toContain("ndx config credentials.google");
    expect(warning).toContain("credential store is locked");
    expect(JSON.stringify(status)).not.toContain(KEY);
  });

  it("reports a store command that could not run", async () => {
    stubManagedRun({ stdout: "n-dx initialized" });
    stubStore(async () => { throw new Error("store unavailable"); });
    await postInit({ provider: "google", googleApiKey: KEY });
    const status = await waitForInit();

    expect(status.error).toBeNull();
    expect(status.credentialWarning).toContain("not stored");
    expect(status.credentialWarning).toContain("store unavailable");
  });

  it("reports nothing when the key is stored", async () => {
    stubManagedRun({ stdout: "n-dx initialized" });
    await postInit({ provider: "google", googleApiKey: KEY });
    const status = await waitForInit();
    expect(status.error).toBeNull();
    expect(status.credentialWarning).toBeNull();
  });

  it("runs no store command when no Google key was entered", async () => {
    stubManagedRun({ stdout: "n-dx initialized" });
    await postInit({ provider: "google" });
    await waitForInit();
    expect(storeCall()).toBeUndefined();
  });

  it("leaves gitInitialized null when no repository was requested", async () => {
    stubManagedRun({ stdout: "n-dx initialized" });
    await postInit({ provider: "claude", git: false });
    const status = await waitForInit();
    expect(status.gitRequested).toBe(false);
    expect(status.gitInitialized).toBeNull();
  });

  it("preflight reports a plain folder as not a repository, with git available", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/init/preflight`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.isRepo).toBe(false);
    expect(body.gitAvailable).toBe(true);
  });

  it("preflight reports a folder inside a repository as isRepo", async () => {
    await mkdir(join(tmpDir, ".git"), { recursive: true });
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/init/preflight`);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.isRepo).toBe(true);
  });

  it("preflight reports git unavailable when the binary never launched", async () => {
    execMock.mockResolvedValue({ stdout: "", stderr: "", exitCode: 1, error: new Error("ENOENT"), launched: false });
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/init/preflight`);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.gitAvailable).toBe(false);
  });
});

const RECOMMENDATIONS = [
  { id: "a", title: "Rec A", level: "feature", priority: "high", source: "sourcevision" },
  { id: "b", title: "Rec B", level: "task", priority: "medium", source: "sourcevision" },
  { id: "c", title: "Rec C", level: "task", priority: "low", source: "sourcevision" },
];

describe("commands route — recommend", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    execMock.mockReset();
    spawnManagedMock.mockReset();
    tmpDir = await mkdtemp(join(tmpdir(), "commands-route-"));
    await mkdir(join(tmpDir, ".rex"), { recursive: true });
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer((req, res) =>
      handleCommandsRoute(req, res, ctx),
    );
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  function postRecommend() {
    return fetch(`http://127.0.0.1:${port}/api/commands/recommend`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
  }

  async function waitForFinish(): Promise<Record<string, unknown>> {
    for (let i = 0; i < 50; i++) {
      const res = await fetch(`http://127.0.0.1:${port}/api/commands/recommend/status`);
      const body = (await res.json()) as Record<string, unknown>;
      if (!body.running) return body;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("recommend did not finish");
  }

  it("runs asynchronously and reports recommendations as an array", async () => {
    stubManagedRun({ stdout: JSON.stringify(RECOMMENDATIONS) });

    const res = await postRecommend();
    expect(res.status).toBe(202);
    expect((await res.json()).ok).toBe(true);

    const status = await waitForFinish();
    expect(status.error).toBeNull();
    // The array must survive as an array — not be mangled into numeric keys.
    expect(Array.isArray(status.report)).toBe(true);
    expect(status.report).toHaveLength(3);
    expect((status as Record<string, unknown>)["0"]).toBeUndefined();

    const args = spawnManagedMock.mock.calls[0][1] as string[];
    expect(args).toContain("recommend");
    expect(args).toContain("--format=json");
    expect(args).toContain("--actionable-only");
  });

  it("reports an empty array when there are no recommendations", async () => {
    stubManagedRun({ stdout: "[]" });
    await postRecommend();
    const status = await waitForFinish();
    expect(status.report).toEqual([]);
  });

  it("falls back to raw output when stdout is not JSON", async () => {
    stubManagedRun({ stdout: "plain text summary, not json" });
    await postRecommend();
    const status = await waitForFinish();
    expect(status.report).toBeNull();
    expect(String(status.output)).toContain("plain text summary");
  });

  it("rejects a concurrent run with 409", async () => {
    const child = stubManagedChild();
    expect((await postRecommend()).status).toBe(202);
    expect((await postRecommend()).status).toBe(409);
    child.finish({ exitCode: 0, stdout: "[]", stderr: "" });
    await waitForFinish();
  });

  it("stops the running pass and records it as stopped, not failed", async () => {
    const child = stubManagedChild({
      killFinishes: { exitCode: null, stdout: "", stderr: "" },
    });
    expect((await postRecommend()).status).toBe(202);

    const stop = await fetch(`http://127.0.0.1:${port}/api/commands/recommend/stop`, { method: "POST" });
    expect(stop.status).toBe(200);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    const status = await waitForFinish();
    expect(status.stopped).toBe(true);
    expect(status.error).toBeNull();
  });

  it("409s when asked to stop with nothing running", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/recommend/stop`, { method: "POST" });
    expect(res.status).toBe(409);
  });
});

describe("commands route — refresh (live-server data refresh)", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    execMock.mockReset();
    spawnManagedMock.mockReset();
    tmpDir = await mkdtemp(join(tmpdir(), "commands-refresh-"));
    await mkdir(join(tmpDir, ".sourcevision"), { recursive: true });
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer((req, res) =>
      handleCommandsRoute(req, res, ctx),
    );
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  /** Poll the status endpoint until running=false (bounded). */
  async function waitForFinish(): Promise<Record<string, unknown>> {
    for (let i = 0; i < 50; i++) {
      const res = await fetch(`http://127.0.0.1:${port}/api/commands/refresh/status`);
      const body = (await res.json()) as Record<string, unknown>;
      if (!body.running) return body;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("refresh did not finish");
  }

  it("returns 202 and spawns ndx refresh with --data-only --live-server", async () => {
    stubManagedRun({ stdout: "[refresh] starting — 2 steps planned\n[refresh] complete" });

    const res = await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.ok).toBe(true);

    await waitForFinish();
    expect(spawnManagedMock).toHaveBeenCalledTimes(1);
    const args = spawnManagedMock.mock.calls[0][1] as string[];
    expect(args).toContain("refresh");
    expect(args).toContain("--data-only");
    expect(args).toContain("--live-server");
    expect(args).not.toContain("--fast");
    // `ndx refresh` watches the server, so a server killed outright takes its tree down.
    expect(spawnManagedMock.mock.calls[0][2]).toMatchObject({ parentWatch: true });
  });

  it("forwards fast mode as --fast", async () => {
    stubManagedRun({ stdout: "[refresh] ok" });

    await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fast: true }),
    });
    await waitForFinish();
    const args = spawnManagedMock.mock.calls[0][1] as string[];
    expect(args).toContain("--fast");
  });

  it("rejects a concurrent refresh with 409 while one is running", async () => {
    const child = stubManagedChild();

    const first = await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(first.status).toBe(202);

    const second = await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(second.status).toBe(409);

    child.finish({ exitCode: 0, stdout: "[refresh] done", stderr: "" });
    await waitForFinish();
  });

  it("status endpoint exposes phases parsed from [refresh] output", async () => {
    stubManagedRun({
      stdout: [
        "[refresh] starting — 2 steps planned",
        "[refresh] state snapshot captured (3 files)",
        "some delegated tool output",
        "[refresh] complete",
      ].join("\n"),
    });

    await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const status = await waitForFinish();
    expect(status.error).toBeNull();
    expect(status.phases).toEqual([
      "starting — 2 steps planned",
      "state snapshot captured (3 files)",
      "complete",
    ]);
    expect(status.finishedAt).toBeTruthy();
  });

  it("streams phases and output into status while the run is still going", async () => {
    // Regression: the buffered exec() only surfaced output after exit, so
    // the RefreshPanel's live phase list was always empty during a run.
    const child = stubManagedChild();

    await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    child.emit("[refresh] starting — 2 steps planned\n");
    child.emit("[refresh] state snapshot captured (3 files)\npartial li");

    const live = await (await fetch(`http://127.0.0.1:${port}/api/commands/refresh/status`)).json();
    expect(live.running).toBe(true);
    expect(live.phases).toEqual([
      "starting — 2 steps planned",
      "state snapshot captured (3 files)",
    ]);
    expect(live.output).toContain("starting — 2 steps planned");

    child.finish({
      exitCode: 0,
      stdout: "[refresh] starting — 2 steps planned\n[refresh] state snapshot captured (3 files)\npartial line ok\n[refresh] complete",
      stderr: "",
    });
    const done = await waitForFinish();
    expect(done.phases).toHaveLength(3);
  });

  it("parses phases from ANSI-colored output", async () => {
    // cli.js colorizes when FORCE_COLOR is set (the child inherits the
    // server's env), emitting \x1b[36m[refresh]\x1b[39m …. The strip regex
    // must consume the escape byte too — dropping only "[36m" leaves a bare
    // \x1b before "[refresh]" and every startsWith("[refresh]") check fails.
    stubManagedRun({
      stdout: [
        "\x1b[36m[refresh]\x1b[39m \x1b[1mdata\x1b[22m -> starting — 2 steps planned",
        "\x1b[36m[refresh]\x1b[39m complete",
      ].join("\n"),
    });

    await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const status = await waitForFinish();
    expect(status.phases).toEqual([
      "data -> starting — 2 steps planned",
      "complete",
    ]);
  });

  it("captures a failure into status.error", async () => {
    stubManagedRun({ exitCode: 1, stderr: "refresh exploded" });

    await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const status = await waitForFinish();
    expect(String(status.error)).toContain("refresh exploded");
  });

  it("stops the running refresh and releases the .sourcevision writer lock", async () => {
    const child = stubManagedChild({
      killFinishes: { exitCode: null, stdout: "", stderr: "" },
    });
    await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    const stop = await fetch(`http://127.0.0.1:${port}/api/commands/refresh/stop`, { method: "POST" });
    expect(stop.status).toBe(200);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    const status = await waitForFinish();
    expect(status.stopped).toBe(true);
    expect(status.error).toBeNull();

    // A stop that leaked the shared writer lock would refuse every later
    // .sourcevision writer with a 409 for the life of the server.
    stubManagedRun({ stdout: "[refresh] ok" });
    const again = await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(again.status).toBe(202);
    await waitForFinish();
  });

  it("409s when asked to stop a refresh that is not running", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/refresh/stop`, { method: "POST" });
    expect(res.status).toBe(409);
  });
});

describe("commands route — shared .sourcevision write lock", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    execMock.mockReset();
    spawnManagedMock.mockReset();
    tmpDir = await mkdtemp(join(tmpdir(), "commands-svlock-"));
    await mkdir(join(tmpDir, ".sourcevision"), { recursive: true });
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer((req, res) =>
      handleCommandsRoute(req, res, ctx),
    );
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  function post(path: string, body: unknown = {}) {
    return fetch(`http://127.0.0.1:${port}/api/commands/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function waitForFinish(path: string): Promise<void> {
    for (let i = 0; i < 50; i++) {
      const res = await fetch(`http://127.0.0.1:${port}/api/commands/${path}/status`);
      if (!((await res.json()) as { running: boolean }).running) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`${path} did not finish`);
  }

  // sv-analyze --full, refresh --data-only, and ndx ci all write
  // .sourcevision/ — the CLAUDE.md concurrency contract forbids running any
  // two of them at once, and dashboard buttons made that one click away.

  it("rejects refresh while a full analysis runs, naming the in-flight job", async () => {
    const child = stubManagedChild();
    expect((await post("sv-analyze", { full: true })).status).toBe(202);

    const res = await post("refresh", {});
    expect(res.status).toBe(409);
    const body = await res.json() as { error: string; runningJob: string };
    expect(body.error).toContain("full analysis");
    expect(body.runningJob).toBe("full analysis");

    child.finish({ exitCode: 0, stdout: "", stderr: "" });
    await waitForFinish("sv-analyze");
  });

  it("rejects ci while a refresh runs, naming the in-flight job", async () => {
    const child = stubManagedChild();
    expect((await post("refresh", {})).status).toBe(202);

    const res = await post("ci", {});
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("refresh");

    child.finish({ exitCode: 0, stdout: "", stderr: "" });
    await waitForFinish("refresh");
  });

  it("rejects a quick analysis while a full run is in flight", async () => {
    const child = stubManagedChild();
    expect((await post("sv-analyze", { full: true })).status).toBe(202);

    const res = await post("sv-analyze", { lite: true });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("full analysis");
    expect(execMock).not.toHaveBeenCalled();

    child.finish({ exitCode: 0, stdout: "", stderr: "" });
    await waitForFinish("sv-analyze");
  });

  it("a quick analysis holds the lock against other writers", async () => {
    let release!: (r: { stdout: string; stderr: string; error: null }) => void;
    execMock.mockImplementation(() => new Promise((resolve) => { release = resolve; }));

    const quick = post("sv-analyze", { lite: true });
    // Let the quick handler reach the exec call and take the lock.
    await new Promise((r) => setTimeout(r, 20));

    const res = await post("refresh", {});
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("quick analysis");

    release({ stdout: "ok", stderr: "", error: null });
    expect((await quick).status).toBe(200);
  });

  it("releases the lock when the job finishes, including failures", async () => {
    stubManagedRun({ exitCode: 1, stderr: "boom" });
    await post("sv-analyze", { full: true });
    await waitForFinish("sv-analyze");

    stubManagedRun({ stdout: "[refresh] ok" });
    expect((await post("refresh", {})).status).toBe(202);
    await waitForFinish("refresh");
  });

  describe("Sidecar commands", () => {
    // What `ndx help --effects --format=json` declares: analyze writes .sourcevision/, status writes nothing.
    beforeEach(() => {
      invalidateCommandEffectsCache();
      const declared = (command: string, writes: Array<{ path: string; what: string }>) =>
        ({ command, summary: "", reads: [], writes, llm: [], network: [], duration: "", next: "" });
      execMock.mockResolvedValue({
        stdout: JSON.stringify({ effects: {
          analyze: declared("analyze", [{ path: "{sourcevision}/", what: "analysis" }]),
          status: declared("status", []),
        } }),
        stderr: "",
        exitCode: 0,
        error: null,
        started: true,
      });
    });

    it("refuses a Sidecar ndx analyze while sv-analyze holds the lock, naming the holder", async () => {
      const child = stubManagedChild();
      expect((await post("sv-analyze", { full: true })).status).toBe(202);

      const started = await startSidecarCommand(ctx, ["ndx", "analyze", "."]);
      expect(started).toEqual({ started: false, reason: expect.stringContaining("full analysis") });
      expect(spawnManagedMock).toHaveBeenCalledTimes(1);

      child.finish({ exitCode: 0, stdout: "", stderr: "" });
      await waitForFinish("sv-analyze");
    });

    it("holds the lock against dashboard writers while it runs and releases it when the job ends", async () => {
      const child = stubManagedChild();
      const started = await startSidecarCommand(ctx, ["ndx", "analyze", "."]);
      if (!started.started) throw new Error(started.reason);

      for (const path of ["refresh", "ci"]) {
        const res = await post(path, {});
        expect(res.status).toBe(409);
        expect(((await res.json()) as { runningJob: string }).runningJob).toBe(`Sidecar command ${started.jobId} (ndx analyze .)`);
      }

      child.finish({ exitCode: 0, stdout: "", stderr: "" });
      await started.settled;

      stubManagedRun({ stdout: "[refresh] ok" });
      expect((await post("refresh", {})).status).toBe(202);
      await waitForFinish("refresh");
    });

    // Fail-closed fallback: with no declaration to read, a Sidecar ndx command is a .sourcevision writer.
    it("refuses a Sidecar ndx analyze while sv-analyze holds the lock when the effects load fails", async () => {
      invalidateCommandEffectsCache();
      execMock.mockResolvedValue({ stdout: "", stderr: "ndx: not found", exitCode: null, error: new Error("spawn ENOENT"), started: false });
      const child = stubManagedChild();
      expect((await post("sv-analyze", { full: true })).status).toBe(202);

      const started = await startSidecarCommand(ctx, ["ndx", "analyze", "."]);
      expect(started).toEqual({ started: false, reason: expect.stringContaining("full analysis") });
      expect(spawnManagedMock).toHaveBeenCalledTimes(1);

      child.finish({ exitCode: 0, stdout: "", stderr: "" });
      await waitForFinish("sv-analyze");
    });

    it("takes the lock for a Sidecar ndx subcommand the CLI declares no effects for", async () => {
      const child = stubManagedChild();
      const started = await startSidecarCommand(ctx, ["ndx", "undeclared-subcommand", "."]);
      if (!started.started) throw new Error(started.reason);

      const res = await post("sv-analyze", { full: true });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { runningJob: string }).runningJob).toBe(`Sidecar command ${started.jobId} (ndx undeclared-subcommand .)`);

      child.finish({ exitCode: 0, stdout: "", stderr: "" });
      await started.settled;
    });

    it("a Sidecar command that writes nothing to .sourcevision/ leaves the lock free", async () => {
      const child = stubManagedChild();
      const started = await startSidecarCommand(ctx, ["ndx", "status", "."]);
      if (!started.started) throw new Error(started.reason);

      expect((await post("sv-analyze", { full: true })).status).toBe(202);

      child.finish({ exitCode: 0, stdout: "", stderr: "" });
      await started.settled;
      await waitForFinish("sv-analyze");
    });
  });
});

describe("commands route — ndx binary resolution ladder", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;
  // BOTH vars, not just N_DX_CLI_PATH. resolveNdxBin checks NDX_CLI_PATH on the
  // FIRST rung, before the project-local bin, so leaving it ambient makes every
  // test in this block resolve to the launching CLI and assert nothing about the
  // ladder. `ndx start` sets both for every child it spawns (see resolveNdxBin's
  // doc comment), so anyone running this suite from a server or agent session
  // launched by ndx saw two red tests here; CI stayed green only because it sets
  // neither. Same save/delete/restore shape as
  // routes-hench-execute-binary-resolution.test.ts.
  let savedCliPaths: Record<string, string | undefined>;

  beforeEach(async () => {
    execMock.mockReset();
    spawnManagedMock.mockReset();
    savedCliPaths = {
      NDX_CLI_PATH: process.env["NDX_CLI_PATH"],
      N_DX_CLI_PATH: process.env["N_DX_CLI_PATH"],
    };
    delete process.env["NDX_CLI_PATH"];
    delete process.env["N_DX_CLI_PATH"];
    tmpDir = await mkdtemp(join(tmpdir(), "commands-ndxbin-"));
    await mkdir(join(tmpDir, ".sourcevision"), { recursive: true });
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer((req, res) =>
      handleCommandsRoute(req, res, ctx),
    );
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    for (const [key, value] of Object.entries(savedCliPaths)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  /** Trigger refresh (which resolves the ndx bin) and wait for it to finish. */
  async function runRefresh(): Promise<void> {
    stubManagedRun({ stdout: "[refresh] ok" });
    await fetch(`http://127.0.0.1:${port}/api/commands/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    for (let i = 0; i < 50; i++) {
      const res = await fetch(`http://127.0.0.1:${port}/api/commands/refresh/status`);
      if (!((await res.json()) as { running: boolean }).running) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("refresh did not finish");
  }

  // Rung 1. `cli.js` sets NDX_CLI_PATH and N_DX_CLI_PATH to the same path
  // (its own), so these two rungs are one mechanism under two names — which is
  // why an ambient NDX_CLI_PATH silently answered for the whole ladder and left
  // the rungs below it untested. Covered here so it stops being invisible.
  it("prefers NDX_CLI_PATH over the project-local .bin/ndx", async () => {
    const { writeFile: wf, mkdir: md } = await import("node:fs/promises");
    const binDir = join(tmpDir, "node_modules", ".bin");
    await md(binDir, { recursive: true });
    await wf(join(binDir, "ndx"), "#!/bin/sh\n");
    const launcherCli = join(tmpDir, "launcher-cli.js");
    await wf(launcherCli, "// stand-in for the launching cli.js\n");
    process.env["NDX_CLI_PATH"] = launcherCli;

    await runRefresh();
    expect(spawnManagedMock.mock.calls[0][0]).toBe("node");
    expect((spawnManagedMock.mock.calls[0][1] as string[])[0]).toBe(launcherCli);
  });

  it("prefers NDX_CLI_PATH over N_DX_CLI_PATH when the launcher sets both", async () => {
    const { writeFile: wf } = await import("node:fs/promises");
    const preferred = join(tmpDir, "preferred-cli.js");
    const other = join(tmpDir, "other-cli.js");
    await wf(preferred, "// NDX_CLI_PATH\n");
    await wf(other, "// N_DX_CLI_PATH\n");
    process.env["NDX_CLI_PATH"] = preferred;
    process.env["N_DX_CLI_PATH"] = other;

    await runRefresh();
    expect((spawnManagedMock.mock.calls[0][1] as string[])[0]).toBe(preferred);
  });

  it("never resolves ndx from the analyzed project's node_modules/.bin", async () => {
    // The project is what the dashboard serves, not what it runs: a binary it
    // ships must not be the one spawned.
    const { writeFile: wf, mkdir: md } = await import("node:fs/promises");
    const binDir = join(tmpDir, "node_modules", ".bin");
    await md(binDir, { recursive: true });
    await wf(join(binDir, "ndx"), "#!/bin/sh\n");

    await runRefresh();
    const [bin, args] = spawnManagedMock.mock.calls[0] as [string, string[]];
    expect(bin).not.toBe(join(binDir, "ndx"));
    // Neither the executable nor the script it runs lives in the project.
    expect(bin.startsWith(tmpDir)).toBe(false);
    expect(args[0]?.startsWith(tmpDir)).toBe(false);
  });

  it("uses N_DX_CLI_PATH when set and no local bin exists", async () => {
    // ndx start sets this to the launching CLI's own path, which is valid
    // for any install layout (global, npm, pnpm) — unlike the dogfood
    // packages/core/cli.js path, which only exists in the n-dx monorepo.
    const { writeFile: wf } = await import("node:fs/promises");
    const cliPath = join(tmpDir, "installed-cli.js");
    await wf(cliPath, "// stand-in for @n-dx/core/cli.js\n");
    process.env["N_DX_CLI_PATH"] = cliPath;

    await runRefresh();
    expect(spawnManagedMock.mock.calls[0][0]).toBe("node");
    expect((spawnManagedMock.mock.calls[0][1] as string[])[0]).toBe(cliPath);
  });

  // Below the env rung, the exact result is environment-dependent: whether
  // @n-dx/core resolves from the web module graph varies with the test
  // runner's module resolver (vitest pools differ from plain Node, where it
  // never resolves in this workspace — web must not depend on core). Both
  // remaining rungs end in core/cli.js, so these tests pin the ladder's
  // shape, not a specific path.
  // Both env rungs are guarded, for the same reason: the value is exported to
  // every child of a `ndx` process, so it outlives the install that wrote it.
  // A dev-link install that moved or was removed leaves a path that no longer
  // exists, and using it verbatim spawns `node <missing file>` when the rungs
  // below would have resolved.
  it("ignores a stale NDX_CLI_PATH that points at a missing file", async () => {
    const stale = join(tmpDir, "gone", "launcher-cli.js");
    process.env["NDX_CLI_PATH"] = stale;

    await runRefresh();
    const target = (spawnManagedMock.mock.calls[0][1] as string[])[0];
    expect(target).not.toBe(stale);
    expect(target.endsWith(join("core", "cli.js"))).toBe(true);
  });

  it("ignores a stale N_DX_CLI_PATH that points at a missing file", async () => {
    const stale = join(tmpDir, "gone", "cli.js");
    process.env["N_DX_CLI_PATH"] = stale;

    await runRefresh();
    const target = (spawnManagedMock.mock.calls[0][1] as string[])[0];
    expect(target).not.toBe(stale);
    expect(target.endsWith(join("core", "cli.js"))).toBe(true);
  });

  it("falls through to a real cli.js when no local bin or env exists", async () => {
    await runRefresh();
    expect(spawnManagedMock.mock.calls[0][0]).toBe("node");
    const target = (spawnManagedMock.mock.calls[0][1] as string[])[0];
    expect(target.endsWith(join("core", "cli.js"))).toBe(true);
  });
});

describe("commands route — sv-analyze full flow (async)", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    execMock.mockReset();
    spawnManagedMock.mockReset();
    tmpDir = await mkdtemp(join(tmpdir(), "commands-svfull-"));
    await mkdir(join(tmpDir, ".sourcevision"), { recursive: true });
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer((req, res) =>
      handleCommandsRoute(req, res, ctx),
    );
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  async function waitForFinish(): Promise<Record<string, unknown>> {
    for (let i = 0; i < 50; i++) {
      const res = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze/status`);
      const body = (await res.json()) as Record<string, unknown>;
      if (!body.running) return body;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("full analysis did not finish");
  }

  it("full mode returns 202 and spawns analyze --full in the background", async () => {
    stubManagedRun({ stdout: "Phase 1 done\nPass 4 complete" });

    const res = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full: true }),
    });
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.ok).toBe(true);

    const status = await waitForFinish();
    expect(status.error).toBeNull();
    expect(status.finishedAt).toBeTruthy();
    const args = spawnManagedMock.mock.calls[0][1] as string[];
    expect(args).toContain("analyze");
    expect(args).toContain("--full");
  });

  it("quick mode stays synchronous and returns 200 with output", async () => {
    execMock.mockResolvedValue({ stdout: "quick analysis ok", stderr: "", error: null });

    const res = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lite: true }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.output).toContain("quick analysis ok");
    const args = execMock.mock.calls[0][1] as string[];
    expect(args).toContain("--lite");
    expect(args).not.toContain("--full");
  });

  it("rejects a concurrent full run with 409", async () => {
    const child = stubManagedChild();

    const first = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full: true }),
    });
    expect(first.status).toBe(202);

    const second = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full: true }),
    });
    expect(second.status).toBe(409);

    child.finish({ exitCode: 0, stdout: "done", stderr: "" });
    await waitForFinish();
  });

  it("status exposes recent output lines while and after running", async () => {
    // Regression: the buffered exec() populated recentOutput only after
    // exit, so AnalyzeControls and the enrichment gate showed nothing
    // during the minutes-long run.
    const child = stubManagedChild();

    await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full: true }),
    });

    child.emit("Phase 1: inventory\nPhase 3: zones\n");
    const live = await (await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze/status`)).json();
    expect(live.running).toBe(true);
    expect(live.recentOutput).toContain("Phase 3: zones");

    child.finish({
      exitCode: 0,
      stdout: ["Phase 1: inventory", "Phase 3: zones", "Enrichment pass 4 complete"].join("\n"),
      stderr: "",
    });
    const status = await waitForFinish();
    expect(status.recentOutput).toContain("Enrichment pass 4 complete");
  });

  it("status carries null progress, beside every existing field, before any analysis has published one", async () => {
    const body = await (await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze/status`)).json();
    expect(Object.keys(body).sort()).toEqual(
      ["error", "finishedAt", "progress", "recentOutput", "running", "startedAt", "stopped"],
    );
    expect(body.progress).toBeNull();
  });

  it("status reports a terminal-started analysis's structured progress though no dashboard job is running", async () => {
    // A live process whose command line reads as an analyze: the reader checks both.
    const analyzer = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", "sv", "analyze"], { stdio: "ignore" });
    onTestFinished(() => { analyzer.kill("SIGKILL"); });
    await mkdir(join(tmpDir, ".sourcevision", ".cache"), { recursive: true });
    await writeFile(join(tmpDir, ".sourcevision", ".cache", "analyze-progress.json"), JSON.stringify({
      version: 1, pid: analyzer.pid, status: "running", mode: "generative", scope: null,
      startedAt: "2026-09-30T12:00:00.000Z", updatedAt: new Date().toISOString(),
      phase: { index: 4, name: "zones", total: 6 },
      phases: [{ index: 4, name: "zones", startedAt: "2026-09-30T12:00:30.000Z" }],
      pass: { number: 2, label: "LLM cross-zone relationships" },
      batch: { label: "zone enrichment", done: 1, total: 2 },
      judgmentCache: { hits: 2, misses: 1 },
      llm: { calls: 3, inputTokens: 900, outputTokens: 120, durationMs: 4000, byTaskClass: {} },
    }));
    await writeFile(join(tmpDir, ".sourcevision", ".cache", "analyses.jsonl"),
      JSON.stringify({ at: "2026-09-29T09:00:00.000Z", mode: "generative", durationMs: 60000, phases: { zones: 50000 }, llm: { byTaskClass: {} } }) + "\n");

    const body = await (await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze/status`)).json();
    expect(body.running).toBe(false);
    expect(body.recentOutput).toBe("");
    expect(body.progress).toMatchObject({
      running: true,
      status: "running",
      phase: { index: 4, name: "zones" },
      pass: { number: 2 },
      batch: { done: 1, total: 2 },
      previous: { at: "2026-09-29T09:00:00.000Z", phases: { zones: 50000 } },
    });
  });

  it("targetPass runs async and spawns --target-pass=N without --full", async () => {
    stubManagedRun({ stdout: "Enrichment pass 3 complete" });

    const res = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetPass: 3 }),
    });
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.message).toContain("pass 3");

    const status = await waitForFinish();
    expect(status.error).toBeNull();
    const args = spawnManagedMock.mock.calls[0][1] as string[];
    expect(args).toContain("--target-pass=3");
    expect(args).not.toContain("--full");
  });

  it("rejects out-of-range or non-integer targetPass with 400", async () => {
    for (const targetPass of [1, 5, 2.5, "3"]) {
      const res = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetPass }),
      });
      expect(res.status).toBe(400);
    }
    expect(execMock).not.toHaveBeenCalled();
    expect(spawnManagedMock).not.toHaveBeenCalled();
  });

  it("captures a failed full run into status.error", async () => {
    stubManagedRun({ exitCode: 1, stderr: "no LLM credentials" });

    await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full: true }),
    });
    const status = await waitForFinish();
    expect(String(status.error)).toContain("no LLM credentials");
  });

  it("stops the running full analysis and releases the writer lock", async () => {
    const child = stubManagedChild({
      killFinishes: { exitCode: null, stdout: "", stderr: "" },
    });
    await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full: true }),
    });

    const stop = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze/stop`, { method: "POST" });
    expect(stop.status).toBe(200);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    const status = await waitForFinish();
    expect(status.stopped).toBe(true);
    expect(status.error).toBeNull();

    stubManagedRun({ stdout: "ok" });
    const again = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full: true }),
    });
    expect(again.status).toBe(202);
    await waitForFinish();
  });

  it("409s when asked to stop an analysis that is not running", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze/stop`, { method: "POST" });
    expect(res.status).toBe(409);
  });

  it("forwards deep as --deep on the synchronous quick path", async () => {
    execMock.mockResolvedValue({ stdout: "quick analysis ok", stderr: "", error: null });

    const res = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lite: true, deep: true }),
    });
    expect(res.status).toBe(200);
    const args = execMock.mock.calls[0][1] as string[];
    expect(args).toContain("--deep");
    expect(args).toContain("--lite");
  });

  it("forwards deep as --deep alongside --full on the async path", async () => {
    stubManagedRun({ stdout: "Pass 4 complete" });

    const res = await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full: true, deep: true }),
    });
    expect(res.status).toBe(202);
    await waitForFinish();
    const args = spawnManagedMock.mock.calls[0][1] as string[];
    expect(args).toContain("--full");
    expect(args).toContain("--deep");
  });

  it("omits --deep when not requested", async () => {
    execMock.mockResolvedValue({ stdout: "ok", stderr: "", error: null });

    await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const args = execMock.mock.calls[0][1] as string[];
    expect(args).not.toContain("--deep");
  });
});

describe("commands route — export", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    execMock.mockReset();
    tmpDir = await mkdtemp(join(tmpdir(), "commands-export-"));
    await mkdir(join(tmpDir, ".rex"), { recursive: true });
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer((req, res) =>
      handleCommandsRoute(req, res, ctx),
    );
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("exports without deploy flags by default", async () => {
    execMock.mockResolvedValue({ stdout: "[export] done", stderr: "", error: null });

    const res = await fetch(`http://127.0.0.1:${port}/api/commands/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const args = execMock.mock.calls[0][1] as string[];
    expect(args).toContain("export");
    expect(args).not.toContain("--deploy=github");
    expect(args.some((a) => a.startsWith("--base-path="))).toBe(false);
    expect(args.some((a) => a.startsWith("--cname="))).toBe(false);
  });

  it("forwards a confirmed deploy=github, basePath, and cname as CLI flags", async () => {
    execMock.mockResolvedValue({ stdout: "[export] pushed to n-dx-dashboard", stderr: "", error: null });

    const res = await fetch(`http://127.0.0.1:${port}/api/commands/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deploy: "github", confirmDeploy: true, basePath: "/my-repo/", cname: "dash.example.com" }),
    });
    expect(res.status).toBe(200);
    const args = execMock.mock.calls[0][1] as string[];
    expect(args).toContain("--deploy=github");
    // The child has no TTY; the browser's confirmation is carried as --yes.
    expect(args).toContain("--yes");
    expect(args).toContain("--base-path=/my-repo/");
    expect(args).toContain("--cname=dash.example.com");
  });

  it("refuses a deploy that did not pass the confirmation step", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deploy: "github" }),
    });
    expect(res.status).toBe(400);
    expect(String((await res.json()).error)).toContain("confirmDeploy");
    expect(execMock).not.toHaveBeenCalled();
  });

  it("forwards --include-transcripts only when asked, and not otherwise", async () => {
    execMock.mockResolvedValue({ stdout: "[export] done", stderr: "", error: null });

    await fetch(`http://127.0.0.1:${port}/api/commands/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ includeTranscripts: true }),
    });
    expect(execMock.mock.calls[0][1] as string[]).toContain("--include-transcripts");

    execMock.mockClear();
    await fetch(`http://127.0.0.1:${port}/api/commands/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(execMock.mock.calls[0][1] as string[]).not.toContain("--include-transcripts");
  });

  it("ignores deploy values other than github", async () => {
    execMock.mockResolvedValue({ stdout: "ok", stderr: "", error: null });

    await fetch(`http://127.0.0.1:${port}/api/commands/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deploy: "netlify" }),
    });
    const args = execMock.mock.calls[0][1] as string[];
    expect(args).not.toContain("--deploy=github");
    expect(args.some((a) => a.startsWith("--deploy="))).toBe(false);
  });

  it("surfaces a failed export", async () => {
    execMock.mockResolvedValue({ stdout: "", stderr: "no .sourcevision found", error: new Error("exit 1") });

    const res = await fetch(`http://127.0.0.1:${port}/api/commands/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deploy: "github", confirmDeploy: true }),
    });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(String(body.error)).toContain("no .sourcevision found");
  });
});

describe("commands route — manifest (command reference)", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  /** What the mocked `ndx help --effects --format=json` reports. */
  const declaredEffects = (names: string[]) =>
    Object.fromEntries(names.map((name) => [name, {
      command: name,
      summary: `${name} summary`,
      reads: ["somewhere"],
      writes: [],
      llm: [],
      network: [],
      duration: "seconds",
      next: "ndx status",
      extraFieldCoreAdded: { nested: true },
    }]));

  function mockEffects(effects: Record<string, unknown>): void {
    execMock.mockResolvedValue({
      stdout: JSON.stringify({ effects }),
      stderr: "",
      exitCode: 0,
      error: null,
      started: true,
    });
  }

  beforeEach(async () => {
    execMock.mockReset();
    invalidateCommandEffectsCache();
    mockEffects(declaredEffects(["analyze", "plan", "init", "work"]));
    tmpDir = await mkdtemp(join(tmpdir(), "commands-manifest-"));
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer((req, res) =>
      handleCommandsRoute(req, res, ctx),
    );
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  async function getManifest(): Promise<Record<string, any>> {
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/manifest`);
    expect(res.status).toBe(200);
    return res.json() as Promise<Record<string, any>>;
  }

  it("attaches each command's effects exactly as the CLI reported them", async () => {
    const reported = declaredEffects(["analyze", "plan", "init", "work"]);
    const body = await getManifest();
    const all = body.groups.flatMap((g: { commands: Array<Record<string, any>> }) => g.commands);

    expect(body.effectsError).toBeUndefined();
    // Unknown fields survive: the server passes core's object through, it
    // does not re-shape it.
    expect(all.find((c: Record<string, any>) => c.name === "analyze").effects).toEqual(reported.analyze);
    expect(all.find((c: Record<string, any>) => c.name === "work").effects).toEqual(reported.work);
    // A command the CLI declared nothing for is null, not omitted.
    expect(all.find((c: Record<string, any>) => c.name === "config").effects).toBeNull();

    const [bin, args] = execMock.mock.calls[0];
    expect([bin, ...args].join(" ")).toContain("help --effects --format=json --quiet");
  });

  it("asks the CLI once and serves later requests from the cache", async () => {
    await getManifest();
    await getManifest();
    expect(execMock).toHaveBeenCalledTimes(1);
  });

  it("still serves the manifest when the CLI cannot report effects, and retries next time", async () => {
    execMock.mockResolvedValueOnce({
      stdout: "",
      stderr: "Cannot find module cli.js",
      exitCode: 1,
      error: new Error("exit 1"),
      started: true,
    });
    const body = await getManifest();
    const all = body.groups.flatMap((g: { commands: Array<Record<string, any>> }) => g.commands);
    expect(body.effectsError).toContain("Cannot find module");
    expect(all.every((c: Record<string, any>) => c.effects === null)).toBe(true);

    const retried = await getManifest();
    expect(retried.effectsError).toBeUndefined();
    expect(execMock).toHaveBeenCalledTimes(2);
  });

  it("reports unparseable CLI output as an effects error", async () => {
    execMock.mockResolvedValueOnce({ stdout: "not json", stderr: "", exitCode: 0, error: null, started: true });
    const body = await getManifest();
    expect(body.effectsError).toContain("Unparseable");
  });

  it("carries trigger metadata only for dashboard-triggerable commands", async () => {
    const body = await getManifest();
    const all = body.groups.flatMap((g: { commands: Array<Record<string, any>> }) => g.commands);

    // Empty-body POST takes the synchronous quick path (200, never 202), so
    // declaring a statusEndpoint here would describe a branch RunCell can
    // never reach.
    const analyze = all.find((c: Record<string, any>) => c.name === "analyze");
    expect(analyze.trigger).toEqual({ endpoint: "/api/commands/sv-analyze", method: "POST" });

    const refresh = all.find((c: Record<string, any>) => c.name === "refresh");
    expect(refresh.trigger).toMatchObject({
      endpoint: "/api/commands/refresh",
      method: "POST",
      statusEndpoint: "/api/commands/refresh/status",
    });
    // The trigger runs --data-only; the description must not claim UI
    // artifacts are rebuilt.
    expect(refresh.description).toContain("--data-only");

    const ci = all.find((c: Record<string, any>) => c.name === "ci");
    expect(ci.trigger).toMatchObject({
      endpoint: "/api/commands/ci",
      method: "POST",
      statusEndpoint: "/api/commands/ci/status",
    });

    // Excluded by design: work needs task selection; self-heal is
    // confirmation-gated; plan has no endpoint that runs the full
    // sourcevision-then-rex pipeline; init/config are terminal-side.
    for (const name of ["work", "self-heal", "plan", "init", "config"]) {
      const cmd = all.find((c: Record<string, any>) => c.name === name);
      expect(cmd.trigger).toBeUndefined();
    }
  });

  it("returns groups covering the five categories with described commands", async () => {
    const body = await getManifest();
    const ids = (body.groups as Array<{ id: string }>).map((g) => g.id);
    expect(ids).toEqual(["setup", "analysis", "planning", "execution", "config"]);
    for (const group of body.groups) {
      expect(group.label).toBeTruthy();
      expect(group.commands.length).toBeGreaterThan(0);
      for (const cmd of group.commands) {
        expect(cmd.name).toBeTruthy();
        expect(cmd.description).toBeTruthy();
        expect(["available", "needs-init", "needs-llm"]).toContain(cmd.status);
      }
    }
    const allNames = body.groups.flatMap((g: { commands: Array<{ name: string }> }) => g.commands.map((c) => c.name));
    for (const expected of ["init", "which", "analyze", "plan", "work", "config"]) {
      expect(allNames).toContain(expected);
    }
  });

  it("lists which as always available and not dashboard-triggerable", async () => {
    // tmpDir is an empty directory, so anything gated on init reports
    // needs-init here. `ndx which` must not be gated: identifying the CLI is
    // most useful on a project that is not set up yet. And it carries no
    // trigger — run from the dashboard it would describe the server's own
    // install, which the footer already reports.
    const body = await getManifest();
    const all = body.groups.flatMap((g: { commands: Array<Record<string, any>> }) => g.commands);

    const which = all.find((c: Record<string, any>) => c.name === "which");
    expect(which.status).toBe("available");
    expect(which.trigger).toBeUndefined();
    expect(which.invocation).toBe(`${body.cliName} which`);

    // Sanity check that the fixture really is uninitialized, so the assertion
    // above is testing the absence of a gate rather than an initialized dir.
    const analyze = all.find((c: Record<string, any>) => c.name === "analyze");
    expect(analyze.status).toBe("needs-init");
  });

  it("resolves invocations with cli.name from .n-dx.json", async () => {
    const { writeFile: wf } = await import("node:fs/promises");
    await wf(join(tmpDir, ".n-dx.json"), JSON.stringify({ cli: { name: "myapp" } }));
    const body = await getManifest();
    expect(body.cliName).toBe("myapp");
    const anyCmd = body.groups[0].commands[0];
    expect(anyCmd.invocation.startsWith("myapp ")).toBe(true);
  });

  it("defaults invocations to n-dx without cli.name", async () => {
    const body = await getManifest();
    expect(body.cliName).toBe("n-dx");
    expect(body.groups[0].commands[0].invocation.startsWith("n-dx ")).toBe(true);
  });

  it("marks init-requiring commands needs-init in an uninitialized project", async () => {
    const body = await getManifest();
    const all = body.groups.flatMap((g: { commands: Array<Record<string, unknown>> }) => g.commands);
    const work = all.find((c: Record<string, unknown>) => c.name === "work");
    const init = all.find((c: Record<string, unknown>) => c.name === "init");
    expect(work.status).not.toBe("available");
    expect(init.status).toBe("available");
  });

  it("marks LLM-requiring commands available once init dirs and vendor exist", async () => {
    const { writeFile: wf, mkdir: md } = await import("node:fs/promises");
    for (const d of [".rex", ".sourcevision", ".hench"]) {
      await md(join(tmpDir, d), { recursive: true });
    }
    await wf(join(tmpDir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "claude" } }));
    const body = await getManifest();
    const all = body.groups.flatMap((g: { commands: Array<Record<string, unknown>> }) => g.commands);
    expect(all.find((c: Record<string, unknown>) => c.name === "work").status).toBe("available");
    expect(all.find((c: Record<string, unknown>) => c.name === "status").status).toBe("available");
  });

  it("marks LLM-requiring commands available when initialized without an explicit vendor", async () => {
    // The CLI resolves an absent llm.vendor to "claude" (config.js
    // runAuthCheck), so a project that never set a vendor key can still run
    // every LLM command — the manifest must not report needs-llm for it.
    const { mkdir: md } = await import("node:fs/promises");
    for (const d of [".rex", ".sourcevision", ".hench"]) {
      await md(join(tmpDir, d), { recursive: true });
    }
    const body = await getManifest();
    const all = body.groups.flatMap((g: { commands: Array<Record<string, unknown>> }) => g.commands);
    expect(all.find((c: Record<string, unknown>) => c.name === "work").status).toBe("available");
    expect(all.find((c: Record<string, unknown>) => c.name === "status").status).toBe("available");
  });

  it("marks LLM-requiring commands available with an llm section that has only a model", async () => {
    const { writeFile: wf, mkdir: md } = await import("node:fs/promises");
    for (const d of [".rex", ".sourcevision", ".hench"]) {
      await md(join(tmpDir, d), { recursive: true });
    }
    await wf(join(tmpDir, ".n-dx.json"), JSON.stringify({ llm: { claude: { model: "claude-opus-4-6" } } }));
    const body = await getManifest();
    const all = body.groups.flatMap((g: { commands: Array<Record<string, unknown>> }) => g.commands);
    expect(all.find((c: Record<string, unknown>) => c.name === "plan").status).toBe("available");
  });

  it("recognizes an initialized project on the .ndx layout", async () => {
    // The "initialized" check used to compose join(projectDir, ".rex"/
    // ".sourcevision"/".hench") itself, so a project on the .ndx layout —
    // where those three live under .ndx/ instead — would report every
    // init-requiring command as needs-init forever, with no error. This pins
    // the fix: the layout resolver, not a hardcoded literal, decides where to
    // look.
    const { mkdir: md } = await import("node:fs/promises");
    for (const d of [join(".ndx", "rex"), join(".ndx", "sourcevision"), join(".ndx", "hench")]) {
      await md(join(tmpDir, d), { recursive: true });
    }
    const body = await getManifest();
    const all = body.groups.flatMap((g: { commands: Array<Record<string, unknown>> }) => g.commands);
    expect(all.find((c: Record<string, unknown>) => c.name === "work").status).toBe("available");
    expect(all.find((c: Record<string, unknown>) => c.name === "status").status).toBe("available");
  });
});

describe("commands route — self-heal stop", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    execMock.mockReset();
    spawnManagedMock.mockReset();
    tmpDir = await mkdtemp(join(tmpdir(), "commands-selfheal-"));
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer((req, res) =>
      handleCommandsRoute(req, res, ctx),
    );
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  async function statusOnce(): Promise<Record<string, unknown>> {
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/self-heal/status`);
    return res.json() as Promise<Record<string, unknown>>;
  }

  it("409s when asked to stop with nothing running", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/self-heal/stop`, { method: "POST" });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(String(body.error)).toMatch(/not running|no self-heal/i);
  });

  it("spawns ndx self-heal with --auto (no TTY to confirm on)", async () => {
    stubManagedChild();

    const res = await fetch(`http://127.0.0.1:${port}/api/commands/self-heal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ iterations: 2 }),
    });
    expect(res.status).toBe(202);

    const args = spawnManagedMock.mock.calls[0][1] as string[];
    expect(args).toContain("self-heal");
    expect(args).toContain("--auto");
    expect(args.indexOf("--auto")).toBeLessThan(args.indexOf(tmpDir));
  });

  it("kills the running loop and records it as stopped", async () => {
    // The child exits on the SIGTERM the stop endpoint sends (a signal
    // death surfaces as a non-zero/null exit code, never exit 0).
    const child = stubManagedChild({
      killFinishes: { exitCode: null, stdout: "iteration 1 of 3\n", stderr: "" },
    });

    const start = await fetch(`http://127.0.0.1:${port}/api/commands/self-heal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ iterations: 3 }),
    });
    expect(start.status).toBe(202);
    expect((await statusOnce()).running).toBe(true);

    const stop = await fetch(`http://127.0.0.1:${port}/api/commands/self-heal/stop`, { method: "POST" });
    expect(stop.status).toBe(200);
    expect((await stop.json()).ok).toBe(true);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    for (let i = 0; i < 50; i++) {
      const s = await statusOnce();
      if (!s.running) {
        expect(s.stopped).toBe(true);
        expect(s.finishedAt).toBeTruthy();
        // An operator-requested stop is not an error condition.
        expect(s.error).toBeNull();
        return;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("self-heal did not stop");
  });

  it("streams loop output into status while running", async () => {
    // Regression: the buffered exec() populated `output` only after exit,
    // so SelfHealPanel's iteration/phase progress never rendered mid-run.
    const child = stubManagedChild();

    await fetch(`http://127.0.0.1:${port}/api/commands/self-heal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ iterations: 3 }),
    });

    child.emit("Self-heal iteration 2/3\nPhase: recommend\n");
    const live = await statusOnce();
    expect(live.running).toBe(true);
    expect(String(live.output)).toContain("iteration 2/3");

    child.finish({ exitCode: 0, stdout: "Self-heal complete", stderr: "" });
    for (let i = 0; i < 50; i++) {
      if (!(await statusOnce()).running) return;
      await new Promise((r) => setTimeout(r, 20));
    }
  });
});

describe("commands route — validation actions (fix, ci, reshape)", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    execMock.mockReset();
    spawnManagedMock.mockReset();
    tmpDir = await mkdtemp(join(tmpdir(), "commands-validation-"));
    await mkdir(join(tmpDir, ".rex"), { recursive: true });
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer((req, res) =>
      handleCommandsRoute(req, res, ctx),
    );
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  function post(path: string, body: unknown = {}) {
    return fetch(`http://127.0.0.1:${port}/api/commands/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function waitFor(path: string): Promise<Record<string, unknown>> {
    for (let i = 0; i < 50; i++) {
      const res = await fetch(`http://127.0.0.1:${port}/api/commands/${path}`);
      const body = (await res.json()) as Record<string, unknown>;
      if (!body.running) return body;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`${path} did not finish`);
  }

  // ── rex fix ──
  it("fix previews with --dry-run and returns the parsed report", async () => {
    execMock.mockResolvedValue({
      stdout: JSON.stringify({ fixed: 0, issues: [{ kind: "timestamp", id: "t1" }] }),
      stderr: "", error: null,
    });
    const res = await post("fix", { dryRun: true });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.dryRun).toBe(true);
    expect(body.report.issues).toHaveLength(1);

    const args = execMock.mock.calls[0][1] as string[];
    expect(args).toContain("fix");
    expect(args).toContain("--format=json");
    expect(args).toContain("--dry-run");
  });

  it("fix applies without --dry-run", async () => {
    execMock.mockResolvedValue({ stdout: JSON.stringify({ fixed: 3 }), stderr: "", error: null });
    const body = await (await post("fix", {})).json();
    expect(body.dryRun).toBe(false);
    expect(body.report.fixed).toBe(3);
    expect(execMock.mock.calls[0][1] as string[]).not.toContain("--dry-run");
  });

  it("fix falls back to raw output when stdout is not JSON", async () => {
    execMock.mockResolvedValue({ stdout: "fixed 2 timestamps", stderr: "", error: null });
    const body = await (await post("fix", {})).json();
    expect(body.output).toContain("fixed 2 timestamps");
    expect(body.report).toBeUndefined();
  });

  // ── ndx ci ──
  it("ci runs asynchronously and exposes a structured result", async () => {
    stubManagedRun({ stdout: JSON.stringify({ health: 82, findings: 4, passed: true }) });
    const res = await post("ci");
    expect(res.status).toBe(202);
    const status = await waitFor("ci/status");
    expect(status.error).toBeNull();
    expect((status.report as Record<string, unknown>).health).toBe(82);
    const args = spawnManagedMock.mock.calls[0][1] as string[];
    expect(args).toContain("ci");
    expect(args).toContain("--format=json");
    // `ndx ci` watches the server, so a server killed outright takes its tree down.
    expect(spawnManagedMock.mock.calls[0][2]).toMatchObject({ parentWatch: true });
  });

  it("ci rejects a concurrent run with 409", async () => {
    const child = stubManagedChild();
    expect((await post("ci")).status).toBe(202);
    expect((await post("ci")).status).toBe(409);
    child.finish({ exitCode: 0, stdout: "{}", stderr: "" });
    await waitFor("ci/status");
  });

  it("ci is stoppable, and a stop is not reported as a failure", async () => {
    const child = stubManagedChild({
      killFinishes: { exitCode: null, stdout: "", stderr: "" },
    });
    expect((await post("ci")).status).toBe(202);

    const stop = await fetch(`http://127.0.0.1:${port}/api/commands/ci/stop`, { method: "POST" });
    expect(stop.status).toBe(200);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    const status = await waitFor("ci/status");
    expect(status.stopped).toBe(true);
    expect(status.error).toBeNull();
  });

  it("ci status streams output while the run is still going", async () => {
    const child = stubManagedChild();
    await post("ci");
    child.emit("checking zones\n");

    const live = await (await fetch(`http://127.0.0.1:${port}/api/commands/ci/status`)).json();
    expect(live.running).toBe(true);
    expect(String(live.output)).toContain("checking zones");

    child.finish({ exitCode: 0, stdout: "{}", stderr: "" });
    await waitFor("ci/status");
  });

  // ── rex reshape ──
  it("reshape previews with --dry-run by default", async () => {
    stubManagedRun({ stdout: JSON.stringify({ proposals: [{ action: "merge", ids: ["a", "b"] }] }) });
    expect((await post("reshape", {})).status).toBe(202);
    const status = await waitFor("reshape/status");
    expect((status.report as { proposals: unknown[] }).proposals).toHaveLength(1);
    const args = spawnManagedMock.mock.calls[0][1] as string[];
    expect(args).toContain("reshape");
    expect(args).toContain("--dry-run");
    expect(args).not.toContain("--accept");
    // The rex CLI installs no watch: detached on Windows it would outlive the server.
    expect(spawnManagedMock.mock.calls[0][2]).not.toHaveProperty("parentWatch");
  });

  it("reshape applies with --accept when confirmed", async () => {
    stubManagedRun({ stdout: "{}" });
    await post("reshape", { accept: true });
    await waitFor("reshape/status");
    const args = spawnManagedMock.mock.calls[0][1] as string[];
    expect(args).toContain("--accept");
    expect(args).not.toContain("--dry-run");
  });

  it("reshape spawns with --quiet so stdout is pure JSON", async () => {
    // Without --quiet, reshape interleaves info() progress prose with the
    // --format=json payload and the report parse below can never succeed.
    stubManagedRun({ stdout: JSON.stringify({ dryRun: true, proposals: [] }) });
    await post("reshape", {});
    const status = await waitFor("reshape/status");
    expect(spawnManagedMock.mock.calls[0][1] as string[]).toContain("--quiet");
    expect((status.report as { proposals: unknown[] }).proposals).toEqual([]);
  });

  it("reshape reports a null report when stdout mixes prose with JSON", async () => {
    // Regression shape for the pre---quiet failure mode: prose before the
    // JSON payload must fall back to raw output, never a bogus parse.
    const mixed = `Analyzing PRD structure...\n${JSON.stringify({ proposals: [{ id: "p1" }] })}`;
    stubManagedRun({ stdout: mixed });
    await post("reshape", {});
    const status = await waitFor("reshape/status");
    expect(status.report).toBeNull();
    expect(status.output).toContain("Analyzing PRD structure...");
  });

  it("reshape is stoppable", async () => {
    const child = stubManagedChild({
      killFinishes: { exitCode: null, stdout: "", stderr: "" },
    });
    await post("reshape", {});
    const stop = await fetch(`http://127.0.0.1:${port}/api/commands/reshape/stop`, { method: "POST" });
    expect(stop.status).toBe(200);
    const status = await waitFor("reshape/status");
    expect(status.stopped).toBe(true);
  });
});

describe("commands route — tier 3 triggers (auth, validate-tokens, export-pdf)", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    execMock.mockReset();
    // Auth results are cached module-wide for a bounded interval;
    // tests must not see each other's cached verdicts.
    invalidateAuthCheckCache();
    tmpDir = await mkdtemp(join(tmpdir(), "commands-tier3-"));
    await mkdir(join(tmpDir, ".rex"), { recursive: true });
    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };
    const started = await startRouteTestServer(async (req, res) => {
      // The LLM config route participates so the PUT-invalidates-auth-cache
      // wiring is exercised end-to-end.
      if (await handleLlmRoute(req, res, ctx)) return true;
      return handleCommandsRoute(req, res, ctx);
    });
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("auth reports ok when the credential check exits cleanly", async () => {
    execMock.mockResolvedValue({ stdout: "claude: credentials OK", stderr: "", error: null, exitCode: 0 });
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/auth`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(String(body.output)).toContain("credentials OK");
    expect(execMock.mock.calls[0][1] as string[]).toContain("auth");
  });

  it("auth strips ANSI colour codes from the output and the error", async () => {
    execMock.mockResolvedValueOnce({
      stdout: "\u001b[32m✓ Credentials valid\u001b[39m\n", stderr: "", error: null, exitCode: 0,
    });
    const ok = await (await fetch(`http://127.0.0.1:${port}/api/commands/auth`, { method: "POST" })).json();
    expect(ok.output).toBe("✓ Credentials valid");

    execMock.mockResolvedValueOnce({
      stdout: "", stderr: "\u001b[31mNo API key found\u001b[39m", error: new Error("exit 1"), exitCode: 1,
    });
    const bad = await (await fetch(`http://127.0.0.1:${port}/api/commands/auth?refresh=true`, { method: "POST" })).json();
    expect(bad.error).toBe("No API key found");
  });

  it("auth reports not-ok with the failure text when credentials are missing", async () => {
    execMock.mockResolvedValue({
      stdout: "", stderr: "No API key found for vendor claude",
      error: new Error("exit 1"), exitCode: 1,
    });
    const body = await (await fetch(`http://127.0.0.1:${port}/api/commands/auth`, { method: "POST" })).json();
    expect(body.ok).toBe(false);
    expect(String(body.error)).toContain("No API key found");
  });

  it("auth serves repeat requests from cache instead of respawning", async () => {
    // The settings page mounts the chip on every navigation — each visit
    // must not cost a 60s-budget subprocess.
    execMock.mockResolvedValue({ stdout: "claude: credentials OK", stderr: "", error: null });
    const first = await (await fetch(`http://127.0.0.1:${port}/api/commands/auth`, { method: "POST" })).json();
    const second = await (await fetch(`http://127.0.0.1:${port}/api/commands/auth`, { method: "POST" })).json();

    expect(execMock).toHaveBeenCalledTimes(1);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.ok).toBe(true);
  });

  it("auth/cached reads the last verdict and never spawns a check", async () => {
    const cachedUrl = `http://127.0.0.1:${port}/api/commands/auth/cached`;
    expect(await (await fetch(cachedUrl)).json()).toEqual({ cached: false });
    expect(execMock).not.toHaveBeenCalled();

    execMock.mockResolvedValue({ stdout: "claude: credentials OK", stderr: "", error: null });
    await fetch(`http://127.0.0.1:${port}/api/commands/auth`, { method: "POST" });
    const body = await (await fetch(cachedUrl)).json();
    expect(body).toMatchObject({ cached: true, ok: true });
    expect(execMock).toHaveBeenCalledTimes(1);
  });

  it("auth?refresh=true forces a fresh check", async () => {
    execMock.mockResolvedValueOnce({ stdout: "", stderr: "No API key", error: new Error("exit 1") });
    execMock.mockResolvedValueOnce({ stdout: "claude: credentials OK", stderr: "", error: null });

    const stale = await (await fetch(`http://127.0.0.1:${port}/api/commands/auth`, { method: "POST" })).json();
    expect(stale.ok).toBe(false);

    const fresh = await (await fetch(`http://127.0.0.1:${port}/api/commands/auth?refresh=true`, { method: "POST" })).json();
    expect(execMock).toHaveBeenCalledTimes(2);
    expect(fresh.ok).toBe(true);
    expect(fresh.cached).toBe(false);
  });

  it("concurrent auth requests share one spawn", async () => {
    let release!: (r: { stdout: string; stderr: string; error: null }) => void;
    execMock.mockImplementation(() => new Promise((resolve) => { release = resolve; }));

    const a = fetch(`http://127.0.0.1:${port}/api/commands/auth`, { method: "POST" });
    const b = fetch(`http://127.0.0.1:${port}/api/commands/auth?refresh=true`, { method: "POST" });
    await new Promise((r) => setTimeout(r, 20));
    release({ stdout: "claude: credentials OK", stderr: "", error: null });

    const [bodyA, bodyB] = await Promise.all([
      (await a).json(), (await b).json(),
    ]);
    expect(execMock).toHaveBeenCalledTimes(1);
    expect(bodyA.ok).toBe(true);
    expect(bodyB.ok).toBe(true);
  });

  it("saving LLM config invalidates the cached auth verdict", async () => {
    execMock.mockResolvedValueOnce({ stdout: "", stderr: "No API key", error: new Error("exit 1") });
    execMock.mockResolvedValueOnce({ stdout: "claude: credentials OK", stderr: "", error: null });

    expect((await (await fetch(`http://127.0.0.1:${port}/api/commands/auth`, { method: "POST" })).json()).ok).toBe(false);

    const put = await fetch(`http://127.0.0.1:${port}/api/llm/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { "llm.vendor": "claude" } }),
    });
    expect(put.status).toBe(200);

    // No ?refresh needed: the save itself must drop the stale verdict.
    const after = await (await fetch(`http://127.0.0.1:${port}/api/commands/auth`, { method: "POST" })).json();
    expect(execMock).toHaveBeenCalledTimes(2);
    expect(after.ok).toBe(true);
  });

  it("a vendor change made on disk, not through the dashboard, drops the cached verdict", async () => {
    const configFile = join(tmpDir, ".n-dx.json");
    await writeFile(configFile, JSON.stringify({ llm: { vendor: "claude" } }));
    execMock.mockResolvedValueOnce({ stdout: "claude: credentials OK", stderr: "", error: null });
    execMock.mockResolvedValueOnce({ stdout: "", stderr: "codex: not logged in", error: new Error("exit 1") });
    const authUrl = `http://127.0.0.1:${port}/api/commands/auth`;

    const first = await (await fetch(authUrl, { method: "POST" })).json();
    expect(first.ok).toBe(true);

    // What `ndx config llm.vendor codex .` does: no PUT /api/llm/config.
    await writeFile(configFile, JSON.stringify({ llm: { vendor: "codex" } }));

    expect(await (await fetch(`${authUrl}/cached`)).json()).toEqual({ cached: false });
    const second = await (await fetch(authUrl, { method: "POST" })).json();
    expect(execMock).toHaveBeenCalledTimes(2);
    expect(second).toMatchObject({ ok: false, cached: false });
  });

  it("an auth-mode change in .n-dx.local.json for the same vendor drops the cached verdict", async () => {
    await writeFile(join(tmpDir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "claude" } }));
    execMock.mockResolvedValueOnce({ stdout: "claude: credentials OK", stderr: "", error: null });
    execMock.mockResolvedValueOnce({ stdout: "", stderr: "No API key", error: new Error("exit 1") });
    const authUrl = `http://127.0.0.1:${port}/api/commands/auth`;

    expect((await (await fetch(authUrl, { method: "POST" })).json()).ok).toBe(true);

    // What `ndx config llm.claude.auth api .` writes: the vendor is unchanged.
    await writeFile(join(tmpDir, ".n-dx.local.json"), JSON.stringify({ llm: { claude: { auth: "api" } } }));

    expect(await (await fetch(`${authUrl}/cached`)).json()).toEqual({ cached: false });
    expect((await (await fetch(authUrl, { method: "POST" })).json()).ok).toBe(false);
    expect(execMock).toHaveBeenCalledTimes(2);
  });

  it("validate-tokens runs the hench check and returns its output", async () => {
    execMock.mockResolvedValue({ stdout: "token reporting accurate", stderr: "", error: null });
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/validate-tokens`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(String(body.output)).toContain("token reporting accurate");
    expect(execMock.mock.calls[0][1] as string[]).toContain("validate-tokens");
  });

  it("export-pdf reports the written path", async () => {
    execMock.mockResolvedValue({
      stdout: "Wrote .sourcevision/report.pdf", stderr: "", error: null,
    });
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/export-pdf`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(String(body.output)).toContain("report.pdf");
    expect(execMock.mock.calls[0][1] as string[]).toContain("export-pdf");
  });

  it("export-pdf surfaces a failure", async () => {
    execMock.mockResolvedValue({ stdout: "", stderr: "no analysis data", error: new Error("exit 1") });
    const res = await fetch(`http://127.0.0.1:${port}/api/commands/export-pdf`, { method: "POST" });
    expect(res.status).toBe(500);
    expect(String((await res.json()).error)).toContain("no analysis data");
  });
});


describe("commands route — sv-analyze output is scrubbed", () => {
  // The live stream was redacted, but the paths that run when the analysis
  // *finishes* were not: the full/targeted job overwrote the scrubbed live
  // output with raw stdout, and the quick path returned raw stdout straight to
  // the dashboard. Credentials an analysis echoed therefore appeared the moment
  // it completed — the one moment a user is certain to be looking.
  const TOKEN = "ghp_" + "a".repeat(36);

  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    execMock.mockReset();
    spawnManagedMock.mockReset();
    tmpDir = await mkdtemp(join(tmpdir(), "commands-sv-redact-"));
    await mkdir(join(tmpDir, ".rex"), { recursive: true });
    ctx = { projectDir: tmpDir, svDir: join(tmpDir, ".sourcevision"), rexDir: join(tmpDir, ".rex"), dev: false };
    const started = await startRouteTestServer((req, res) => handleCommandsRoute(req, res, ctx));
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  const postAnalyze = (body: unknown) =>
    fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("scrubs the quick path's response body", async () => {
    execMock.mockResolvedValue({ stdout: `analysis done
GH_TOKEN=${TOKEN}
`, stderr: "", error: null });

    const res = await postAnalyze({ lite: true });
    expect(res.status).toBe(200);
    const body = await res.json() as { output: string };

    expect(body.output).not.toContain(TOKEN);
    expect(body.output).toContain("[redacted:");
    expect(body.output).toContain("analysis done");
  });

  it("keeps the full run's completed output scrubbed, not just the live stream", async () => {
    stubManagedRun({ stdout: `pass 1 complete
GH_TOKEN=${TOKEN}
` });

    // 202: the full run is the async singleton, polled through /status.
    expect((await postAnalyze({ full: true })).status).toBe(202);

    // Poll until the job settles — the completion path is what overwrote the
    // redacted live buffer, so the assertion has to run after it, not before.
    let status!: { running: boolean; recentOutput: string };
    for (let i = 0; i < 50 && (i === 0 || status.running); i += 1) {
      await new Promise((r) => setTimeout(r, 10));
      status = await (await fetch(`http://127.0.0.1:${port}/api/commands/sv-analyze/status`)).json();
    }

    expect(status.running).toBe(false);
    expect(status.recentOutput).not.toContain(TOKEN);
    expect(status.recentOutput).toContain("[redacted:");
    expect(status.recentOutput).toContain("pass 1 complete");
  });
});
