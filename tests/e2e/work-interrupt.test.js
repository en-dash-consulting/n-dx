/**
 * Ctrl-C during `ndx work`: it offers to put the folder back to the last
 * commit, except with `--keep-unsaved`, where that would throw away the
 * person's own unsaved files.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
