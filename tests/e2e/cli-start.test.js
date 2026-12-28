import { describe, it, expect, beforeEach, afterEach, beforeAll } from "vitest";
import { mkdtemp, writeFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { DEFAULT_TIMEOUT, hermeticEnv, removeTmpDir, waitForPidExit } from "./e2e-helpers.js";

const CLI_PATH = join(import.meta.dirname, "../../packages/core/cli.js");
const LOOPBACK_HOST = "127.0.0.1";

// `--here` on every invocation: since 0.7.0 `ndx start` registers with the
// per-user hub by default, and this suite is about the single-project server
// that owns the port — the hub's own behaviour is covered by
// tests/e2e/cli-start-hub.test.js, which redirects $N_DX_HOME.
function runResult(args) {
  try {
    const stdout = execFileSync("node", [CLI_PATH, "start", "--here", "--no-auth", ...args], {
      encoding: "utf-8",
      timeout: DEFAULT_TIMEOUT,
      stdio: "pipe",
      env: hermeticEnv(),
    });
    return { stdout, stderr: "", code: 0 };
  } catch (err) {
    return { stdout: err.stdout || "", stderr: err.stderr || "", code: err.status };
  }
}

/**
 * Set up a minimal project with .sourcevision dir (minimum for start command).
 */
async function setupProject(dir) {
  await mkdir(join(dir, ".sourcevision"), { recursive: true });
  await writeFile(
    join(dir, ".sourcevision", "manifest.json"),
    JSON.stringify({
      schemaVersion: "1.0.0",
      toolVersion: "0.1.0",
      analyzedAt: new Date().toISOString(),
      targetPath: dir,
      modules: {
        inventory: { status: "complete", lastRun: new Date().toISOString() },
        imports: { status: "complete", lastRun: new Date().toISOString() },
        zones: { status: "complete", lastRun: new Date().toISOString() },
        components: { status: "complete", lastRun: new Date().toISOString() },
      },
    }),
  );
  await writeFile(
    join(dir, ".sourcevision", "inventory.json"),
    JSON.stringify({ files: [], summary: { totalFiles: 0, totalBytes: 0, languages: {} } }),
  );
  await writeFile(
    join(dir, ".sourcevision", "imports.json"),
    JSON.stringify({
      edges: [],
      external: {},
      summary: { totalEdges: 0, totalExternal: 0 },
    }),
  );
  await writeFile(
    join(dir, ".sourcevision", "zones.json"),
    JSON.stringify({
      zones: [],
      crossings: [],
      unzoned: [],
      summary: { totalZones: 0, totalFiles: 0 },
    }),
  );
  await writeFile(
    join(dir, ".sourcevision", "components.json"),
    JSON.stringify({
      components: [],
      routeModules: [],
      usageEdges: [],
      summary: { totalComponents: 0, totalRouteModules: 0, totalUsageEdges: 0 },
    }),
  );
}

/**
 * Find an available port by briefly listening on 0.
 */
function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, LOOPBACK_HOST, () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

/**
 * Block a port by holding a server on it from a disposable child process.
 * The start command force-kills whatever process occupies its port, so the
 * blocker must not live in this (vitest worker) process.
 * Returns { port, close() }.
 */
function blockPort(port) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, ["-e", [
      `const srv = require("node:net").createServer();`,
      `srv.listen(${port}, ${JSON.stringify(LOOPBACK_HOST)}, () => process.stdout.write("ready\\n"));`,
      `srv.on("error", (err) => { console.error(err.message); process.exit(1); });`,
    ].join("\n")], { stdio: ["ignore", "pipe", "pipe"] });
    let settled = false;
    child.stdout.on("data", (data) => {
      if (!settled && String(data).includes("ready")) {
        settled = true;
        resolvePromise({
          port,
          close: () => {
            try { child.kill("SIGKILL"); } catch {}
            return Promise.resolve();
          },
        });
      }
    });
    child.on("exit", (code) => {
      if (!settled) { settled = true; reject(new Error(`port blocker exited with code ${code}`)); }
    });
    child.on("error", (err) => {
      if (!settled) { settled = true; reject(err); }
    });
  });
}

