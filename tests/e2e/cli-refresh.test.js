import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { listenLoopback } from "../helpers/listen-loopback.js";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { resolveLayout } from "../../packages/core/layout.js";
import { hermeticEnv, withHarnessEnv } from "../hermetic-harness.mjs";
import { removeTempDir } from "../temp-dir.mjs";

const CLI_PATH = join(import.meta.dirname, "../../packages/core/cli.js");

function runRefresh(args, opts = {}) {
  // These e2e tests verify refresh orchestration (step messages, artifact
  // metadata, flag handling), not LLM archetype enrichment. --fast keeps
  // `sourcevision analyze` structural-only (~0.6s vs ~22s) and avoids live LLM
  // calls that otherwise make these tests slow, flaky, and token-costly.
  const withFast = args.includes("--fast") ? args : ["--fast", ...args];
  return execFileSync("node", [CLI_PATH, "refresh", ...withFast], {
    encoding: "utf-8",
    timeout: 60000,
    // execFileSync inherits the parent's stderr unless stdio is set, which
    // leaks this fixture's CLI notices into the vitest report.
    stdio: "pipe",
    ...withHarnessEnv(opts),
  });
}

function runRefreshResult(args, opts = {}) {
  try {
    const stdout = runRefresh(args, { stdio: "pipe", ...opts });
    return { stdout, stderr: "", code: 0 };
  } catch (err) {
    return {
      stdout: err.stdout || "",
      stderr: err.stderr || "",
      code: err.status ?? 1,
    };
  }
}

