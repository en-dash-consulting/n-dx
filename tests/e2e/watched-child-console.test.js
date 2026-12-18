/**
 * A dashboard-spawned `ndx` command must not put a console window on screen.
 *
 * The dashboard spawns `ndx work` and self-heal with `parentWatch`, which on
 * Windows means `detached: true` (out of libuv's job object, so the child lives
 * to reap its tree when the server is killed). libuv maps that to
 * DETACHED_PROCESS: the `ndx` process has no console at all. A console child it
 * then starts without `windowsHide` — hench, with inherited stdio — is handed a
 * brand-new visible console window (a Windows Terminal window on Windows 11)
 * that stays up for the whole run, and closing it kills the run.
 *
 * Real processes, spawned exactly as `spawnManaged({ parentWatch: true })`
 * spawns them. A preload in the hench process asks Windows whether its console
 * has a window and whether that window is visible. Windows only: elsewhere
 * there is no console window to leak.
 *
 * @see packages/core/cli.js — spawnTracked
 * @see packages/llm-client/src/process-tree.ts — parentWatchSpawnOptions
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { CLI_PATH, createTmpDir, hermeticEnv, removeTmpDir } from "./e2e-helpers.js";

const PROBE = `
import { spawnSync } from "node:child_process";
const out = process.env.NDX_TEST_CONSOLE_PROBE;
if (out && /hench[\\\\/]dist[\\\\/]cli[\\\\/]index\\.js$/.test(process.argv[1] ?? "")) {
  const ps = "Add-Type -Name W -Namespace N -MemberDefinition '[DllImport(\\"kernel32.dll\\")] public static extern System.IntPtr GetConsoleWindow(); [DllImport(\\"user32.dll\\")] public static extern bool IsWindowVisible(System.IntPtr h);'; $h = [N.W]::GetConsoleWindow(); Set-Content -Path $env:NDX_TEST_CONSOLE_PROBE -Value ([string][N.W]::IsWindowVisible($h))";
  // windowsHide: this probe must attach to hench's console, never make its own.
  spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { stdio: "inherit", windowsHide: true });
}
`;

describe.runIf(process.platform === "win32")("a watched ndx child has no visible console window", () => {
  let dir;

  beforeAll(async () => {
    dir = await createTmpDir("ndx-watched-console-");
    await mkdir(join(dir, ".hench"), { recursive: true });
    await writeFile(join(dir, "probe.mjs"), PROBE);
  });

  afterAll(async () => {
    if (dir) await removeTmpDir(dir);
  });

  it("hench, started by a detached `ndx`, gets a hidden console", async () => {
    const out = join(dir, "visible.txt");
    const child = spawn(process.execPath, [CLI_PATH, "show", dir], {
      cwd: dir,
      // spawnManaged({ parentWatch: true, stdio: "pipe" }) on Windows.
      detached: true,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: hermeticEnv({
        ...process.env,
        NDX_PARENT_PID: String(process.pid),
        NDX_TEST_CONSOLE_PROBE: out,
        NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${pathToFileURL(join(dir, "probe.mjs")).href}`].filter(Boolean).join(" "),
      }),
    });
    let output = "";
    child.stdout.on("data", (d) => { output += d; });
    child.stderr.on("data", (d) => { output += d; });
    await new Promise((done) => child.once("close", done));

    expect(existsSync(out), `hench never ran under ndx:\n${output}`).toBe(true);
    expect((await readFile(out, "utf-8")).trim()).toBe("False");
  }, 60_000);
});