function isListenPermissionError(error) {
  return Boolean(error && typeof error === "object" && error.code === "EPERM");
}

/** Signal 0 delivers nothing; it just runs the kernel's existence check. */
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("n-dx start", { timeout: 120_000 }, () => {
  let tmpDir;
  let canBindPorts = true;

  beforeAll(async () => {
    try {
      await findAvailablePort();
    } catch (error) {
      if (isListenPermissionError(error)) {
        canBindPorts = false;
        return;
      }
      throw error;
    }
  });

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "ndx-start-e2e-"));
    await setupProject(tmpDir);
  });

  afterEach(async () => {
    // Stop any background server the test left behind, through the COMMAND
    // rather than a raw signal: `stop` tree-kills (taskkill /T on Windows, the
    // process group on POSIX) and waits, where `process.kill(pid, "SIGTERM")`
    // reaches one process and returns immediately. The server runs with cwd
    // inside tmpDir, so anything still alive here makes the rm below fail with
    // EBUSY on Windows.
    let pid = null;
    try {
      pid = JSON.parse(await readFile(join(tmpDir, ".n-dx-web.pid"), "utf-8")).pid;
    } catch {}
    if (pid) {
      runResult(["stop", tmpDir]);
      if (!(await waitForPidExit(pid))) {
        try { process.kill(pid, "SIGKILL"); } catch {}
        await waitForPidExit(pid, 2_000);
      }
    }
    await removeTmpDir(tmpDir);
  });

  // ── Port validation ───────────────────────────────────────────────────

  describe("port validation", () => {
    it("exits 1 for invalid port", () => {
      const { stderr, code } = runResult(["--port=abc", tmpDir]);
      expect(code).toBe(1);
      expect(stderr).toContain("Invalid port");
    });
  });

  // ── Port conflict (dynamic fallback) ─────────────────────────────────

  describe("port conflict detection", () => {
    it("clears the occupant and claims the requested port when in use", async () => {
      if (!canBindPorts) return;
      const port = await findAvailablePort();
      const blocker = await blockPort(port);
      try {
        // Use background mode since a successful server won't exit
        const { stdout, code } = runResult([`--port=${port}`, "--background", tmpDir]);
        expect(code).toBe(0);
        expect(stdout).toContain("background");
      } finally {
        await blocker.close();
        // Clean up any background server
        runResult(["stop", tmpDir]);
      }
    });
  });

  // ── Unknown subcommand ──────────────────────────────────────────────

  describe("unknown subcommand", () => {
    it("exits 1 for unknown start subcommand", () => {
      const { stderr, code } = runResult(["restart", tmpDir]);
      expect(code).toBe(1);
      expect(stderr).toContain("Unknown start subcommand");
    });
  });

  // ── Status subcommand (no server running) ───────────────────────────

  describe("status subcommand", () => {
    it("reports no server when none is running", () => {
      const { stdout, code } = runResult(["status", tmpDir]);
      expect(code).toBe(0);
      expect(stdout).toContain("No background server");
    });
  });

  // ── Stop subcommand (no server running) ─────────────────────────────

  describe("stop subcommand", () => {
    it("reports no server to stop", () => {
      const { stdout, code } = runResult(["stop", tmpDir]);
      expect(code).toBe(0);
      expect(stdout).toContain("No background server");
    });
  });

  // ── Background mode ─────────────────────────────────────────────────

  describe("background mode", () => {
    it("starts server in background and creates PID file", async () => {
      if (!canBindPorts) return;
      const port = await findAvailablePort();
      const { stdout, code } = runResult([`--port=${port}`, "--background", tmpDir]);
      expect(code).toBe(0);
      expect(stdout).toContain("background");
      expect(stdout).toContain(`${port}`);

      // PID file should exist
      const pidPath = join(tmpDir, ".n-dx-web.pid");
      const raw = await readFile(pidPath, "utf-8");
      const pidData = JSON.parse(raw);
      expect(pidData).toHaveProperty("pid");
      expect(pidData).toHaveProperty("port", port);
      expect(pidData).toHaveProperty("startedAt");

      // Stop through the COMMAND, not a raw signal: `ndx start stop` now routes
      // through child-lifecycle's shared primitive, and this is what pins that the
      // command path actually reaches it and leaves nothing behind. The orphaned-
      // children property itself is covered in stop-orphan-children.test.js.
      const stop = runResult(["stop", tmpDir]);
      expect(stop.code).toBe(0);
      expect(existsSync(pidPath)).toBe(false);
      expect(isProcessAlive(pidData.pid)).toBe(false);
    });

    it("restarts the previous background server instead of erroring", async () => {
      if (!canBindPorts) return;
      const port = await findAvailablePort();
      // Start first
      runResult([`--port=${port}`, "--background", tmpDir]);

      // Wait a moment for PID file to be written
      await new Promise((r) => setTimeout(r, 200));

      // Starting again is idempotent: the previous server is stopped first
      const port2 = await findAvailablePort();
      const { stdout, code } = runResult([`--port=${port2}`, "--background", tmpDir]);
      expect(code).toBe(0);
      expect(stdout).toContain("Stopping previous");

      // Clean up
      runResult(["stop", tmpDir]);
    });

    it("stop subcommand kills background server", async () => {
      if (!canBindPorts) return;
      const port = await findAvailablePort();
      runResult([`--port=${port}`, "--background", tmpDir]);

      // Wait for PID file
      await new Promise((r) => setTimeout(r, 200));

      const { stdout, code } = runResult(["stop", tmpDir]);
      expect(code).toBe(0);
      expect(stdout).toContain("Stopped");
    });

    it("status shows running server info", async () => {
      if (!canBindPorts) return;
      const port = await findAvailablePort();
      runResult([`--port=${port}`, "--background", tmpDir]);

      // Wait for server to start
      await new Promise((r) => setTimeout(r, 500));

      const { stdout, code } = runResult(["status", tmpDir]);
      expect(code).toBe(0);
      expect(stdout).toContain("running");
      expect(stdout).toContain(`${port}`);

      // Clean up
      runResult(["stop", tmpDir]);
    });
  });

  // ── Messaging uses "server" label ───────────────────────────────────

  describe("messaging", () => {
    it("uses 'n-dx server' in background output", async () => {
      if (!canBindPorts) return;
      const port = await findAvailablePort();
      const { stdout, code } = runResult([`--port=${port}`, "--background", tmpDir]);
      expect(code).toBe(0);
      expect(stdout).toContain("n-dx server");
      expect(stdout).toContain("ndx start stop");

      // Clean up
      runResult(["stop", tmpDir]);
    });

    it("uses 'n-dx server' when restarting a previous instance", async () => {
      if (!canBindPorts) return;
      const port = await findAvailablePort();
      runResult([`--port=${port}`, "--background", tmpDir]);
      await new Promise((r) => setTimeout(r, 200));

      const port2 = await findAvailablePort();
      const { stdout, code } = runResult([`--port=${port2}`, "--background", tmpDir]);
      expect(code).toBe(0);
      expect(stdout).toContain("Stopping previous n-dx server");

      // Clean up
      runResult(["stop", tmpDir]);
    });
  });

  // ── Help text ────────────────────────────────────────────────────────

  describe("help text", () => {
    it("shows start and hub in the main help output", () => {
      const output = execFileSync("node", [CLI_PATH], {
        encoding: "utf-8",
        timeout: DEFAULT_TIMEOUT,
        stdio: "pipe",
        env: hermeticEnv(),
      });
      // `start` serves through the hub since 0.7.0, so the summary says so and
      // names the way back to the single-project server.
      expect(output).toMatch(/start \[dir\]\s+Dashboard \+ MCP through the hub/);
      expect(output).toContain("--here");
      expect(output).toMatch(/hub \[status\|stop\]/);
    });
  });
});
