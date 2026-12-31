import { describe, it, expect, afterEach } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer as createNetServer } from "node:net";
import { withHarnessEnv } from "../../../../tests/hermetic-harness.mjs";

const CLI_PATH = join(import.meta.dirname, "../../dist/cli/index.js");
const FIXTURE_DIR = join(import.meta.dirname, "../fixtures/small-ts-project");
const LOOPBACK_PROBE = [
  "-e",
  "const { createServer } = require('node:net');" +
    "const server = createServer();" +
    "server.once('error', () => process.exit(1));" +
    "server.listen(0, '127.0.0.1', () => server.close(() => process.exit(0)));",
];

function canBindLoopbackSync(): boolean {
  try {
    execFileSync(process.execPath, LOOPBACK_PROBE, {
      encoding: "utf-8",
      stdio: "pipe",
      timeout: 5_000,
    });
    return true;
  } catch {
    return false;
  }
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createNetServer();
    srv.listen(0, () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

// 25s keeps a margin under the 30s per-test budget — under full-suite load
// the server process can take well over 10s to boot.
function waitForServer(port: number, timeout = 25000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      fetch(`http://localhost:${port}/`)
        .then(() => resolve())
        .catch(() => {
          if (Date.now() - start > timeout) {
            reject(new Error("Server did not start in time"));
          } else {
            setTimeout(check, 100);
          }
        });
    };
    check();
  });
}

function killTree(pid: number): void {
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already dead.
    }
  }
}

describe.skipIf(!canBindLoopbackSync())("sourcevision serve (e2e)", () => {
  let tmpDir: string;
  let serverProc: ChildProcess | null = null;

  afterEach(async () => {
    if (serverProc) {
      const proc = serverProc;
      serverProc = null;
      // Signal only while the handle has not seen the server exit: after that
      // its pid is free, and Windows can hand it to a parallel test's process.
      const running = () => proc.exitCode === null && proc.signalCode === null;
      if (running() && proc.pid) {
        killTree(proc.pid);
        await new Promise<void>((resolve) => {
          const fallback = setTimeout(() => {
            // ChildProcess.kill does nothing once the exit has been seen.
            if (running()) proc.kill("SIGKILL");
            resolve();
          }, 3_000);
          proc.once("close", () => {
            clearTimeout(fallback);
            resolve();
          });
        });
      }
    }
    // Retry: on Windows the killed server's handles on tmpDir outlive its close event (EBUSY on rmdir).
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("serves viewer and data files", { timeout: 30000 }, async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-serve-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });

    // Analyze first
    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], withHarnessEnv({
      encoding: "utf-8" as const,
      timeout: 30000,
    }));

    // Use a separate process group so teardown can kill the entire tree.
    const port = await getFreePort();
    serverProc = spawn(process.execPath, [CLI_PATH, "serve", tmpDir, `--port=${port}`], withHarnessEnv({
      stdio: ["ignore", "pipe", "pipe"] as const,
      detached: true,
      // On Windows, detached without windowsHide opens a visible console window.
      windowsHide: true,
    }));

    await waitForServer(port);

    // Fetch index page
    const htmlRes = await fetch(`http://localhost:${port}/`);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html.toLowerCase()).toContain("sourcevision");
    expect(html).toContain("<div id=\"app\"></div>");

    // Fetch data file list
    const dataRes = await fetch(`http://localhost:${port}/data`);
    expect(dataRes.status).toBe(200);
    const dataList = await dataRes.json();
    expect(dataList.files).toContain("manifest.json");
    expect(dataList.files).toContain("inventory.json");

    // Fetch a data file
    const invRes = await fetch(`http://localhost:${port}/data/inventory.json`);
    expect(invRes.status).toBe(200);
    const inv = await invRes.json();
    expect(inv.files).toBeDefined();
    expect(inv.summary).toBeDefined();
  });
});