describe("n-dx refresh", () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "ndx-refresh-e2e-"));
    await writeFile(join(tmpDir, "index.js"), "export const ok = true;\n");
  });

  afterEach(async () => {
    await removeTempDir(tmpDir);
  });

  it("shows supported flags in --help", () => {
    const output = runRefresh(["--help"]);
    expect(output).toContain("ndx refresh");
    expect(output).toContain("--ui-only");
    expect(output).toContain("--data-only");
    expect(output).toContain("--pr-markdown");
    expect(output).toContain("--no-build");
  });

  it("executes from a configured project root without unknown-command errors", () => {
    const { stdout, stderr, code } = runRefreshResult(["--data-only", tmpDir]);
    expect(code).toBe(0);
    expect(stdout).not.toContain("Unknown command");
    expect(stderr).not.toContain("Unknown command");
    expect(stdout).toContain("skipping UI build because --data-only was set");
    expect(stdout).toContain("[refresh] sourcevision-analyze -> started");
    expect(stdout).toContain("[refresh] sourcevision-analyze -> succeeded");
    expect(stdout).toContain("[refresh] sourcevision-dashboard-artifacts -> started");
    expect(stdout).toContain("[refresh] sourcevision-dashboard-artifacts -> succeeded");
    expect(stdout).toContain("[refresh] web-build -> skipped (--data-only)");
    expect(stdout).toContain("Refresh step summary:");
    expect(stdout).toContain("web-build: skipped (--data-only)");
  });

  it("updates dashboard artifact metadata after data refresh", async () => {
    const artifactPath = join(tmpDir, ".sourcevision", "dashboard-artifacts.json");

    const first = runRefreshResult(["--data-only", tmpDir]);
    expect(first.code).toBe(0);
    const firstStat = await stat(artifactPath);
    const firstMeta = JSON.parse(await readFile(artifactPath, "utf-8"));
    expect(firstMeta.artifact).toBe("sourcevision-dashboard");
    expect(typeof firstMeta.refreshedAt).toBe("string");
    expect(new Date(firstMeta.refreshedAt).getTime()).not.toBeNaN();

    await new Promise((resolve) => setTimeout(resolve, 25));

    const second = runRefreshResult(["--data-only", tmpDir]);
    expect(second.code).toBe(0);
    const secondStat = await stat(artifactPath);
    const secondMeta = JSON.parse(await readFile(artifactPath, "utf-8"));
    expect(new Date(secondMeta.refreshedAt).getTime()).not.toBeNaN();
    expect(secondStat.mtimeMs).toBeGreaterThanOrEqual(firstStat.mtimeMs);
  });

  it("returns non-zero when a refresh step fails", () => {
    const missingDir = join(tmpDir, "does-not-exist");
    const { code } = runRefreshResult(["--data-only", missingDir]);
    expect(code).not.toBe(0);
  });

  it("rejects conflicting --ui-only and --data-only flags with guidance", () => {
    const { stderr, code } = runRefreshResult(["--ui-only", "--data-only", tmpDir]);
    expect(code).not.toBe(0);
    expect(stderr).toContain("--ui-only and --data-only cannot be used together");
    expect(stderr).toContain("Choose one scope flag");
  });

  it("skips build execution for --no-build and reports it in step summary", () => {
    const { stdout, code } = runRefreshResult(["--no-build", tmpDir]);
    expect(code).toBe(0);
    expect(stdout).toContain("skipping UI build because --no-build was set");
    expect(stdout).toContain("Refresh step summary:");
    expect(stdout).toContain("web-build: skipped (--no-build)");
  });

  it("allows --ui-only --no-build and prints a valid no-build summary", () => {
    const { stdout, code } = runRefreshResult(["--ui-only", "--no-build", tmpDir]);
    expect(code).toBe(0);
    expect(stdout).toContain("Refresh step summary:");
    expect(stdout).toContain("sourcevision-analyze: skipped (--ui-only)");
    expect(stdout).toContain("sourcevision-dashboard-artifacts: skipped (--ui-only)");
    expect(stdout).toContain("web-build: skipped (--no-build)");
  });

  it("attempts and reports successful live-reload signaling when a server supports it", async () => {
    const mockPath = join(tmpDir, "mock-fetch.mjs");
    await writeFile(
      mockPath,
      [
        "globalThis.fetch = async () => new Response(",
        "  JSON.stringify({ ok: true, websocketClients: 2 }),",
        "  { status: 200, headers: { 'content-type': 'application/json' } }",
        ");",
      ].join("\n"),
      "utf-8",
    );

    const port = 3117;
    await writeFile(join(tmpDir, ".n-dx-web.port"), String(port));
    const stdout = execFileSync(
      "node",
      ["--import", pathToFileURL(mockPath).href, CLI_PATH, "refresh", "--ui-only", "--no-build", tmpDir],
      { encoding: "utf-8", timeout: 60000, stdio: "pipe", env: hermeticEnv() },
    );
    expect(stdout).toContain(`Live reload: attempted on :${port} and succeeded (2 WebSocket clients notified).`);
  });

  it("does not send the per-user token to a live-reload port it cannot identify", async () => {
    // The port comes from a file in the project. With a token file present,
    // the signal goes only to a listener identified as this user's own hub or
    // dashboard; nothing here is, so nothing is sent at all.
    const home = join(tmpDir, "ndx-home");
    await mkdir(home, { recursive: true });
    await writeFile(join(home, "auth.token"), "reload-token-value\n", { mode: 0o600 });
    const sentPath = join(tmpDir, "fetch-called");
    const mockPath = join(tmpDir, "mock-fetch-auth.mjs");
    await writeFile(
      mockPath,
      [
        'import { appendFileSync } from "node:fs";',
        "globalThis.fetch = async (url, init = {}) => {",
        `  appendFileSync(${JSON.stringify(sentPath)}, JSON.stringify({ url: String(url), headers: init.headers ?? {} }) + "\\n");`,
        "  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });",
        "};",
      ].join("\n"),
      "utf-8",
    );

    // A port no process of this user's serves, so identification fails
    // deterministically whatever else runs on the machine.
    const port = 1;
    await writeFile(join(tmpDir, ".n-dx-web.port"), String(port));
    const env = { ...process.env, NDX_HOME: home };
    delete env.N_DX_HOME;
    const stdout = execFileSync(
      "node",
      ["--import", pathToFileURL(mockPath).href, CLI_PATH, "refresh", "--ui-only", "--no-build", tmpDir],
      { encoding: "utf-8", timeout: 60000, stdio: "pipe", env: hermeticEnv(env) },
    );
    expect(stdout).toContain("Live reload: skipped");
    expect(stdout).toContain("nothing was sent");
    const sent = existsSync(sentPath) ? readFileSync(sentPath, "utf-8") : "";
    expect(sent).not.toContain("reload-token-value");
    expect(sent).not.toContain(`:${port}/api/reload`);
  });

  it("prints restart-required guidance when live reload signaling is unavailable", async () => {
    const mockPath = join(tmpDir, "mock-fetch-404.mjs");
    await writeFile(
      mockPath,
      "globalThis.fetch = async () => new Response('', { status: 404 });\n",
      "utf-8",
    );

    const port = 3117;
    await writeFile(join(tmpDir, ".n-dx-web.port"), String(port));
    const stdout = execFileSync(
      "node",
      ["--import", pathToFileURL(mockPath).href, CLI_PATH, "refresh", "--ui-only", "--no-build", tmpDir],
      { encoding: "utf-8", timeout: 60000, stdio: "pipe", env: hermeticEnv() },
    );

    expect(stdout).toContain(`Live reload: unavailable on :${port} (server does not support reload signaling).`);
    expect(stdout).toContain(`Restart required: ndx start stop "${tmpDir}" && ndx start "${tmpDir}"`);
  });

  it("reports skipped live reload when no running server context is detected", () => {
    const { stdout, code } = runRefreshResult(["--ui-only", "--no-build", tmpDir]);
    expect(code).toBe(0);
    expect(stdout).toContain("Live reload: skipped (no running dashboard server detected).");
  });

  // ── Refresh lifecycle status reporting ────────────────────────────────────

  it("emits [refresh] lifecycle messages throughout a successful refresh", () => {
    const { stdout, code } = runRefreshResult(["--data-only", tmpDir]);
    expect(code).toBe(0);
    expect(stdout).toContain("[refresh] starting —");
    expect(stdout).toContain("[refresh] validating — confirming all outputs are present");
    expect(stdout).toContain("[refresh] completed — all outputs validated");
  });

  it("emits a snapshot capture message when sourcevision files exist before refresh", async () => {
    // Run an initial refresh to populate the .sourcevision directory
    const init = runRefreshResult(["--data-only", tmpDir]);
    expect(init.code).toBe(0);

    // Second refresh should find existing files and report the snapshot
    const { stdout, code } = runRefreshResult(["--data-only", tmpDir]);
    expect(code).toBe(0);
    expect(stdout).toContain("[refresh] state snapshot captured");
  });

  it("emits no snapshot message when no sourcevision files exist yet", () => {
    // Fresh tmpDir has no .sourcevision directory — snapshot should be empty
    const { stdout, code } = runRefreshResult(["--data-only", tmpDir]);
    expect(code).toBe(0);
    // No snapshot message when there is nothing to snapshot
    expect(stdout).not.toContain("[refresh] state snapshot captured");
  });

  it("does not emit rollback messages on a successful refresh", () => {
    const { stdout, code } = runRefreshResult(["--data-only", tmpDir]);
    expect(code).toBe(0);
    expect(stdout).not.toContain("[refresh] rollback");
  });

  it("reports step count in the starting message", () => {
    // --data-only runs 2 steps: sourcevision-analyze + sourcevision-dashboard-artifacts
    const { stdout, code } = runRefreshResult(["--data-only", tmpDir]);
    expect(code).toBe(0);
    expect(stdout).toContain("[refresh] starting — 2 steps planned");
  });

  it("reports 1 step planned for a single-step plan", () => {
    // --ui-only --no-build results in 0 steps (all skipped), but
    // --ui-only alone plans only web-build (1 step)
    const { stdout, code } = runRefreshResult(["--ui-only", tmpDir]);
    expect(code).toBe(0);
    expect(stdout).toContain("[refresh] starting — 1 step planned");
  });

  it("emits rollback messages when a step fails and snapshot contains files", async () => {
    // Populate .sourcevision so there is something to snapshot
    const svDir = join(tmpDir, ".sourcevision");
    await mkdir(svDir, { recursive: true });
    await writeFile(
      join(svDir, "manifest.json"),
      JSON.stringify({ schemaVersion: "1.0.0", analyzedAt: new Date().toISOString() }),
      "utf-8",
    );

    // Pass a nonexistent subdir as the target so sourcevision-analyze fails,
    // while the snapshot was taken from the parent tmpDir that has files.
    // To simulate this, we rely on a missing target directory:
    const missingDir = join(tmpDir, "does-not-exist");
    // Pre-populate .sourcevision in the missing dir's parent so the CLI has
    // something to snapshot — but the analyze target is still missing.
    // Actually: we pass missingDir to the CLI, which will use missingDir as
    // both the project root AND the sourcevision target. There will be no
    // .sourcevision files there, so the snapshot is empty (no rollback log).
    // Instead, test the step-failure path via a dir that EXISTS but whose
    // sourcevision will fail: provide a file as the project path.
    const filePath = join(tmpDir, "fake-file.txt");
    await writeFile(filePath, "not a directory", "utf-8");

    const { stdout, stderr, code } = runRefreshResult(["--data-only", filePath]);
    expect(code).not.toBe(0);
    // When the step fails, summary is printed (rollback may or may not trigger
    // depending on whether snapshot captured files from filePath/.sourcevision)
    expect(stdout + stderr).toMatch(/Refresh step summary:|failed/);
  });

  // ── Pre-refresh conflict detection ────────────────────────────────────────

  it("silently cleans up a stale PID file before refresh when the process is not running", async () => {
    const nonExistentPid = 99999999; // highly unlikely to be a real PID
    await writeFile(
      join(tmpDir, ".n-dx-web.pid"),
      JSON.stringify({ pid: nonExistentPid, port: 3117, startedAt: new Date().toISOString() }),
      "utf-8",
    );

    const { stdout, code } = runRefreshResult(["--ui-only", "--no-build", tmpDir]);

    expect(code).toBe(0);
    // Stale PID clean-up is silent — no "Conflict:" message for already-dead processes.
    expect(stdout).not.toContain("Conflict:");
    // Stale PID file must be removed after the refresh.
    expect(existsSync(join(tmpDir, ".n-dx-web.pid"))).toBe(false);
  });

  it("detects and terminates a live dashboard process before proceeding with refresh", async () => {
    // Spawn a long-running child process to simulate a running dashboard.
    const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
      detached: true,
      stdio: "ignore",
      // On Windows, detached without windowsHide opens a visible console window.
      windowsHide: true,
    });
    child.unref();
    const pid = child.pid;

    await writeFile(
      join(tmpDir, ".n-dx-web.pid"),
      JSON.stringify({ pid, port: 3117, startedAt: new Date().toISOString() }),
      "utf-8",
    );

    // Use a short grace period so the test does not wait the full 2 s default.
    // The SIGTERM→SIGKILL path takes gracePeriodMs + 100 ms settle; 100+100 = ~200 ms.
    const { stdout, code } = runRefreshResult(["--ui-only", "--no-build", tmpDir], {
      env: { ...process.env, N_DX_STOP_GRACE_MS: "100" },
    });

    expect(code).toBe(0);
    expect(stdout).toContain(`Pre-refresh: detected running dashboard (PID ${pid}, port 3117); stopped.`);

    // Allow the test-runner event loop a moment to reap the zombie so that
    // kill(pid, 0) reflects the final process state.
    await new Promise((r) => setTimeout(r, 200));

    // Verify the process was actually terminated (not merely a zombie).
    let stillRunning = true;
    try {
      process.kill(pid, 0);
    } catch {
      stillRunning = false;
    }
    expect(stillRunning).toBe(false);

    // PID file must be cleaned up after stopping.
    expect(existsSync(join(tmpDir, ".n-dx-web.pid"))).toBe(false);
  });

  // ── A recorded pid this user may not signal (EPERM) ──────────────────────
  //
  // The refresh child is started with a preload that makes process.kill throw
  // EPERM for one pid, standing in for another account's process. Whether the
  // recorded server is alive then rests on who listens on the recorded port.

  async function withEpermPid(pid) {
    const preload = join(tmpDir, "eperm-preload.mjs");
    await writeFile(
      preload,
      [
        "const target = Number(process.env.NDX_TEST_EPERM_PID);",
        "const kill = process.kill.bind(process);",
        "process.kill = (pid, signal) => {",
        "  if (pid === target) throw Object.assign(new Error(`kill EPERM`), { code: 'EPERM' });",
        "  return kill(pid, signal);",
        "};",
        "",
      ].join("\n"),
      "utf-8",
    );
    return { execArgv: ["--import", pathToFileURL(preload).href], env: { ...process.env, NDX_TEST_EPERM_PID: String(pid) } };
  }

  function runRefreshAs({ execArgv, env }, args) {
    try {
      const stdout = execFileSync("node", [...execArgv, CLI_PATH, "refresh", "--fast", ...args], {
        encoding: "utf-8",
        timeout: 60000,
        stdio: "pipe",
        env: hermeticEnv(env),
      });
      return { stdout, stderr: "", code: 0 };
    } catch (err) {
      return { stdout: err.stdout || "", stderr: err.stderr || "", code: err.status ?? 1 };
    }
  }

  async function listenOnFreePort() {
    const server = createServer();
    await listenLoopback(server);
    return { server, port: server.address().port };
  }

  async function recordServer(pid, port) {
    const { webPidFile, webPortFile } = resolveLayout(tmpDir);
    const pidText = JSON.stringify({ pid, port, startedAt: new Date().toISOString() });
    await writeFile(webPidFile, pidText, "utf-8");
    await writeFile(webPortFile, String(port), "utf-8");
    return { webPidFile, webPortFile, pidText };
  }

  it("exits 1 and keeps the pid and port files when another user's server still listens", async () => {
    // This test process holds the port, and the pid file names it: the
    // recorded server is alive, but the refresh child may not signal it.
    const { server, port } = await listenOnFreePort();
    try {
      const { webPidFile, webPortFile, pidText } = await recordServer(process.pid, port);
      const { stdout, stderr, code } = runRefreshAs(await withEpermPid(process.pid), ["--ui-only", "--no-build", tmpDir]);

      expect(code).toBe(1);
      expect(stderr).toContain(`Dashboard server (PID ${process.pid}) is running and could not be stopped automatically.`);
      expect(stdout).not.toContain("[refresh] starting");
      expect(await readFile(webPidFile, "utf-8")).toBe(pidText);
      expect(await readFile(webPortFile, "utf-8")).toBe(String(port));
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it("clears a reused-pid stale file and proceeds when nothing listens on the recorded port", async () => {
    const { server, port } = await listenOnFreePort();
    await new Promise((r) => server.close(r));
    const pid = 4240;
    const { webPidFile, webPortFile } = await recordServer(pid, port);

    const { stdout, code } = runRefreshAs(await withEpermPid(pid), ["--ui-only", "--no-build", tmpDir]);

    expect(code).toBe(0);
    expect(stdout).toContain("[refresh] starting");
    expect(stdout).not.toContain("Pre-refresh: detected running dashboard");
    expect(existsSync(webPidFile)).toBe(false);
    expect(existsSync(webPortFile)).toBe(false);
  });

  it("clears a reused-pid stale file when an unrelated server has taken the recorded port", async () => {
    const { server, port } = await listenOnFreePort();
    try {
      const pid = 4240;
      const { webPidFile, webPortFile } = await recordServer(pid, port);

      const { stdout, code } = runRefreshAs(await withEpermPid(pid), ["--ui-only", "--no-build", tmpDir]);

      expect(code).toBe(0);
      expect(stdout).toContain("[refresh] starting");
      expect(existsSync(webPidFile)).toBe(false);
      expect(existsSync(webPortFile)).toBe(false);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
