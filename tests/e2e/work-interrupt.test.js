/**
 * Ctrl-C during `ndx work`: it offers to put the folder back to the last
 * commit, except with `--keep-unsaved`, where that would throw away the
 * person's own unsaved files.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hermeticEnv } from "../hermetic-harness.mjs";

const CLI_PATH = join(import.meta.dirname, "../../packages/core/cli.js");
const SLOW_UPDATE_LOOP = pathToFileURL(join(import.meta.dirname, "../fixtures/work-interrupt/slow-update-loop-preload.mjs")).href;

/**
 * `script` runs a command in a pseudo-terminal; its arguments differ between
 * BSD and Linux. The `cat` gives it a pipe to read from: Node's own is a
 * socket, which the BSD one refuses.
 */
const SCRIPT = "/usr/bin/script";
const IN_TERMINAL = process.platform === "darwin"
  ? `/bin/cat | ${SCRIPT} -q /dev/null "$@"`
  : `/bin/cat | ${SCRIPT} -qec '"$NDX_T_NODE" "$NDX_T_CLI" work --auto --yes $NDX_T_FLAGS "$NDX_T_DIR"' /dev/null`;

/** Whether this machine opens one: a sandbox can refuse it, and then nothing here can be a terminal. */
function hasTerminal() {
  if (!existsSync(SCRIPT)) return false;
  const args = process.platform === "darwin" ? "-q /dev/null /bin/echo READY" : "-qec '/bin/echo READY' /dev/null";
  const probe = spawnSync("/bin/sh", ["-c", `/bin/cat | ${SCRIPT} ${args}`], { encoding: "utf8", input: "", timeout: 10_000 });
  return probe.stdout?.includes("READY") ?? false;
}

const SIGNALS_PRELOAD = pathToFileURL(join(import.meta.dirname, "../fixtures/work-interrupt/hench-signals-preload.mjs")).href;
const PRELOAD = pathToFileURL(join(import.meta.dirname, "../fixtures/work-interrupt/hench-double-preload.mjs")).href;

// On Windows SIGINT is TerminateProcess, so no handler runs.
describe.skipIf(process.platform === "win32")("Ctrl-C during ndx work", () => {
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ndx-work-interrupt-"));
    const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
    mkdirSync(join(dir, ".rex"));
    mkdirSync(join(dir, ".hench"));
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "claude" } }));
    writeFileSync(join(dir, "app.txt"), "committed\n");
    git("init", "-q");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "base");
    writeFileSync(join(dir, "app.txt"), "the person's edit\n");
    writeFileSync(join(dir, "notes.txt"), "the person's notes\n");
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  /** Interrupt a waiting run and give back what it said. */
  function interrupt(...flags) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [CLI_PATH, "work", "--task=t1", ...flags, dir], {
        cwd: dir,
        stdio: ["pipe", "pipe", "pipe"],
        env: hermeticEnv({ ...process.env, NODE_OPTIONS: `--import=${PRELOAD}` }),
      });
      let stdout = "";
      let stderr = "";
      let interrupted = false;
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
        if (!interrupted && stdout.includes("HENCH-WAITING")) {
          interrupted = true;
          child.kill("SIGINT");
        }
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
    });
  }

  const read = (name) => readFileSync(join(dir, name), "utf8");

  it("asks nothing and reverts nothing with --keep-unsaved", async () => {
    const { code, stderr } = await interrupt("--keep-unsaved");

    expect(code, stderr).not.toBe(0);
    expect(stderr).toContain("Nothing was reverted.");
    expect(stderr).not.toContain("[y/N]");
    expect(read("app.txt")).toBe("the person's edit\n");
    expect(read("notes.txt")).toBe("the person's notes\n");
  }, 30_000);

  // What a yes then does is not held here: once hench has stopped, `ndx work`
  // can end before the answer is read.
  it("still asks without the option", async () => {
    const { stderr } = await interrupt();

    expect(stderr).toMatch(/Revert 2 uncommitted file\(s\)\? \[y\/N\]/);
    expect(stderr).not.toContain("Nothing was reverted.");
  }, 30_000);

  /** The same in a real terminal: Ctrl-C is a key, and "y" is typed after it. */
  function interruptInTerminal(...flags) {
    return new Promise((resolve, reject) => {
      const command = [process.execPath, CLI_PATH, "work", "--auto", "--yes", ...flags, dir];
      const child = spawn("/bin/sh", ["-c", IN_TERMINAL, "sh", ...command], {
        cwd: dir,
        stdio: ["pipe", "pipe", "pipe"],
        env: hermeticEnv({
          ...process.env,
          NODE_OPTIONS: `--import=${SLOW_UPDATE_LOOP}`,
          // No cached answer of an earlier update check.
          TMPDIR: join(dir, ".hench"),
          SHELL: "/bin/sh",
          NDX_T_NODE: process.execPath, NDX_T_CLI: CLI_PATH, NDX_T_FLAGS: flags.join(" "), NDX_T_DIR: dir,
        }),
      });
      let output = "";
      let interrupted = false;
      let answered = false;
      const onData = (chunk) => {
        output += chunk;
        if (!interrupted && output.includes("HENCH-WAITING")) {
          interrupted = true;
          child.stdin.write("\x03");
        }
        if (interrupted && !answered && /Nothing was reverted|\[y\/N\]/.test(output)) {
          answered = true;
          child.stdin.write("y\n");
          child.stdin.end();
        }
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.stdin.on("error", () => {}); // The terminal may be gone before the answer.
      child.on("error", reject);
      // Without a terminal nothing answers and `cat` waits on; its output then says why.
      const giveUp = setTimeout(() => child.stdin.end(), 20_000);
      child.on("close", () => {
        clearTimeout(giveUp);
        resolve(output);
      });
    });
  }

  describe("with --keep-unsaved, hench cleans up before ndx ends", () => {
    const log = () => (existsSync(join(dir, ".hench/signals")) ? readFileSync(join(dir, ".hench/signals"), "utf8").trim().split("\n") : []);
    const until = (isSo) => vi.waitFor(() => expect(isSo()).toBe(true), { timeout: 20_000, interval: 50 });
    const isAlive = (pid) => {
      try { return process.kill(pid, 0); } catch { return false; }
    };
    const envFor = (cleanUpMs) => hermeticEnv({
      ...process.env,
      NODE_OPTIONS: `--import=${SIGNALS_PRELOAD}`,
      NDX_T_LOG: join(dir, ".hench/signals"),
      ...(cleanUpMs === undefined ? {} : { NDX_T_CLEAN_UP_MS: String(cleanUpMs) }),
      SHELL: "/bin/sh",
      NDX_T_NODE: process.execPath, NDX_T_CLI: CLI_PATH, NDX_T_FLAGS: "--keep-unsaved", NDX_T_DIR: dir,
    });

    /** `ndx work --keep-unsaved`, once hench is there. */
    async function work(cleanUpMs) {
      const child = spawn(process.execPath, [CLI_PATH, "work", "--task=t1", "--keep-unsaved", dir], {
        cwd: dir, stdio: ["pipe", "pipe", "pipe"], env: envFor(cleanUpMs),
      });
      let stderr = "";
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      const ended = new Promise((resolve) => child.on("close", (code) => resolve({ code, stderr })));
      await until(() => log().length > 0);
      return { child, ended, hench: Number(log()[0].split(" ")[1]) };
    }

    it.each([["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]])("%s: it may take longer than five seconds", async (signal, exitCode) => {
      const { child, ended } = await work(6_000);

      child.kill(signal);
      const { code, stderr } = await ended;

      expect(log().slice(1)).toEqual([signal, "cleaned up"]);
      expect(code).toBe(exitCode);
      expect(stderr).not.toContain("may still be staged");
    }, 30_000);

    it("a signal that comes while ndx starts hench is not lost", async () => {
      let code;
      const child = spawn(process.execPath, [CLI_PATH, "work", "--task=t1", "--keep-unsaved", dir], {
        cwd: dir, stdio: "ignore", env: { ...envFor(), NDX_T_AT_START: "SIGHUP" },
      });
      child.on("close", (exitCode) => { code = exitCode; });
      try {
        await vi.waitFor(() => expect(code).toBe(129), { timeout: 15_000, interval: 50 });
      } finally {
        // Without the signal both would wait for ever.
        if (code === undefined) for (const pid of [Number(log()[0]?.split(" ")[1]), child.pid]) if (pid) process.kill(pid, "SIGKILL");
      }
    }, 30_000);

    it("a third Ctrl-C ends both at once, and ndx says what may be left", async () => {
      const { child, ended, hench } = await work();

      for (let count = 1; count <= 3; count++) {
        child.kill("SIGINT");
        await until(() => log().length === 1 + count);
      }
      const { code, stderr } = await ended;

      expect(isAlive(hench)).toBe(false);
      expect(code).toBe(130);
      expect(stderr).toMatch(/what the build staged may still be staged[^]*ndx hench unsaved list/);
    }, 30_000);

    // `script` holds the terminal's other end: killing its group closes the terminal, as closing the window does.
    it.skipIf(!hasTerminal())("a terminal that closes does not cut it off", async () => {
      const command = [process.execPath, CLI_PATH, "work", "--auto", "--yes", "--keep-unsaved", dir];
      const window = spawn("/bin/sh", ["-c", IN_TERMINAL, "sh", ...command], {
        cwd: dir, stdio: ["pipe", "ignore", "ignore"], env: envFor(6_000), detached: true,
      });
      await until(() => log().length > 0);

      process.kill(-window.pid, "SIGKILL");
      await until(() => log().includes("cleaned up"));

      expect(log().slice(1)).toEqual(["SIGHUP", "cleaned up"]);
    }, 30_000);
  });

  describe.skipIf(!hasTerminal())("in a real terminal, with --loop and a slow update check", () => {
    it("asks nothing and reverts nothing with --keep-unsaved, whatever is typed", async () => {
      const output = await interruptInTerminal("--loop", "--keep-unsaved");

      expect(output).toContain("Nothing was reverted.");
      expect(output).not.toContain("[y/N]");
      expect(read("app.txt")).toBe("the person's edit\n");
      expect(read("notes.txt")).toBe("the person's notes\n");
    }, 30_000);

    // Shows that the terminal above is one: the question is only asked there.
    it("asks without the option", async () => {
      expect(await interruptInTerminal("--loop")).toMatch(/Revert \d+ uncommitted file\(s\)\? \[y\/N\]/);
    }, 30_000);
  });
});
